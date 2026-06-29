import { prisma } from '@/lib/db';
import { genId } from '@/lib/ids';
import { truckNext } from '@/lib/offer';
import { downWindowUntil, type DownWindow, type ReadinessReason } from '@/lib/execution';
import { logger } from '@/lib/log';
import type { Prisma } from '@/generated/prisma';

/**
 * Carrier readiness (Phase READINESS, BUILD-PLAN-CARRIER-SIDE §5) — the ONLY production path
 * that makes a verified carrier's trucks sourceable. Fixes the live P0: admin confirm/bodong
 * never write `Truck.state`, and the only other `→available` writers are the hinge release
 * (pending→available) and POD (on_job→available) — neither activates a freshly-verified,
 * `offline` truck. The explicit "Siap jalan" tap below is that missing `offline→available` writer.
 *
 * Non-gameable by construction (3.3 / #5): a carrier may flip ONLY `available ↔ offline`;
 * `pending` (soft-locked) and `on_job` are machine-controlled and untouchable here. Every flip
 * is a conditional `updateMany` guarded on the FROM state + a count check (mirrors
 * `lockTrucksForOffer`), so it can never race the hinge soft-lock or free an on-job truck.
 * Reputation-NEUTRAL (1.10): each transition appends a `TruckReadinessEvent` audit row and NOTHING
 * to `ReputationEvent`. This module imports NO vendor (1.11 structural gate — outbound-incapable).
 */

const rlog = logger('readiness');

// TO states from the pure machine (offer.ts) so the repo can't diverge; FROM states stay literal
// guards in the WHERE (the expected state). The `!` is safe — both are legal edges (unit-tested).
const GO_AVAILABLE = truckNext('offline', 'go_available')!; // available
const GO_OFFLINE = truckNext('available', 'go_offline')!; // offline

export type ReadinessError =
  | 'forbidden' | 'carrier_not_verified' | 'truck_not_found' | 'truck_not_verified'
  | 'truck_busy' | 'not_offline' | 'not_available';
export type ReadinessResult = { ok: true } | { ok: false; error: ReadinessError };

interface OwnedTruck { id: string; state: string; verificationStatus: string }

/** Guard: the carrier is verified and owns this (non-deleted) truck. Returns the truck row. */
async function ownedTruck(
  carrierId: string,
  truckId: string,
): Promise<{ ok: true; truck: OwnedTruck } | { ok: false; error: ReadinessError }> {
  const carrier = await prisma.carrier.findUnique({ where: { id: carrierId }, select: { status: true } });
  if (!carrier) return { ok: false, error: 'forbidden' };
  if (carrier.status !== 'verified') return { ok: false, error: 'carrier_not_verified' };
  const truck = await prisma.truck.findFirst({
    where: { id: truckId, carrierId, deletedAt: null },
    select: { id: true, state: true, verificationStatus: true },
  });
  if (!truck) return { ok: false, error: 'truck_not_found' };
  return { ok: true, truck };
}

/** pending/on_job → `truck_busy`; otherwise the caller's fallback (e.g. already in the target state). */
function busyOr(state: string | undefined, fallback: ReadinessError): ReadinessError {
  return state === 'pending' || state === 'on_job' ? 'truck_busy' : fallback;
}

/**
 * "Siap jalan": the audited `offline → available` writer (D4) — fixes the P0. Requires a verified
 * carrier + a verified truck. Clears any down-window. Conditional flip + count check; on a miss,
 * reports `truck_busy` (soft-locked / on a job) or `not_offline` (already active).
 */
