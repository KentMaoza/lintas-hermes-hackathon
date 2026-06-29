import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

/** A 6-digit numeric OTP (crypto-secure). */
export function generateOtp(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

/** HMAC the code with the session secret + phone so the stored value is opaque.
 *  Fail-closed on a missing/weak secret, exactly like session.ts — never HMAC under an
 *  empty key (which would let every stored OTP hash be precomputed offline). */
export function hashOtp(phone: string, code: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('SESSION_SECRET must be set and at least 32 characters');
  }
  return createHmac('sha256', secret).update(`${phone}:${code}`).digest('hex');
}

/** Constant-time hex comparison. */
export function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

// --- request rate limiting (CSO #1) ---
// Caps how often a number can be sent an OTP, to blunt WhatsApp-bomb + per-message
// cost once the real sender is live. The decision is a pure function (the caller
// passes the createdAt ms of that number's recent challenges from the OtpChallenge
// log), so it stays unit-testable with no DB.
export const OTP_WINDOW_MS = 60 * 60 * 1000; // count requests within this window (1h)
export const OTP_COOLDOWN_MS = 60 * 1000; // minimum gap between codes to one number
// Pilot-tunable (cf. the 1.10 calibration family): the hourly cap doubles as a per-number
// anti-harassment ceiling, but a shared factory phone with several roles could legitimately
// need more than this many logins/hour — watch the false-block rate at the pilot.
export const OTP_MAX_PER_WINDOW = 5; // max codes per number per window

export type OtpBlock = { blocked: false } | { blocked: true; reason: 'cooldown' | 'hourly_cap' };

/** Decide whether a new OTP request for a number should be blocked, given the
 *  createdAt (ms) of that number's prior challenges and the current time (ms). */
export function otpRequestBlocked(priorCreatedAtMs: readonly number[], nowMs: number): OtpBlock {
  const inWindow = priorCreatedAtMs.filter((t) => nowMs - t < OTP_WINDOW_MS);
  if (inWindow.length === 0) return { blocked: false };
  if (nowMs - Math.max(...inWindow) < OTP_COOLDOWN_MS) return { blocked: true, reason: 'cooldown' };
  if (inWindow.length >= OTP_MAX_PER_WINDOW) return { blocked: true, reason: 'hourly_cap' };
  return { blocked: false };
}
