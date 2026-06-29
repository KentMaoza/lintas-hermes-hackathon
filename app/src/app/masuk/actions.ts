'use server';

import { prisma } from '@/lib/db';
import { requireSession, AuthError } from '@/lib/auth';

/**
 * Save the one-time identity captured right after the first OTP login: the PIC's name +
 * their company. Stored on the Account (role-agnostic) → shown in the app header and used to
 * seed the Customer/Carrier record. Auth-gated: only the logged-in account can set its own.
 */
export async function saveProfile(name: string, companyName: string): Promise<{ ok: true } | { ok: false; error: string }> {
  let accountId: string;
  try {
    ({ accountId } = await requireSession());
  } catch (e) {
    return { ok: false, error: e instanceof AuthError ? e.code : 'unknown_error' };
  }
  const n = name.trim();
  const c = companyName.trim();
  if (!n || !c) return { ok: false, error: 'name_and_company_required' };
  await prisma.account.update({ where: { id: accountId }, data: { name: n, companyName: c } });
  return { ok: true };
}