export async function setTruckAvailable(
  carrierId: string,
  truckId: string,
  actorAccountId: string | null = null,
): Promise<ReadinessResult> {
  const owned = await ownedTruck(carrierId, truckId);
  if (!owned.ok) return owned;
  if (owned.truck.verificationStatus !== 'verified') return { ok: false, error: 'truck_not_verified' };
  return prisma.$transaction(async (tx) => {
    // `verificationStatus: 'verified'` is part of the atomic guard (not just the pre-check above):
    // an admin un-verify (setBodongCheck → rejected, or a Phase-0 edit → pending) racing this tap
    // can never flip an unverified truck to `available` (only verified trucks are ever sourceable).
    const r = await tx.truck.updateMany({
      where: { id: truckId, carrierId, deletedAt: null, state: 'offline', verificationStatus: 'verified' },
      data: { state: GO_AVAILABLE, unavailableUntil: null, unavailableReason: null },
    });
    if (r.count !== 1) {
      const cur = await tx.truck.findUnique({ where: { id: truckId }, select: { state: true, verificationStatus: true } });
      if (cur && cur.verificationStatus !== 'verified') return { ok: false, error: 'truck_not_verified' };
      return { ok: false, error: busyOr(cur?.state, 'not_offline') };
    }
    await audit(tx, { carrierId, truckId, fromState: 'offline', toState: GO_AVAILABLE, actorAccountId });
    return { ok: true };
  });
}

/**
 * "Tandai istirahat": the audited `available → offline` writer + the down-window (reason +
 * "Sampai kapan?" → `unavailableUntil`). Conditional flip + count check; on a miss, reports
 * `truck_busy` (soft-locked / on a job) or `not_available` (already resting).
 */
export async function setTruckUnavailable(
  carrierId: string,
  truckId: string,
  window: DownWindow,
  reason: ReadinessReason | null = null,
  actorAccountId: string | null = null,
  now: Date = new Date(),
): Promise<ReadinessResult> {
  const owned = await ownedTruck(carrierId, truckId);
  if (!owned.ok) return owned;
  // #6: only a verified truck participates in readiness (mirrors setTruckAvailable + the UI,
  // which shows "Menunggu verifikasi" with NO controls for an unverified truck).
  if (owned.truck.verificationStatus !== 'verified') return { ok: false, error: 'truck_not_verified' };
  const until = downWindowUntil(window, now);
  return prisma.$transaction(async (tx) => {
    const r = await tx.truck.updateMany({
      where: { id: truckId, carrierId, deletedAt: null, state: 'available' },
      data: { state: GO_OFFLINE, unavailableUntil: until, unavailableReason: reason },
    });
    if (r.count !== 1) {
      const cur = await tx.truck.findUnique({ where: { id: truckId }, select: { state: true } });
      return { ok: false, error: busyOr(cur?.state, 'not_available') };
    }
    await audit(tx, { carrierId, truckId, fromState: 'available', toState: GO_OFFLINE, reason, unavailableUntil: until, actorAccountId });
    return { ok: true };
  });
}

/**
 * "Perpanjang": update the auto-return window of an ALREADY-resting (offline) truck, without
 * changing state. No-op-safe: only matches an offline truck (`not_offline` otherwise).
 */
export async function extendUnavailable(
  carrierId: string,
  truckId: string,
  window: DownWindow,
  actorAccountId: string | null = null,
  now: Date = new Date(),
): Promise<ReadinessResult> {
  const owned = await ownedTruck(carrierId, truckId);
  if (!owned.ok) return owned;
  if (owned.truck.verificationStatus !== 'verified') return { ok: false, error: 'truck_not_verified' };
  const until = downWindowUntil(window, now);
  return prisma.$transaction(async (tx) => {
    const r = await tx.truck.updateMany({
      where: { id: truckId, carrierId, deletedAt: null, state: 'offline' },
      data: { unavailableUntil: until },
    });
    if (r.count !== 1) {
      const cur = await tx.truck.findUnique({ where: { id: truckId }, select: { state: true } });
      return { ok: false, error: busyOr(cur?.state, 'not_offline') };
    }
    await audit(tx, { carrierId, truckId, fromState: 'offline', toState: 'offline', unavailableUntil: until, actorAccountId });
    return { ok: true };
  });
}

/**
 * "Libur hari ini": rest every currently-available truck of a verified carrier until tomorrow
 * morning. Skips pending/on_job trucks (only `available` matches). One audit row per truck.
 * Returns how many were rested.
 */
