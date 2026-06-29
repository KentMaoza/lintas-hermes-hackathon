import { prisma } from '@/lib/db';
import { genId } from '@/lib/ids';
import { generateOtp, hashOtp, otpRequestBlocked, OTP_WINDOW_MS } from '@/lib/otp';
import { normalizePhone } from '@/lib/phone';
import { jsonResponse } from '@/lib/json';
import { whatsapp } from '@/vendors';

const OTP_TTL_MIN = 5;

export async function POST(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'invalid_body' }, { status: 400 });
  }

  const phoneRaw = (body as { phone?: unknown }).phone;
  if (typeof phoneRaw !== 'string') return jsonResponse({ error: 'phone_required' }, { status: 400 });
  const phone = normalizePhone(phoneRaw);
  if (!phone) return jsonResponse({ error: 'phone_invalid' }, { status: 400 });

  // Rate limit (CSO #1): cap OTP sends per number — blunts WhatsApp-bomb + per-message
  // cost once the real sender is live. Reuses the OtpChallenge log (windowed by createdAt).
  // Best-effort: read-then-act, so simultaneous requests for one number can race past the
  // cooldown. It stops sustained floods; an IP layer + an atomic store are the follow-up.
  const now = Date.now();
  const recent = await prisma.otpChallenge.findMany({
    where: { phone, createdAt: { gte: new Date(now - OTP_WINDOW_MS) } },
    select: { createdAt: true },
  });
  if (otpRequestBlocked(recent.map((r) => r.createdAt.getTime()), now).blocked) {
    return jsonResponse({ error: 'rate_limited' }, { status: 429 });
  }

  const code = generateOtp();
  // Send BEFORE persisting: with the real vendor a send that throws (bad creds, timeout,
  // Meta rejection) shouldn't strand a challenge that then cooldown-blocks the user — on
  // failure nothing is persisted, so they can retry. The inverse (send OK, then the create
  // txn fails) only wastes one message and is recoverable by re-requesting.
  try {
    await whatsapp.sendOtp(phone, code, phone);
  } catch {
    return jsonResponse({ error: 'send_failed' }, { status: 502 });
  }
  // On success, invalidate any prior unconsumed challenge so only the newest code is active.
  await prisma.$transaction([
    prisma.otpChallenge.updateMany({
      where: { phone, consumedAt: null },
      data: { consumedAt: new Date() },
    }),
    prisma.otpChallenge.create({
      data: {
        id: genId('otpChallenge'),
        phone,
        codeHash: hashOtp(phone, code),
        expiresAt: new Date(Date.now() + OTP_TTL_MIN * 60_000),
      },
    }),
  ]);

  return jsonResponse({ ok: true, ttlMinutes: OTP_TTL_MIN });
}
