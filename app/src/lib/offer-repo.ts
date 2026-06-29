import { prisma } from '@/lib/db';
import { genId } from '@/lib/ids';
import { isUniqueViolation, uniqueViolationTarget, isRetryableTxError } from '@/lib/prisma-errors';
import { findMatchingCarriers, availableTruckIdsForCarrier } from '@/lib/sourcing-repo';
import { loadRequirements } from '@/lib/cargo-requirements';
import type { CargoItemsPayload } from '@/lib/customer-repo';
import {
  selectNextCarrier, validateAssignments, assertDriverAssignable, countdownExpiry,
  offerNext, truckNext, orderNext,
  type CarrierCandidate, type TruckAssignment,
} from '@/lib/offer';
import { logger } from '@/lib/log';
import { safePostSystemMessage } from '@/lib/system-channel-repo';
import { noticeOffer } from '@/lib/system-notify';
import type { Prisma } from '@/generated/prisma';
import type { TruckClassKey } from '@lintas/classifier';

const olog = logger('offer');

/**
 * The hinge — synchronous core. Every state transition is a conditional
 * `updateMany({ where: { ..., state: $expected } })` and branches on `count`, so
 * concurrent actors resolve to exactly one winner. The truck soft-lock (invariant
 * #1) is acquired by the race-safe `truck.state available→pending` conditional flip;
 * the representative-truck Offer INSERT also rides the `offer_active_truck_unique`
 * partial index (a P2002 means the truck was just taken). The driver soft-lock
 * (`shipment_active_driver_unique`) is acquired by each Shipment INSERT on accept (a
 * P2002 there means the driver is already on another active shipment). Truck releases
 * are gated `WHERE state='pending'`, so they can never free an `on_job` truck
 * (invariant #5 — that flip is M5's job).
 *
 * M9 (DECISIONS 1.5) — multi-truck, single-carrier: an order may need N trucks, all
 * from ONE expedition. An Offer holds N truck-locks (the `OfferTruck` rows); locking
 * N = N conditional `available→pending` flips in ONE transaction, all-or-nothing
 * (never a half-reserved order). Accept assigns one driver per held truck → N
 * Shipments. Decline/timeout/cancel release ALL N. The cascade needs a next carrier
 * with ≥ N free trucks. N=1 behaves exactly as before.
 *
 * No money moves here (1.6/1.8): cancellation creates no Invoice/Payout, and
 * acceptance creates Shipments but no Invoice (settlement is M6).
 */

export type HingeError =
  | 'order_not_found' | 'order_not_sourcing' | 'order_in_progress' | 'order_incomplete' | 'carrier_unavailable'
  | 'truck_unavailable' | 'truck_not_available' | 'order_state_changed'
  | 'offer_not_found' | 'forbidden' | 'offer_no_truck' | 'offer_no_longer_pending'
  | 'truck_not_pending' | 'order_not_awaiting' | 'driver_not_found'
  | 'driver_wrong_carrier' | 'driver_not_verified' | 'driver_busy'
  | 'assignment_mismatch' | 'duplicate_driver';

export type CascadeOutcome = 'cascaded' | 'cancelled' | 'already_resolved' | 'order_not_awaiting' | 'failed';

const DRIVER_ERRORS = new Set(['driver_not_found', 'driver_wrong_carrier', 'driver_not_verified', 'driver_busy']);

/**
 * Transition TARGETS, derived from the pure machine (offer.ts) so the repo and the
 * state machine can't diverge — the same principle execution-repo.ts follows (review
 * #10): the written TO state always comes from the machine, never a hardcoded literal.
 * The hinge has several transitions, some reused across functions (TRUCK_RELEASED in
 * three release paths), so they're declared ONCE here rather than re-derived inline at
 * each call site. The `WHERE state=$expected` guard in each updateMany stays a literal
 * — it asserts the expected FROM state; only the TO state comes from here. The `!` is
 * safe: every transition below is a legal edge in the machine (unit-tested in offer.test.ts).
 */
const TRUCK_LOCKED = truckNext('available', 'soft_lock')!; // pending
const TRUCK_ASSIGNED = truckNext('pending', 'assign')!; // on_job
const TRUCK_RELEASED = truckNext('pending', 'release')!; // available
const OFFER_ACCEPTED = offerNext('pending', 'accept')!; // accepted
const OFFER_SUPERSEDED = offerNext('pending', 'supersede')!; // superseded
const ORDER_AWAITING = orderNext('sourcing', 'start')!; // awaiting_acceptance
const ORDER_DISPATCHED = orderNext('awaiting_acceptance', 'accept')!; // dispatched
const ORDER_CANCELLED = orderNext('awaiting_acceptance', 'cancel')!; // cancelled

