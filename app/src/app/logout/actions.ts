'use server';

import { redirect } from 'next/navigation';
import { destroySession } from '@/lib/session';

/**
 * Log out a customer/carrier/ops account: clear the session cookie → landing page
 * (DECIDED 2026-06-01). Shared phones are common, so a one-tap logout is basic trust.
 *
 * Drivers have NO logout — they use a no-login join code; the expedition controls a
 * driver's access by regenerating/revoking that code (M4), since the dispatcher is the
 * accountable party, not the driver.
 */
export async function logout(): Promise<void> {
  await destroySession();
  redirect('/');
}
