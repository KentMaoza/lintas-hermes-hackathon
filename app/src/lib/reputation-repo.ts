import { prisma } from '@/lib/db';
import { genId } from '@/lib/ids';
import {
  DELTA_BY_TYPE, scoreFromSums, assessTimeliness, assessTracking, reputationEventLabel,
  DELIVERY_TRACKING_TYPES,
} from '@/lib/reputation';
import { LOCATING_MILESTONE_TYPES } from '@/lib/tracking';
import { logger } from '@/lib/log';
import { Prisma } from '@/generated/prisma';
import type { ReputationEventType } from '@lintas/types';

const rlog = logger('reputation');

/**
 * Reputation (M7) — the write/compute side. Appends to the append-only
 * `ReputationEvent` log and refreshes the cached `Carrier.reputationScore` from it.
 *
 * The events table is the SOURCE OF TRUTH; `reputationScore` is a denormalized cache
 * recomputed from it. Each emit appends + recomputes in one transaction. The cache
 * is best-effort under concurrency (two simultaneous emits can race read-then-write
 * and leave it stale by one event) — that's acceptable: the log is always durable, a
 * later emit / `recomputeCarrierScore` self-heals the cache, and reputation is not
 * money (no invariant rides on the cached number being exact to the millisecond).
 *
 * Every lifecycle hook (POD, dispute) goes through the NON-FATAL `safe*` wrappers so
 * a reputation write can never throw out of delivery or settlement — earning trust
 * points must not be able to break the thing that earned them.
 */

/* --------------------------------------------------------------- core write */

/**
 * Recompute the cached score from the (committed) event log. `tx` to run in a txn.
 * Bounded: two `SUM(delta)` aggregates (positive + negative, each a constant-size
 * result) rather than transferring the whole append-only log — so scoring stays
 * O(1) over the wire no matter how many loads a carrier has completed.
 */
export async function recomputeCarrierScore(carrierId: string, tx: Prisma.TransactionClient = prisma): Promise<number | null> {
  const [pos, neg] = await Promise.all([
    tx.reputationEvent.aggregate({ where: { carrierId, delta: { gte: 0 } }, _sum: { delta: true }, _count: true }),
    tx.reputationEvent.aggregate({ where: { carrierId, delta: { lt: 0 } }, _sum: { delta: true }, _count: true }),
  ]);
  const hasEvents = pos._count + neg._count > 0;
  const score = scoreFromSums(pos._sum.delta ?? 0, neg._sum.delta ?? 0, hasEvents);
  // updateMany (not update) so recomputing a since-removed carrier — e.g. an orphan
  // event reaching the recompute sweep — is a silent no-op rather than a P2025 throw.
  await tx.carrier.updateMany({ where: { id: carrierId }, data: { reputationScore: score } });
  return score;
}

/**
 * Append one or more reputation events for a carrier (deltas stamped from the pure
 * model) and refresh the cached score — all in ONE transaction, so a load's signals
 * land all-or-nothing (no partial reputation footprint) and the score is recomputed
 * exactly once. Throws on DB error — lifecycle callers use the `safe*` wrappers.
 */
export async function emitReputationEvents(
  carrierId: string,
  types: readonly ReputationEventType[],
  orderId?: string | null,
  existingTx?: Prisma.TransactionClient,
): Promise<{ score: number | null }> {
  if (types.length === 0) return { score: null };
  const append = async (tx: Prisma.TransactionClient) => {
    await tx.reputationEvent.createMany({
      data: types.map((type) => ({ id: genId('reputationEvent'), carrierId, orderId: orderId ?? null, type, delta: DELTA_BY_TYPE[type] })),
    });
    return recomputeCarrierScore(carrierId, tx);
  };
  // Reuse a caller's transaction when given one (so the append can be serialized with a
  // row lock — see recordOrderDeliveryReputation's FOR UPDATE); otherwise open our own.
  const score = existingTx ? await append(existingTx) : await prisma.$transaction(append);
  return { score };
}

/** Single-event convenience over `emitReputationEvents`. */
export const emitReputationEvent = (carrierId: string, type: ReputationEventType, orderId?: string | null) =>
  emitReputationEvents(carrierId, [type], orderId);

/** Non-fatal batch emit for lifecycle hooks: never throws (logs + swallows). */
export async function safeEmitReputationEvents(carrierId: string, types: readonly ReputationEventType[], orderId?: string | null): Promise<void> {
  try {
    await emitReputationEvents(carrierId, types, orderId);
  } catch (e) {
    rlog.error({ err: e, carrierId, types }, 'reputation emit failed');
  }
}

/* --------------------------------------------- delivery (POD) → trust signals */

