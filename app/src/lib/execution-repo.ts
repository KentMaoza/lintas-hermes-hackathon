import { prisma } from '@/lib/db';
import { genId } from '@/lib/ids';
import { isValidException, isPlausibleTonnage, shipmentNext, orderExecutionNext } from '@/lib/execution';
import { truckNext } from '@/lib/offer';
import { driverShipment, carrierShipment } from '@/lib/shipment-auth';
import { onOrderDelivered } from '@/lib/lifecycle-events';
import { ensureInvoiceForOrder } from '@/lib/settlement-repo';
import { logger } from '@/lib/log';

const elog = logger('execution');

/**
 * Execution transitions (M5) — the DB side of the post-dispatch lifecycle.
 *
 * Every transition is an atomic, conditional `updateMany({ where: { state: $expected }})`
 * so it is race-safe; the TARGET state comes from the pure state machine
 * (shipmentNext / orderExecutionNext / truckNext) rather than a hardcoded literal,
 * so the machine and the repo can't diverge (review #10). POD is the ONLY place a
 * truck leaves `on_job` — invariant #5 — gated on `currentShipmentId` so it can
 * never free the wrong truck. No money moves here (settlement is M6).
 *
 * Actor auth (driver by join code, dispatcher by carrier) lives in shipment-auth.
 */

export type ExecError =
  | 'shipment_not_found' | 'forbidden' | 'bad_state' | 'invalid_exception' | 'invalid_tonnage';

type ExecResult = { ok: true } | { ok: false; error: ExecError };

/**
 * A conditional update can match 0 rows because someone else just won the SAME
 * transition (a dispatcher fallback + the driver both confirming). Re-read: if the
 * shipment already reached a target state, that's an idempotent success, not an
 * error (review #4).
 */
async function okIfAlreadyAt(shipmentId: string, targets: readonly string[]): Promise<ExecResult> {
  const after = await prisma.shipment.findUnique({ where: { id: shipmentId }, select: { state: true } });
  return after && targets.includes(after.state) ? { ok: true } : { ok: false, error: 'bad_state' };
}

/* ---------------------------------------------------------------- core */

/**
 * Weighbridge-in (load confirmed): Shipment assigned|loading → in_transit, Order
 * dispatched → in_transit. Idempotent for an already-in_transit/delivered shipment.
 */
export async function recordWeighbridgeIn(
  shipmentId: string,
  data: { tonnage?: number | null; photoRef?: string | null },
): Promise<ExecResult> {
  if (!isPlausibleTonnage(data.tonnage)) return { ok: false, error: 'invalid_tonnage' };
  const shp = await prisma.shipment.findUnique({ where: { id: shipmentId } });
  if (!shp) return { ok: false, error: 'shipment_not_found' };
  if (shp.state === 'in_transit' || shp.state === 'delivered') return { ok: true }; // idempotent
  const next = shipmentNext(shp.state, 'confirm_loaded'); // in_transit from assigned|loading, else null
  if (!next) return { ok: false, error: 'bad_state' };
  try {
    await prisma.$transaction(async (tx) => {
      const s = await tx.shipment.updateMany({
        where: { id: shipmentId, state: { in: ['assigned', 'loading'] } },
        data: { state: next, weighbridgeInTonnage: data.tonnage ?? null, weighbridgeInPhotoRef: data.photoRef ?? null, weighbridgeInAt: new Date() },
      });
      if (s.count !== 1) throw new Error('bad_state');
      const orderNext = orderExecutionNext('dispatched', 'confirm_loaded');
      if (orderNext) await tx.order.updateMany({ where: { id: shp.orderId, state: 'dispatched' }, data: { state: orderNext } });
    });
    return { ok: true };
  } catch (e) {
    if (e instanceof Error && e.message === 'bad_state') return okIfAlreadyAt(shipmentId, ['in_transit', 'delivered']);
    throw e;
  }
}

/**
 * POD (delivery confirmed): Shipment in_transit → delivered, the TRUCK on_job →
 * available (invariant #5 — the only place this flip happens), and — M9 (DECISIONS
 * 1.5) — the ORDER → delivered ONLY when ALL its shipments are delivered (each truck
 * frees on its own POD; the order flips on the last). All atomic. Idempotent for an
 * already-delivered shipment.
 *
 * Concurrency: an order's final two PODs could otherwise each see the other truck as
 * still in_transit and neither flip the order. The txn locks the order row
 * (`SELECT … FOR UPDATE`) before the all-delivered check, so the "am I the last?"
 * decision serializes — exactly one POD flips the order and emits reputation.
 */