/* ---------------------------------------------------------------- held-truck helpers */

/**
 * The truck ids an offer holds. Reads the `OfferTruck` rows (the authoritative N-truck
 * record); falls back to the representative `Offer.truckId` for robustness if an offer
 * somehow has no rows. Pass a `tx` to read inside a transaction.
 */
async function heldTruckIds(client: Prisma.TransactionClient, offerId: string, fallbackTruckId: string | null): Promise<string[]> {
  const rows = await client.offerTruck.findMany({ where: { offerId }, select: { truckId: true } });
  if (rows.length > 0) return rows.map((r) => r.truckId);
  return fallbackTruckId ? [fallbackTruckId] : [];
}

/**
 * Create an Offer that holds N trucks, inside a transaction: the Offer row (truckId =
 * the representative/first truck, for the existing soft-lock index + display), the N
 * `OfferTruck` rows, and the N `available→pending` truck flips (all-or-nothing — any
 * failure throws `truck_not_available` and rolls back the whole offer). Returns the
 * offer id. Shared by `startHinge` (rank 0) and the cascade (rank+1).
 */
async function lockTrucksForOffer(
  tx: Prisma.TransactionClient,
  args: { orderId: string; carrierId: string; rank: number; truckIds: string[] },
): Promise<string> {
  const { orderId, carrierId, rank, truckIds } = args;
  const id = genId('offer');
  const startedAt = new Date();
  // The INSERT acquires the representative-truck soft-lock (partial unique index on truckId).
  await tx.offer.create({
    data: {
      id, orderId, carrierId, rank, truckId: truckIds[0]!,
      state: 'pending', countdownStartedAt: startedAt, countdownExpiresAt: countdownExpiry(startedAt),
    },
  });
  await tx.offerTruck.createMany({ data: truckIds.map((truckId) => ({ id: genId('offerTruck'), offerId: id, truckId })) });
  // Lock all N held trucks in ONE conditional flip: available → pending. The
  // `state='available'` predicate IS the soft-lock (invariant #1) for every truck, and
  // it's all-or-nothing — if fewer than N matched (some already taken) the txn throws
  // and rolls back the whole offer → cascade (never a half-reserved order).
  const locked = await tx.truck.updateMany({ where: { id: { in: truckIds }, state: 'available' }, data: { state: TRUCK_LOCKED } });
  if (locked.count !== truckIds.length) throw new Error('truck_not_available');
  return id;
}

/** True when a thrown error means a truck was taken by someone else (skip to next candidate). */
function isLockConflict(e: unknown): boolean {
  return isUniqueViolation(e) || isRetryableTxError(e) || (e instanceof Error && e.message === 'truck_not_available');
}

/* ---------------------------------------------------------------- start hinge */

/**
 * Begin the acceptance hinge for a sourced order: create the rank-0 Offer for the
 * customer's chosen carrier, soft-lock its N best-fit trucks (N = `Order.trucksNeeded`),
 * move the order to awaiting_acceptance. Idempotent if already started. Returns the
 * new offer id.
 */
