import { SignJWT, jwtVerify } from 'jose';
import { cookies } from 'next/headers';
import type { AccountRole } from '@lintas/types';

const COOKIE = 'lintas_session';
const ALG = 'HS256';
const MAX_AGE_SEC = 60 * 60 * 24 * 30; // 30 days

function secret(): Uint8Array {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) {
    throw new Error('SESSION_SECRET must be set and at least 32 characters');
  }
  return new TextEncoder().encode(s);
}

export interface SessionData {
  accountId: string;
  phone: string;
  role: AccountRole | null;
}

export async function createSession(data: SessionData, maxAgeSec = MAX_AGE_SEC): Promise<void> {
  const token = await new SignJWT({ accountId: data.accountId, phone: data.phone, role: data.role })
    .setProtectedHeader({ alg: ALG })
    .setIssuedAt()
    .setExpirationTime(`${maxAgeSec}s`)
    .sign(secret());

  const jar = await cookies();
  jar.set(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: maxAgeSec,
  });
}

export async function getSession(): Promise<SessionData | null> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), { algorithms: [ALG] });
    return {
      accountId: String(payload.accountId ?? ''),
      phone: String(payload.phone ?? ''),
      role: (payload.role as AccountRole | null) ?? null,
    };
  } catch {
    return null;
  }
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  jar.delete(COOKIE);
}
