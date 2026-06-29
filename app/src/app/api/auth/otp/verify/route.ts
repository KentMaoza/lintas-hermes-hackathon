import { prisma } from '@/lib/db';
import { genId } from '@/lib/ids';
import { hashOtp, safeEqualHex } from '@/lib/otp';
import { normalizePhone } from '@/lib/phone';
import { createSession } from '@/lib/session';
import { jsonResponse } from '@/lib/json';
import { isAdminPhone } from '@/lib/auth';
import { getMyCarrier } from '@/lib/carrier-repo';
import type { AccountRole } from '@lintas/types';

const MAX_ATTEMPTS = 5;

export async function POST(req: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonResponse({ error: 'invalid_body' }, { status: 400 });
  }

  const { phone: phoneRaw, code } = body as { phone?: unknown; code?: unknown };
  if (typeof phoneRaw !== 'string' || typeof code !== 'string') {
    return jsonResponse({ error: 'phone_and_code_required' }, { status: 400 });
  }
  const phone = normalizePhone(phoneRaw);
  if (!phone) return jsonResponse({ error: 'phone_invalid' }, { status: 400 });

  const challenge = await prisma.otpChallenge.findFirst({
    where: { phone, consumedAt: null },
    orderBy: { createdAt: 'desc' },
  });
  if (!challenge) return jsonResponse({ error: 'no_active_code' }, { status: 400 });
  if (challenge.expiresAt.getTime() < Date.now()) return jsonResponse({ error: 'code_expired' }, { status: 400 });
  if (challenge.attempts >= MAX_ATTEMPTS) return jsonResponse({ error: 'too_many_attempts' }, { status: 429 });

  if (!safeEqualHex(challenge.codeHash, hashOtp(phone, code))) {
    await prisma.otpChallenge.update({
      where: { id: challenge.id },
      data: { attempts: { increment: 1 } },
    });
    return jsonResponse({ error: 'code_incorrect' }, { status: 400 });
  }

  // Success: consume the challenge, upsert the account, set the session.
  await prisma.otpChallenge.update({ where: { id: challenge.id }, data: { consumedAt: new Date() } });
  const account = await prisma.account.upsert({
    where: { phone },
    update: { lastLogin: new Date() },
    create: { id: genId('account'), phone },
  });
  // Prisma's generated enum and the @lintas/types union share identical values.
  await createSession({ accountId: account.id, phone: account.phone, role: account.role as AccountRole | null });

  // First login (no identity yet) → the client shows the one-time "siapa kamu?" capture step.
  const needsProfile = !account.name;

  // Role-aware landing for a RETURNING user (D4): only DEFINITIVE signals route away from the
  // neutral landing — admin → /admin, a linked carrier → /dashboard (or /gabung if still draft).
  // account.role is unused in practice, and a customer is indistinguishable from a new user, so
  // both stay on '/' (which already leads with the "Ship cargo" CTA) — never mis-routed.
  // The session is ALREADY created above — the landing is a nice-to-have, so a transient DB hiccup
  // in getMyCarrier must NOT fail a login (the OTP is consumed; failing here would strand the user).
  let landing = '/';
  if (!needsProfile) {
    try {
      if (isAdminPhone(phone)) landing = '/admin';
      else {
        const carrier = await getMyCarrier(account.id);
        if (carrier) landing = carrier.status === 'draft' ? '/gabung' : '/dashboard';
      }
    } catch {
      landing = '/'; // degrade to the neutral landing; the user is logged in either way
    }
  }

  return jsonResponse({ ok: true, needsProfile, landing });
}