export async function startHinge(
  orderId: string,
): Promise<{ ok: true; offerId: string } | { ok: false; error: HingeError }> {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return { ok: false, error: 'order_not_found' };
  if (order.state === 'awaiting_acceptance') {
    const existing = await prisma.offer.findFirst({ where: { orderId, state: 'pending' } });
    if (existing) return { ok: true, offerId: existing.id }; // idempotent
    // awaiting_acceptance but no pending offer = the cascade release→advance window
    // (resolveAndCascade runs the release and the advance as separate txns).
    return { ok: false, error: 'order_in_progress' };
  }
  if (order.state !== 'sourcing') return { ok: false, error: 'order_not_sourcing' };
  if (!order.chosenCarrierId || !order.truckClass || order.weightTon == null) {
    return { ok: false, error: 'order_incomplete' };
  }

  // Re-derive the chosen carrier's N best-fit trucks LIVE (don't trust a client id).
  // The carrier must (still) be verified and have ≥ N available suitable trucks.
  const need = Math.max(1, order.trucksNeeded ?? 1);
  // K5 / Wave 4: thread cargo requirements (length gate) through to the truck selection so
  // the hinge uses the same eligibility criteria as sourcing (findMatchingCarriers).
  const req = loadRequirements(order.cargoItems as CargoItemsPayload | null);
  const truckIds = await availableTruckIdsForCarrier(order.chosenCarrierId, order.truckClass as TruckClassKey, order.weightTon, need, req);
  if (truckIds.length < need) return { ok: false, error: 'carrier_unavailable' };

  try {
    const offerId = await prisma.$transaction(async (tx) => {
      const id = await lockTrucksForOffer(tx, { orderId, carrierId: order.chosenCarrierId!, rank: 0, truckIds });
      const o = await tx.order.updateMany({ where: { id: orderId, state: 'sourcing' }, data: { state: ORDER_AWAITING } });
      if (o.count !== 1) throw new Error('order_state_changed');
      return id;
    });
    // After-commit, non-fatal: tell the chosen carrier a new order is waiting (Lintas channel).
    const n = noticeOffer(orderId, order.originKota, order.destKota, need, 0);
    await safePostSystemMessage(order.chosenCarrierId!, n.body, n.dedupKey);
    return { ok: true, offerId };
  } catch (e) {
    // P2002 (truck soft-lock) or a transient txn timeout/deadlock = truck taken.
    if (isUniqueViolation(e) || isRetryableTxError(e)) return { ok: false, error: 'truck_unavailable' };
    if (e instanceof Error && (e.message === 'truck_not_available' || e.message === 'order_state_changed')) {
      return { ok: false, error: e.message as HingeError };
    }
    throw e;
  }
}

/* ------------------------------------------------------------ accept + assign */

/**
 * Dispatcher accepts an offer and assigns ONE driver per held truck (the trucks are
 * fixed at offer creation — owner decision: driver-only). Atomic: claims the pending
 * offer, then for each (truck, driver) validates the driver belongs to the carrier
 * and is verified, flips the truck to on_job, and creates the Shipment — all or
 * nothing. Each Shipment INSERT also acquires the driver soft-lock; a P2002 on it
 * means the driver is already on another active shipment (driver_busy). The
 * assignments must cover EXACTLY the offer's held trucks, one distinct driver each.
 * Returns the N shipment ids (the caller relays each to its driver).
 */
export async function acceptAndAssign(
  offerId: string,
  assignments: TruckAssignment[],
  actingCarrierId: string,
): Promise<{ ok: true; shipmentIds: string[] } | { ok: false; error: HingeError }> {
  const offer = await prisma.offer.findUnique({ where: { id: offerId } });
  if (!offer) return { ok: false, error: 'offer_not_found' };
  if (offer.carrierId !== actingCarrierId) return { ok: false, error: 'forbidden' };

  // The trucks this offer holds (immutable while pending) — validate the assignments
  // cover exactly them, one distinct driver each, before opening the txn.
  const held = await heldTruckIds(prisma, offerId, offer.truckId);
  if (held.length === 0) return { ok: false, error: 'offer_no_truck' };
  const malformed = validateAssignments(assignments, held);
  if (malformed) return { ok: false, error: malformed };

  const order = await prisma.order.findUnique({ where: { id: offer.orderId } });

  try {
    const shipmentIds = await prisma.$transaction(async (tx) => {
      // Atomic claim: pending → accepted. Loser (timeout/decline) gets count 0.
      const claim = await tx.offer.updateMany({
        where: { id: offerId, state: 'pending' },
        data: { state: OFFER_ACCEPTED, respondedAt: new Date() },
      });
      if (claim.count !== 1) throw new Error('offer_no_longer_pending');

      const ids: string[] = [];
      for (const a of assignments) {
        // Validate the driver inside the txn so an invalid driver rolls back the claim.
        const driver = await tx.driver.findUnique({ where: { id: a.driverId } });
        assertDriverAssignable(driver, offer); // throws driver_* on invalid
        const shpId = genId('shipment');
        // INSERT acquires the driver soft-lock (shipment_active_driver_unique); a P2002
        // here means this driver already has an active shipment → driver_busy.
        await tx.shipment.create({
          data: {
            id: shpId, orderId: offer.orderId, carrierId: offer.carrierId,
            truckId: a.truckId, driverId: a.driverId, state: 'assigned',
            pickupFrom: order?.shipDate ?? null,
          },
        });
        const t = await tx.truck.updateMany({ where: { id: a.truckId, state: 'pending' }, data: { state: TRUCK_ASSIGNED, currentShipmentId: shpId } });
        if (t.count !== 1) throw new Error('truck_not_pending');
        ids.push(shpId);
      }
      const o = await tx.order.updateMany({ where: { id: offer.orderId, state: 'awaiting_acceptance' }, data: { state: ORDER_DISPATCHED } });
      if (o.count !== 1) throw new Error('order_not_awaiting');
      return ids;
    });
    return { ok: true, shipmentIds };
  } catch (e) {
    // Driver soft-lock conflict on a Shipment insert → driver_busy.
    if (isUniqueViolation(e) && uniqueViolationTarget(e).includes('driverId')) {
      return { ok: false, error: 'driver_busy' };
    }
    if (e instanceof Error) {
      if (DRIVER_ERRORS.has(e.message) || ['offer_no_longer_pending', 'truck_not_pending', 'order_not_awaiting'].includes(e.message)) {
        return { ok: false, error: e.message as HingeError };
      }
    }
    throw e;
  }
}

