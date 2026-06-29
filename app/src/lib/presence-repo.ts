import { prisma } from '@/lib/db';

/**
 * Presence heartbeat WRITE (BUILD-PLAN-CHAT-WHATSAPP.md, Slice 3). Piggybacks the EXISTING 4s
 * incoming-call poll (call-repo) — zero new polls. Server-now ONLY (never a client clock — the
 * buffered-ping clock-skew lesson), throttled to one UPDATE per actor per ~30s, and BEST-EFFORT:
 * a presence write must never break the poll it rides on. No vendor (1.11-clean). Carrier<->customer
 * scope only this slice (the no-login driver is deferred).
 */
const PRESENCE_THROTTLE_MS = 30 * 1000;

export async function touchCarrierSeen(carrierId: string): Promise<void> {
  try {
    const now = new Date();
    const stale = new Date(now.getTime() - PRESENCE_THROTTLE_MS);
    // Throttle: only write when the last heartbeat is null or older than the throttle window.
    await prisma.carrier.updateMany({ where: { id: carrierId, OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: stale } }] }, data: { lastSeenAt: now } });
  } catch { /* best-effort — presence never breaks the caller */ }
}

export async function touchCustomerSeen(accountId: string): Promise<void> {
  try {
    const now = new Date();
    const stale = new Date(now.getTime() - PRESENCE_THROTTLE_MS);
    await prisma.customer.updateMany({ where: { accountId, OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: stale } }] }, data: { lastSeenAt: now } });
  } catch { /* best-effort */ }
}
