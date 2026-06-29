import { recordOrderDeliveryReputation, safeEmitDisputeEvent } from '@/lib/reputation-repo';
import { notifyDriverAssigned } from '@/lib/dispatch-repo';

/**
 * Domain-event seam (Post-M9 Wave 1) — the SINGLE place lifecycle side-effects are
 * dispatched. Repos and actions fire a domain event ("this order was delivered",
 * "these shipments were assigned", "a dispute opened / resolved"); the side-effects
 * (M7 reputation, the driver WhatsApp relay, the dispute signals) hang off THESE
 * handlers instead of being hand-placed across the repos.
 *
 * Why this matters: with side-effects funneled through one module, durability attaches
 * BEHIND the handlers without touching transition logic. Wave 2 did this via
 * sweep-reconciliation (the codebase is cron-sweep based, not per-request enqueue):
 * recordOrderDeliveryReputation is idempotent + order-row-serialized and backed by a
 * reconcile sweep. The repos stay about STATE; this file is about what happens AFTER a
 * state change commits.
 *
 * Every handler is NON-FATAL by construction: a side-effect failure must never undo the
 * committed transition that triggered it (a reputation write can't break a delivery; a
 * failed relay can't unwind an acceptance). They delegate to self-catching / idempotent
 * primitives, so callers can `await` them on the hot path.
 *
 * Naming note: delivery reputation is judged PER ORDER (M9 — one order can be N
 * shipments from one carrier, emitted once), so the delivery handler is
 * `onOrderDelivered`, not the per-shipment name the original Wave-1 sketch used.
 */

/**
 * An order's LAST shipment just delivered — fired by the POD that flips the order to
 * `delivered` (recordPod) and, as the durable catch-up, by the reputation reconcile
 * sweep. Emits the order's reputation signals (timeliness + tracking). The callee derives
 * everything from the orderId and is idempotent + order-row-serialized, so firing it from
 * both paths can't double-score. Invoice issuance for a completed order lives next to the
 * POD that triggers it (in recordPod), NOT here — so this seam needs no settlement import
 * and there is no import cycle.
 */
export async function onOrderDelivered(orderId: string): Promise<void> {
  await recordOrderDeliveryReputation(orderId);
}

/**
 * N (truck, driver) pairs were just assigned on accept (M9: one accept = N shipments,
 * one carrier). Today: relay the no-login job link to each driver over WhatsApp.
 * Non-fatal per shipment (notifyDriverAssigned self-catches) and a failed relay never
 * undoes the committed acceptance. Wave 2 moves these onto a pg-boss job off the hot
 * accept path.
 */
export async function onShipmentsAssigned(shipmentIds: readonly string[]): Promise<void> {
  await Promise.all(shipmentIds.map((id) => notifyDriverAssigned(id)));
}

/** A payout dispute was opened (pending → held). Today: the carrier reputation signal. */
export async function onDisputeOpened(payoutId: string): Promise<void> {
  await safeEmitDisputeEvent(payoutId, 'dispute_opened');
}

/** A payout dispute was resolved in the carrier's favour (held → paid). Today: reputation. */
export async function onDisputeResolved(payoutId: string): Promise<void> {
  await safeEmitDisputeEvent(payoutId, 'dispute_resolved');
}