/* ------------------------------------------------------- decline / timeout + cascade */

/** Dispatcher declines (auth-scoped) → release all held trucks and cascade to next-best. */
export async function declineAndCascade(
  offerId: string,
  actingCarrierId: string,
): Promise<{ ok: true; outcome: CascadeOutcome } | { ok: false; error: HingeError }> {
  const offer = await prisma.offer.findUnique({ where: { id: offerId } });
  if (!offer) return { ok: false, error: 'offer_not_found' };
  if (offer.carrierId !== actingCarrierId) return { ok: false, error: 'forbidden' };
  return resolveAndCascade(offerId, 'declined');
}

/**
 * Shared resolve-then-advance core, used by manual decline (above) and the timeout
 * job. The release and the advance are SEPARATE transactions: never hold the
 * soft-lock on the current trucks while competing for the next (avoids widening the
 * lock window / cross-order deadlock). Releases ALL N held trucks (pending → available).
 */
export async function resolveAndCascade(
  offerId: string,
  reason: 'declined' | 'timed_out',
): Promise<{ ok: true; outcome: CascadeOutcome } | { ok: false; error: HingeError }> {
  const offer = await prisma.offer.findUnique({ where: { id: offerId } });
  if (!offer) return { ok: false, error: 'offer_not_found' };

  // Release half: claim the pending offer + free ALL its trucks (pending → available only).
  const released = await prisma.$transaction(async (tx) => {
    // `reason` ('declined' | 'timed_out') IS already the resulting offer state, so it's
    // written directly — it was never a literal to hoist, and routing it through the
    // machine would be an identity round-trip (decline→declined, timeout→timed_out).
    const claim = await tx.offer.updateMany({ where: { id: offerId, state: 'pending' }, data: { state: reason, respondedAt: new Date() } });
    if (claim.count !== 1) return false; // already accepted/declined/superseded by someone else
    const trucks = await heldTruckIds(tx, offerId, offer.truckId);
    // Free ALL held trucks in one flip (pending → available only; never frees an on_job truck, #5).
    if (trucks.length) await tx.truck.updateMany({ where: { id: { in: trucks }, state: 'pending' }, data: { state: TRUCK_RELEASED } });
    return true;
  });
  if (!released) return { ok: true, outcome: 'already_resolved' };

  return advanceCascade(offer.orderId);
}