export async function fleetLibur(
  carrierId: string,
  reason: ReadinessReason | null = null,
  actorAccountId: string | null = null,
  now: Date = new Date(),
): Promise<{ ok: true; rested: number } | { ok: false; error: ReadinessError }> {
  const carrier = await prisma.carrier.findUnique({ where: { id: carrierId }, select: { status: true } });
  if (!carrier) return { ok: false, error: 'forbidden' };
  if (carrier.status !== 'verified') return { ok: false, error: 'carrier_not_verified' };
  const until = downWindowUntil('besok', now); // day off → back tomorrow morning
  const trucks = await prisma.truck.findMany({
    where: { carrierId, state: 'available', deletedAt: null, verificationStatus: 'verified' },
    select: { id: true },
  });
  let rested = 0;
  for (const t of trucks) {
    const ok = await prisma.$transaction(async (tx) => {
      const u = await tx.truck.updateMany({
        where: { id: t.id, carrierId, deletedAt: null, state: 'available', verificationStatus: 'verified' },
        data: { state: GO_OFFLINE, unavailableUntil: until, unavailableReason: reason },
      });
      if (u.count !== 1) return false; // got soft-locked between the read and here — skip
      await audit(tx, { carrierId, truckId: t.id, fromState: 'available', toState: GO_OFFLINE, reason, unavailableUntil: until, actorAccountId });
      return true;
    });
    if (ok) rested++;
  }
  return { ok: true, rested };
}

/**
 * Cron auto-return (Phase READINESS Slice 5): flip back to `available` every truck whose
 * down-window has elapsed. The `unavailableUntil: { not: null, lte: now }` predicate is THE
 * guard against re-creating the P0 — a null `unavailableUntil` (a never-activated verified
 * truck, or a "Sampai saya aktifkan" rest) is NEVER auto-returned; only the explicit Siap-jalan
 * tap activates it. Bounded + per-truck conditional (race-safe vs a concurrent tap). NO vendor
 * import (1.11). `now`/`cap` injectable for tests.
 */
export async function sweepReadinessReturns(now: Date = new Date(), cap = 500): Promise<{ returned: number }> {
  const due = await prisma.truck.findMany({
    // Only verified trucks are auto-returned to `available` — a truck un-verified WHILE resting
    // (a Phase-0 edit reverts verificationStatus→pending) stays offline until re-verified, so the
    // sweep can never make an unverified truck `available` (it would show, unsourceable, as live).
    where: { state: 'offline', deletedAt: null, verificationStatus: 'verified', unavailableUntil: { not: null, lte: now } },
    select: { id: true, carrierId: true },
    orderBy: { unavailableUntil: 'asc' },
    take: cap,
  });
  let returned = 0;
  for (const t of due) {
    try {
      const ok = await prisma.$transaction(async (tx) => {
        const u = await tx.truck.updateMany({
          where: { id: t.id, deletedAt: null, state: 'offline', verificationStatus: 'verified', unavailableUntil: { not: null, lte: now } },
          data: { state: GO_AVAILABLE, unavailableUntil: null, unavailableReason: null },
        });
        if (u.count !== 1) return false; // a concurrent tap won, or it's no longer due
        await audit(tx, { carrierId: t.carrierId, truckId: t.id, fromState: 'offline', toState: GO_AVAILABLE, actorAccountId: null });
        return true;
      });
      if (ok) returned++;
    } catch (e) {
      rlog.error({ err: e, truckId: t.id }, 'readiness auto-return failed for one truck');
    }
  }
  if (due.length === cap) rlog.warn({ cap }, 'readiness sweep hit its cap — more trucks may be due');
  return { returned };
}

/** Append one append-only audit row in the given transaction. */
async function audit(
  tx: Prisma.TransactionClient,
  e: { carrierId: string; truckId: string; fromState: string; toState: string; reason?: string | null; unavailableUntil?: Date | null; actorAccountId: string | null },
): Promise<void> {
  await tx.truckReadinessEvent.create({
    data: {
      id: genId('truckReadinessEvent'),
      carrierId: e.carrierId, truckId: e.truckId,
      fromState: e.fromState, toState: e.toState,
      reason: e.reason ?? null, unavailableUntil: e.unavailableUntil ?? null,
      actorAccountId: e.actorAccountId,
    },
  });
}
