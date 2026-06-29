import { getSession, type SessionData } from '@/lib/session';
import { normalizePhone } from '@/lib/phone';
import { tagActor } from '@/lib/observability';

/**
 * Server-side auth guards. The session itself is a signed cookie (lib/session).
 *
 * Admin (the Lintas verification-gate operator) is an env phone allowlist —
 * ADMIN_PHONES is a comma-separated list, normalized to +62…. No role column is
 * written in M1; admin is purely an allowlist check so we don't bake an OPEN
 * decision about role assignment into the schema.
 */
export class AuthError extends Error {
  constructor(public code: 'unauthenticated' | 'forbidden') {
    super(code);
  }
}

export async function requireSession(): Promise<SessionData> {
  const s = await getSession();
  if (!s) throw new AuthError('unauthenticated');
  tagActor(s.accountId); // tag Sentry events with the opaque account id (never the phone — PDP)
  return s;
}

export function adminPhones(): string[] {
  return (process.env.ADMIN_PHONES ?? '')
    .split(',')
    .map((p) => normalizePhone(p.trim()))
    .filter((p): p is string => Boolean(p));
}

export function isAdminPhone(phone: string): boolean {
  const norm = normalizePhone(phone);
  return Boolean(norm) && adminPhones().includes(norm!);
}

export async function requireAdmin(): Promise<SessionData> {
  const s = await requireSession();
  if (!isAdminPhone(s.phone)) throw new AuthError('forbidden');
  return s;
}

/** True if the current session belongs to an admin (allowlisted phone). Session-only, no DB read. */
export async function isCurrentUserAdmin(): Promise<boolean> {
  const s = await getSession();
  return s != null && isAdminPhone(s.phone);
}