/** Advance the order to its next-best carrier (with ≥ N free trucks), or cancel if exhausted. */
async function advanceCascade(orderId: string): Promise<{ ok: true; outcome: CascadeOutcome } | { ok: false; error: HingeError }> {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order || order.state !== 'awaiting_acceptance') return { ok: true, outcome: 'order_not_awaiting' };
  if (!order.truckClass || order.weightTon == null) return { ok: false, error: 'order_incomplete' };
  const need = Math.max(1, order.trucksNeeded ?? 1);
  const cls = order.truckClass as TruckClassKey;
  const weight = order.weightTon;
  // K5 / Wave 4: cargo requirements for the length gate — same criteria sourcing used.
  const req = loadRequirements(order.cargoItems as CargoItemsPayload | null);

  const priorOffers = await prisma.offer.findMany({ where: { orderId }, select: { carrierId: true, rank: true } });
  // Next rank = max existing rank + 1 (robust "Nth attempt"; not count(), which a
  // future out-of-band offer state could desync, and which would reuse a rank
  // after a deletion).
  const nextRankBase = priorOffers.reduce((max, o) => Math.max(max, o.rank), -1) + 1;

  // Re-source LIVE each step: only carriers with ≥ N available suitable trucks, ranked.
  const matches = await findMatchingCarriers(cls, weight, need, req);
  const candidates: CarrierCandidate[] = matches.map((m) => ({ carrierId: m.carrier.id, verified: true }));

  const triedSet = priorOffers.map((o) => o.carrierId);
  let attempt = 0;
  // Loop: pick next untried carrier, lock its N trucks; on a concurrent lock (truck
  // taken) skip to the next. Exhausted → cancel the order (no charge).
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const next = selectNextCarrier(triedSet, candidates);
    if (!next) {
      await prisma.order.updateMany({ where: { id: orderId, state: 'awaiting_acceptance' }, data: { state: ORDER_CANCELLED } });
      return { ok: true, outcome: 'cancelled' };
    }
    triedSet.push(next.carrierId);
    // The N trucks to lock for this carrier, derived live (availability can change
    // since the re-source above; the lock txn is the final arbiter).
    const truckIds = await availableTruckIdsForCarrier(next.carrierId, cls, weight, need, req);
    if (truckIds.length < need) continue; // lost availability — try the next carrier
    const rank = nextRankBase + attempt;
    attempt++;
    try {
      await prisma.$transaction((tx) => lockTrucksForOffer(tx, { orderId, carrierId: next.carrierId, rank, truckIds }));
      // After-commit, non-fatal: a "cascade" (rank > 0) is waiting for THIS carrier (Lintas channel).
      const n = noticeOffer(orderId, order.originKota, order.destKota, need, rank);
      await safePostSystemMessage(next.carrierId, n.body, n.dedupKey);
      return { ok: true, outcome: 'cascaded' };
    } catch (e) {
      if (isLockConflict(e)) continue; // truck taken between re-source and lock → next carrier
      throw e;
    }
  }
}

/* --------------------------------------------------------------- customer cancel */

/**
 * Customer cancels any time during the window: pending offer → superseded, ALL held
 * trucks freed, order cancelled. Auth-scoped: the order must belong to `accountId`'s
 * customer. Returns `cancelled: false` when nothing was cancellable (e.g. the order
 * already dispatched — accept won the race), so the caller never reports a false
 * "cancelled".
 */
export async function cancelByCustomer(
  orderId: string,
  accountId: string,
): Promise<{ ok: true; cancelled: boolean } | { ok: false; error: HingeError }> {
  const customer = await prisma.customer.findUnique({ where: { accountId } });
  if (!customer) return { ok: false, error: 'forbidden' };
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return { ok: false, error: 'order_not_found' };
  if (order.customerId !== customer.id) return { ok: false, error: 'forbidden' };

  const cancelled = await prisma.$transaction(async (tx) => {
    const pending = await tx.offer.findFirst({ where: { orderId, state: 'pending' } });
    if (pending) {
      await tx.offer.updateMany({ where: { id: pending.id, state: 'pending' }, data: { state: OFFER_SUPERSEDED, respondedAt: new Date() } });
      const trucks = await heldTruckIds(tx, pending.id, pending.truckId);
      if (trucks.length) await tx.truck.updateMany({ where: { id: { in: trucks }, state: 'pending' }, data: { state: TRUCK_RELEASED } });
    }
    const o = await tx.order.updateMany({ where: { id: orderId, state: { in: ['awaiting_acceptance', 'sourcing'] } }, data: { state: ORDER_CANCELLED } });
    return o.count === 1;
  });
  return { ok: true, cancelled };
}

/* --------------------------------------------------------------- timeout sweep */

/**
 * Resolve all offers whose countdown has expired (server-side countdown, invariant
 * #2). Each expired pending offer is timed-out and cascaded via the SAME
 * `resolveAndCascade` core as a manual decline — so a dispatcher who never responds is
 * handled identically to one who declines. Idempotent and restart-safe: it only ever
 * acts on `pending` offers past `countdownExpiresAt`, and the atomic `WHERE
 * state='pending'` claim inside `resolveAndCascade` means a racing accept still wins
 * cleanly.
 *
 * Each offer is resolved in its own try/catch so one poison offer can't abort the
 * whole batch, and a genuine failure is reported as `failed` (distinct from the benign
 * `already_resolved`) rather than silently mislabeled. `now` is injectable for tests.
 */