/**
 * Emit the reputation events for a COMPLETED order (NON-FATAL). M9 (DECISIONS 1.5): an
 * order may be N shipments from one carrier, so reputation is judged per ORDER, not per
 * truck — emitted ONCE per order. A completed order always emits its tracking signal
 * (milestones_complete | data_gap) — so the carrier's score becomes non-null on the first
 * completed order — plus on_time | late when the order had an ETA to judge against.
 *
 * Derives everything from the orderId (single carrier; transit START = earliest
 * weighbridge-in; completion = latest POD; tracking = locating pings across ALL shipments),
 * so the two callers — the inline POD path and the reconcile sweep — pass only an orderId
 * and can't derive it differently.
 *
 * "Scored once" is enforced HERE, not by the caller: the guard + append run in ONE
 * transaction that first locks the order row (SELECT … FOR UPDATE), so the inline emit and
 * a concurrent reconcile sweep serialize — the second sees the committed event and skips,
 * never double-writing the append-only log (the same row-lock pattern recordPod uses for
 * order completion). Returns true iff it emitted (false = already scored / not completable).
 */
export async function recordOrderDeliveryReputation(orderId: string): Promise<boolean> {
  try {
    const [order, shipments] = await Promise.all([
      prisma.order.findUnique({ where: { id: orderId }, select: { etaMaxDays: true } }),
      prisma.shipment.findMany({ where: { orderId }, select: { id: true, carrierId: true, state: true, weighbridgeInAt: true, podAt: true } }),
    ]);
    if (!order || shipments.length === 0) return false;
    // Only a fully-delivered order with a real POD time is assessable — never fabricate a
    // completion time (it would mis-judge on_time/late); leave the rest for a later run.
    if (shipments.some((s) => s.state !== 'delivered')) return false;
    const podMs = shipments.map((s) => s.podAt?.getTime()).filter((t): t is number => t != null);
    if (podMs.length === 0) return false;
    const carrierId = shipments[0]!.carrierId;
    const deliveredAt = new Date(Math.max(...podMs));
    // Transit start = the earliest weighbridge-in across the order's trucks.
    const loadedAtMs = shipments.map((s) => s.weighbridgeInAt?.getTime()).filter((t): t is number => t != null);
    const loadedAt = loadedAtMs.length ? new Date(Math.min(...loadedAtMs)) : null;
    // Locating milestones = engagement, summed across ALL the order's shipments. Dead-zone
    // pings COUNT (expected silence, not a gap); only an order with zero locating pings is a
    // data_gap. Shipments are all delivered and recordMilestone refuses pings on a delivered
    // shipment, so this count is stable.
    const trackingPings = await prisma.milestone.count({
      where: { shipmentId: { in: shipments.map((s) => s.id) }, type: { in: [...LOCATING_MILESTONE_TYPES] } },
    });

    const types: ReputationEventType[] = [];
    const timeliness = assessTimeliness({ loadedAt, deliveredAt, etaMaxDays: order.etaMaxDays ?? null });
    if (timeliness) types.push(timeliness);
    types.push(assessTracking(trackingPings)); // always emit a tracking signal → score becomes non-null

    // Lock the order row, re-check the guard, and append in ONE transaction so the inline
    // POD emit and a concurrent reconcile sweep can't both pass the guard and double-write.
    return await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "orders" WHERE "id" = ${orderId} FOR UPDATE`;
      const already = await tx.reputationEvent.findFirst({
        where: { orderId, type: { in: [...DELIVERY_TRACKING_TYPES] } },
        select: { id: true },
      });
      if (already) return false;
      await emitReputationEvents(carrierId, types, orderId, tx);
      return true;
    });
  } catch (e) {
    rlog.error({ err: e, orderId }, 'delivery reputation failed');
    return false;
  }
}

/**
 * Reconcile sweep (Post-M9 Wave 2 — sweep-reconciliation): emit delivery reputation for
 * any delivered/settled order MISSING it. The inline POD path (recordPod → onOrderDelivered)
 * is the primary, near-instant emit; this is the durable catch-up for the rare case it was
 * lost (a crash / emit failure right after the POD commit) — it closes the "delivery
 * signals lost if the emit fails" gap without a formal outbox. Idempotent
 * (`recordOrderDeliveryReputation` skips already-assessed orders) and bounded: the
 * anti-join returns only un-emitted orders, capped, so once the backlog drains each run is
 * cheap — exactly like the invoice/payout sweeps. Driven by a worker cron.
 */
export async function sweepDeliveredForReputation(limit = 200): Promise<{ emitted: number }> {
  // Un-emitted = a delivered/settled order with no delivery tracking signal yet. The type
  // list is driven by DELIVERY_TRACKING_TYPES (not a hardcoded literal) so it can't drift from
  // the emit guard; ::text makes the enum-vs-text comparison robust. Bind it as a plain array
  // via `= ANY()`, not `IN (${Prisma.join(...)})` — a Prisma.Sql from Prisma.join binds as
  // jsonb if the generated client is duplicated under a bundler (text = jsonb).
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT o."id" FROM "orders" o
    WHERE o."state"::text IN ('delivered', 'settled')
      AND NOT EXISTS (
        SELECT 1 FROM "reputation_events" e
        WHERE e."orderId" = o."id" AND e."type"::text = ANY(${[...DELIVERY_TRACKING_TYPES]})
      )
    ORDER BY o."createdAt" DESC
    LIMIT ${limit}
  `;
  // recordOrderDeliveryReputation derives carrier/completion itself and returns whether it
  // actually emitted, so the count reflects real catch-ups, not just candidates scanned.
  let emitted = 0;
  for (const { id } of rows) {
    if (await recordOrderDeliveryReputation(id)) emitted++;
  }
  return { emitted };
}

/**
 * Recompute-cache sweep (Post-M9 Wave 2): refresh every carrier's cached
 * `reputationScore` from the append-only log. The cache is best-effort under concurrency
 * (two simultaneous emits can race read-then-write and leave it stale by one event); this
 * periodic recompute self-heals that drift, and MUST be run after any `DELTA_BY_TYPE`
 * retune (which changes scores without touching the log, so caches go stale). Bounded by
 * the carrier count (only carriers that have events). Driven by a slow worker cron —
 * drift-healing isn't urgent.
 */
export async function sweepRecomputeCarrierScores(): Promise<{ recomputed: number }> {
  const carriers = await prisma.reputationEvent.findMany({ distinct: ['carrierId'], select: { carrierId: true } });
  let recomputed = 0;
  for (const { carrierId } of carriers) {
    // Per-item guard: one poison carrier (a DB error in the aggregate/update) must not abort the
    // whole recompute pass. Count only the ones that actually refreshed.
    try {
      await recomputeCarrierScore(carrierId);
      recomputed++;
    } catch (e) {
      rlog.error({ err: e, carrierId }, 'score recompute threw for carrier');
    }
  }
  return { recomputed };
}

/* --------------------------------------------------- dispute → trust signals */

/**
 * Emit a dispute reputation event for the carrier behind a payout (NON-FATAL).
 * Resolves payout → carrier + invoice → order so the event is attributed to the
 * right load. Called only on the REAL state transition (pending→held / held→paid),
 * never on an idempotent no-op.
 */
export async function safeEmitDisputeEvent(payoutId: string, type: 'dispute_opened' | 'dispute_resolved'): Promise<void> {
  try {
    const payout = await prisma.payout.findUnique({ where: { id: payoutId }, select: { carrierId: true, invoiceId: true } });
    if (!payout) return;
    const invoice = await prisma.invoice.findUnique({ where: { id: payout.invoiceId }, select: { orderId: true } });
    await safeEmitReputationEvents(payout.carrierId, [type], invoice?.orderId ?? null);
  } catch (e) {
    rlog.error({ err: e, payoutId, type }, 'dispute reputation failed');
  }
}

/* --------------------------------------------------------------- reads (M7 surface) */

export interface ReputationView {
  score: number | null; // null = "Baru — belum ada riwayat"
  completedLoads: number; // loads that produced a delivery (tracking) signal
  counts: { type: ReputationEventType; label: string; count: number }[]; // breakdown, desc
}

/**
 * A carrier's reputation summary for display (dashboard self-view + ops). Bounded:
 * the cached score + a `groupBy(type)` aggregate (≤7 rows), not the full event log.
 * `completedLoads` = the count of tracking signals (each delivery emits exactly one
 * milestones_complete XOR data_gap, so summing those two IS the completed-load count
 * without de-duping order ids).
 */
export async function getCarrierReputation(carrierId: string): Promise<ReputationView> {
  const [carrier, grouped] = await Promise.all([
    prisma.carrier.findUnique({ where: { id: carrierId }, select: { reputationScore: true } }),
    prisma.reputationEvent.groupBy({ by: ['type'], where: { carrierId }, _count: { _all: true } }),
  ]);
  const counts = grouped
    .map((g) => ({ type: g.type as ReputationEventType, label: reputationEventLabel(g.type as ReputationEventType), count: g._count._all }))
    .sort((a, b) => b.count - a.count);
  const completedLoads = counts.reduce((n, c) => n + (c.type === 'milestones_complete' || c.type === 'data_gap' ? c.count : 0), 0);
  return { score: carrier?.reputationScore ?? null, completedLoads, counts };
}