export async function recordPod(
  shipmentId: string,
  data: { photoRef?: string | null },
): Promise<ExecResult> {
  const shp = await prisma.shipment.findUnique({ where: { id: shipmentId } });
  if (!shp) return { ok: false, error: 'shipment_not_found' };
  if (shp.state === 'delivered') return { ok: true }; // idempotent — already counted, no re-emit
  const next = shipmentNext(shp.state, 'deliver'); // delivered from in_transit, else null
  if (!next) return { ok: false, error: 'bad_state' };
  const deliveredAt = new Date();
  try {
    const orderCompleted = await prisma.$transaction(async (tx) => {
      const s = await tx.shipment.updateMany({
        where: { id: shipmentId, state: 'in_transit' },
        data: { state: next, podPhotoRef: data.photoRef ?? null, podAt: deliveredAt },
      });
      if (s.count !== 1) throw new Error('bad_state');
      // invariant #5: the truck frees ONLY here, on delivery confirmation, and only
      // if still on_job for THIS shipment. Target state comes from the truck machine.
      const truckTo = truckNext('on_job', 'deliver'); // available
      if (truckTo) await tx.truck.updateMany({
        where: { id: shp.truckId, state: 'on_job', currentShipmentId: shipmentId },
        data: { state: truckTo, currentShipmentId: null },
      });
      // M9: the ORDER is delivered only when every shipment is. Lock the order row
      // FIRST so concurrent final PODs serialize their all-delivered check (otherwise
      // each could see the other still in_transit and the order would never flip).
      await tx.$queryRaw`SELECT 1 FROM "orders" WHERE "id" = ${shp.orderId} FOR UPDATE`;
      const remaining = await tx.shipment.count({ where: { orderId: shp.orderId, state: { not: 'delivered' } } });
      if (remaining > 0) return false; // other trucks still out → order stays in_transit
      const orderNext = orderExecutionNext('in_transit', 'deliver'); // delivered
      if (!orderNext) return false;
      const o = await tx.order.updateMany({ where: { id: shp.orderId, state: 'in_transit' }, data: { state: orderNext } });
      return o.count === 1; // this POD completed the order
    });
    // Completed ORDER → fire the post-delivery side-effects ONCE (only the POD that
    // flipped the order to delivered reaches here). Reputation goes through the seam;
    // invoice issuance is triggered here too (delivery = the single trigger; the
    // lazy-read + invoiceSweep stay as backstops). Both NON-FATAL: a side-effect failure
    // must not undo a delivery that already happened (#5).
    if (orderCompleted) {
      await onOrderDelivered(shp.orderId);
      try { await ensureInvoiceForOrder(shp.orderId); }
      catch (e) { elog.error({ err: e, orderId: shp.orderId }, 'invoice issuance at delivery failed'); }
    }
    return { ok: true };
  } catch (e) {
    if (e instanceof Error && e.message === 'bad_state') return okIfAlreadyAt(shipmentId, ['delivered']);
    throw e;
  }
}

/**
 * Log a shipment exception (stuck / breakdown / washout). Does NOT change state.
 *
 * Wave 4 (tracking completeness): also surface it on the tracking timeline as a generic
 * `exception` milestone ("Kendala"). Visibility is customer + dispatcher — the label
 * carries no detail (the raw note stays on the ShipmentException for ops), so a breakdown
 * is visible to the customer without leaking specifics. `exception` is NOT a locating type,
 * so it never resets the silence clock or counts toward the reputation tracking signal.
 * Both writes share ONE transaction: the timeline marker and its backing record land together.
 */
export async function recordException(
  shipmentId: string,
  input: { type: string; note?: string | null },
): Promise<ExecResult> {
  if (!isValidException(input.type)) return { ok: false, error: 'invalid_exception' };
  const shp = await prisma.shipment.findUnique({ where: { id: shipmentId }, select: { id: true } });
  if (!shp) return { ok: false, error: 'shipment_not_found' };
  await prisma.$transaction(async (tx) => {
    await tx.shipmentException.create({
      data: { id: genId('shipmentException'), shipmentId, type: input.type, note: input.note ?? null },
    });
    await tx.milestone.create({
      data: { id: genId('milestone'), shipmentId, type: 'exception', recordedAt: new Date() },
    });
  });
  return { ok: true };
}

/* --------------------------------------------------- driver-scoped (join code) */

export async function driverConfirmLoaded(joinCode: string, shipmentId: string, data: { tonnage?: number | null; photoRef?: string | null }): Promise<ExecResult> {
  if (!(await driverShipment(joinCode, shipmentId))) return { ok: false, error: 'forbidden' };
  return recordWeighbridgeIn(shipmentId, data);
}
export async function driverConfirmPod(joinCode: string, shipmentId: string, data: { photoRef?: string | null }): Promise<ExecResult> {
  if (!(await driverShipment(joinCode, shipmentId))) return { ok: false, error: 'forbidden' };
  return recordPod(shipmentId, data);
}
export async function driverReportException(joinCode: string, shipmentId: string, input: { type: string; note?: string | null }): Promise<ExecResult> {
  if (!(await driverShipment(joinCode, shipmentId))) return { ok: false, error: 'forbidden' };
  return recordException(shipmentId, input);
}

/* ------------------------------------------------ carrier-scoped (dispatcher) */

export async function carrierConfirmLoaded(carrierId: string, shipmentId: string, data: { tonnage?: number | null; photoRef?: string | null }): Promise<ExecResult> {
  if (!(await carrierShipment(carrierId, shipmentId))) return { ok: false, error: 'forbidden' };
  return recordWeighbridgeIn(shipmentId, data);
}
export async function carrierConfirmPod(carrierId: string, shipmentId: string, data: { photoRef?: string | null }): Promise<ExecResult> {
  if (!(await carrierShipment(carrierId, shipmentId))) return { ok: false, error: 'forbidden' };
  return recordPod(shipmentId, data);
}