export async function sweepExpiredOffers(now: Date = new Date()): Promise<{ offerId: string; outcome: CascadeOutcome }[]> {
  const expired = await prisma.offer.findMany({
    where: { state: 'pending', countdownExpiresAt: { lte: now } },
    select: { id: true },
    orderBy: { countdownExpiresAt: 'asc' },
  });
  const results: { offerId: string; outcome: CascadeOutcome }[] = [];
  for (const { id } of expired) {
    try {
      const r = await resolveAndCascade(id, 'timed_out');
      results.push({ offerId: id, outcome: r.ok ? r.outcome : 'failed' });
      if (!r.ok) olog.error({ offerId: id, error: r.error }, 'offer timeout resolve failed');
    } catch (e) {
      results.push({ offerId: id, outcome: 'failed' });
      olog.error({ err: e, offerId: id }, 'offer timeout sweep threw');
    }
  }
  return results;
}

/* --------------------------------------------------------------- stalled-cascade reconcile */

/**
 * Grace before a pending-offer-less awaiting order is treated as STALLED. `resolveAndCascade`
 * runs the truck-release and `advanceCascade` as two separate transactions (so it never holds
 * the soft-lock on the current trucks while competing for the next), so there's a sub-second
 * window where an order is legitimately `awaiting_acceptance` with no pending offer. This grace
 * keeps the reconcile from racing that normal window — only a window that stayed open far longer
 * than any release→advance hop is a real wedge.
 */
const STALLED_CASCADE_GRACE_MS = 3 * 60 * 1000;

/**
 * Reconcile orders STUCK mid-cascade. If `advanceCascade` throws after the release txn
 * committed (a transient DB error in re-source, or a process crash between the two txns), the
 * order is left `awaiting_acceptance` with NO pending offer — and `sweepExpiredOffers` only
 * scans `pending` offers, so nothing ever brings it back (the order would need manual surgery).
 * This finds those orders (past the grace, so a normal in-flight cascade isn't touched) and
 * re-runs the SAME `advanceCascade` — idempotent: it either advances to the next carrier or
 * cancels when exhausted. Each order is guarded so one poison row can't abort the batch.
 *
 * `now` is injectable for tests. Returns how many orders it actually moved (cascaded/cancelled).
 */
export async function sweepStalledCascades(now: Date = new Date()): Promise<{ recovered: number }> {
  // The live awaiting set is small (orders mid-hinge), so this is bounded. No Order→Offer
  // relation exists (soft refs), so subtract the pending-offer order ids by hand.
  const awaiting = await prisma.order.findMany({ where: { state: 'awaiting_acceptance' }, select: { id: true } });
  if (awaiting.length === 0) return { recovered: 0 };
  const pending = await prisma.offer.findMany({
    where: { orderId: { in: awaiting.map((o) => o.id) }, state: 'pending' },
    select: { orderId: true },
  });
  const hasPending = new Set(pending.map((p) => p.orderId));
  const stalled = awaiting.filter((o) => !hasPending.has(o.id));

  let recovered = 0;
  for (const { id } of stalled) {
    try {
      // Confirm it's genuinely stalled, not mid-hop: the most recent offer must have resolved
      // longer ago than the grace. (A true wedge always has a resolved offer — startHinge
      // creates the pending offer + moves the order in ONE txn, so only the cascade window
      // produces an awaiting order with no pending offer.)
      const latest = await prisma.offer.findFirst({ where: { orderId: id }, orderBy: { respondedAt: 'desc' }, select: { respondedAt: true } });
      if (!latest?.respondedAt || now.getTime() - latest.respondedAt.getTime() < STALLED_CASCADE_GRACE_MS) continue;
      const r = await advanceCascade(id);
      if (r.ok && (r.outcome === 'cascaded' || r.outcome === 'cancelled')) {
        recovered++;
        olog.warn({ orderId: id, outcome: r.outcome }, 'reconciled stalled cascade');
      } else if (!r.ok) {
        olog.error({ orderId: id, error: r.error }, 'stalled cascade reconcile failed');
      }
    } catch (e) {
      olog.error({ err: e, orderId: id }, 'stalled cascade reconcile threw');
    }
  }
  return { recovered };
}

