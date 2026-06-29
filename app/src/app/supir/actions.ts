'use server';

import { headers } from 'next/headers';
import { getDriverJobView } from '@/lib/dispatch-repo';
import { normalizeJoinCode } from '@/lib/onboarding';
import { clientIp } from '@/lib/join-throttle';

/**
 * Resolve a driver-typed join code → the canonical code if it maps to a live driver view (P3).
 * No-login: the join code is the only credential. Normalizes the input, then checks existence via
 * `getDriverJobView` WITH the per-IP/per-code throttle (so this entry point can't be a brute-force
 * oracle). Returns only ok + the canonical code (no driver data) — the client persists it to
 * localStorage and navigates to /supir/<code>. A miss reuses the existing "Kode tidak berlaku" copy.
 */
export async function resolveJoinCode(raw: string): Promise<{ ok: true; code: string } | { ok: false }> {
  const code = normalizeJoinCode(raw);
  if (!code) return { ok: false };
  const ip = clientIp(await headers());
  const view = await getDriverJobView(code, { ip });
  return view ? { ok: true, code } : { ok: false };
}