/* --------------------------------------------------------------- dispatcher inbox reads */

export interface InboxOfferTruck {
  id: string;
  type: string;
  plate: string | null;
}
export interface InboxOffer {
  offerId: string;
  rank: number;
  trucksNeeded: number;
  countdownExpiresAt: Date | null;
  order: { id: string; originKota: string | null; originKab: string | null; destKota: string | null; destKab: string | null; cargoDesc: string | null; weightTon: number | null; truckClass: string | null; distanceKm: number | null; allInPrice: string | null; shipDate: string | null };
  /** The N trucks this offer holds — the dispatcher assigns one driver per truck. */
  trucks: InboxOfferTruck[];
}

/** A carrier's currently-pending offers (the dispatcher inbox), each with its held trucks. */
export async function listPendingOffersForCarrier(carrierId: string): Promise<InboxOffer[]> {
  const offers = await prisma.offer.findMany({
    where: { carrierId, state: 'pending' },
    orderBy: { createdAt: 'asc' },
  });
  if (offers.length === 0) return [];

  // Batch the order + held-truck lookups (avoid an N+1 per offer).
  const orderIds = [...new Set(offers.map((o) => o.orderId))];
  const offerIds = offers.map((o) => o.id);
  const [orders, offerTrucks] = await Promise.all([
    prisma.order.findMany({ where: { id: { in: orderIds } } }),
    prisma.offerTruck.findMany({ where: { offerId: { in: offerIds } } }),
  ]);
  const truckIds = [...new Set(offerTrucks.map((ot) => ot.truckId))];
  const trucks = truckIds.length ? await prisma.truck.findMany({ where: { id: { in: truckIds } } }) : [];
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const truckById = new Map(trucks.map((t) => [t.id, t]));
  const heldByOffer = new Map<string, InboxOfferTruck[]>();
  for (const ot of offerTrucks) {
    const t = truckById.get(ot.truckId);
    if (!t) continue;
    const list = heldByOffer.get(ot.offerId) ?? [];
    list.push({ id: t.id, type: t.type, plate: t.plate });
    heldByOffer.set(ot.offerId, list);
  }

  return offers.map((o) => {
    const order = orderById.get(o.orderId);
    // Fall back to the representative truck if an offer somehow has no OfferTruck rows.
    let held = heldByOffer.get(o.id) ?? [];
    if (held.length === 0 && o.truckId) {
      const t = truckById.get(o.truckId);
      if (t) held = [{ id: t.id, type: t.type, plate: t.plate }];
    }
    return {
      offerId: o.id,
      rank: o.rank,
      trucksNeeded: order?.trucksNeeded ?? (held.length || 1),
      countdownExpiresAt: o.countdownExpiresAt,
      order: order
        ? { id: order.id, originKota: order.originKota, originKab: order.originKab, destKota: order.destKota, destKab: order.destKab, cargoDesc: order.cargoDesc, weightTon: order.weightTon, truckClass: order.truckClass, distanceKm: order.distanceKm, allInPrice: order.allInPrice?.toString() ?? null, shipDate: order.shipDate?.toISOString().slice(0, 10) ?? null }
        : { id: o.orderId, originKota: null, originKab: null, destKota: null, destKab: null, cargoDesc: null, weightTon: null, truckClass: null, distanceKm: null, allInPrice: null, shipDate: null },
      trucks: held,
    };
  });
}

/**
 * Verified drivers a carrier can assign that are NOT already on an active shipment
 * (the accept dropdown). Excluding busy drivers makes the driver soft-lock visible in
 * the UI instead of surfacing as a driver_busy error.
 */
export async function listAssignableDrivers(carrierId: string): Promise<{ id: string; name: string }[]> {
  const busy = await prisma.shipment.findMany({
    where: { carrierId, state: { in: ['assigned', 'loading', 'in_transit'] } },
    select: { driverId: true },
  });
  const busyIds = busy.map((s) => s.driverId);
  const drivers = await prisma.driver.findMany({
    // Soft-deleted drivers (Phase 0) are not assignable.
    where: { carrierId, verificationStatus: 'verified', deletedAt: null, id: { notIn: busyIds.length ? busyIds : ['__none__'] } },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  });
  return drivers;
}
