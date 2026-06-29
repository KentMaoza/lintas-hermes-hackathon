/**
 * DB-gated integration test for M9 Slice C — multi-truck lifecycle (DECISIONS 1.5).
 * Drives a 3-truck, single-carrier order end to end and proves:
 *   - the order is delivered ONLY when ALL N shipments deliver (each truck frees on
 *     its own POD; the order flips on the last)
 *   - reputation emits ONCE per order (not once per truck) — judged at the order level
 *   - settlement is one invoice for the whole order (N × per-truck price, set in Slice A)
 *   - the customer status view surfaces all N trucks
 *   - N=1 still flips the order on the single POD (backward compatible)
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import { startHinge, acceptAndAssign } from './offer-repo';
import { recordWeighbridgeIn, recordPod } from './execution-repo';
import { createSourcedOrder, getMyOrderStatus } from './customer-repo';
import { ensureInvoiceForOrder } from './settlement-repo';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_m9c';
const ACCT = `acc_${TAG}`;

async function wipe() {
  const carrierIds = (await prisma.carrier.findMany({ where: { id: { startsWith: `car_${TAG}` } }, select: { id: true } })).map((c) => c.id);
  if (carrierIds.length) await prisma.reputationEvent.deleteMany({ where: { carrierId: { in: carrierIds } } });
  const cust = await prisma.customer.findFirst({ where: { accountId: ACCT } });
  if (cust) {
    const orderIds = (await prisma.order.findMany({ where: { customerId: cust.id }, select: { id: true } })).map((o) => o.id);
    if (orderIds.length) {
      const offerIds = (await prisma.offer.findMany({ where: { orderId: { in: orderIds } }, select: { id: true } })).map((o) => o.id);
      if (offerIds.length) await prisma.offerTruck.deleteMany({ where: { offerId: { in: offerIds } } });
      const shipmentIds = (await prisma.shipment.findMany({ where: { orderId: { in: orderIds } }, select: { id: true } })).map((s) => s.id);
      if (shipmentIds.length) await prisma.milestone.deleteMany({ where: { shipmentId: { in: shipmentIds } } });
      await prisma.payout.deleteMany({ where: { carrierId: { in: carrierIds.length ? carrierIds : ['__none__'] } } });
      await prisma.invoice.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.shipment.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.offer.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    }
    await prisma.customer.deleteMany({ where: { accountId: ACCT } });
  }
  if (carrierIds.length) {
    await prisma.truck.deleteMany({ where: { carrierId: { in: carrierIds } } });
    await prisma.driver.deleteMany({ where: { carrierId: { in: carrierIds } } });
    await prisma.carrier.deleteMany({ where: { id: { in: carrierIds } } });
  }
  await prisma.account.deleteMany({ where: { id: ACCT } });
}

async function seedFleet(suffix: string, n: number) {
  const carrierId = `car_${TAG}_${suffix}`;
  await prisma.carrier.create({ data: { id: carrierId, companyName: `PT ${suffix}`, status: 'verified' } });
  const truckIds: string[] = [];
  const driverIds: string[] = [];
  for (let i = 0; i < n; i++) {
    const tid = `trk_${TAG}_${suffix}_${i}`;
    await prisma.truck.create({ data: { id: tid, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'available', plate: `KT ${suffix}${i}` } });
    truckIds.push(tid);
    const did = `drv_${TAG}_${suffix}_${i}`;
    await prisma.driver.create({ data: { id: did, carrierId, name: `Driver ${suffix}-${i}`, verificationStatus: 'verified', joinCode: `J9-${TAG}-${suffix}-${i}` } });
    driverIds.push(did);
  }
  return { carrierId, truckIds, driverIds };
}

async function makeOrder(chosenCarrierId: string, trucksNeeded: number) {
  const order = await createSourcedOrder(ACCT, {
    origin: { prov: 'Kalimantan Timur', kota: 'Balikpapan', lat: -1.27, lng: 116.8 },
    dest: { prov: 'Kalimantan Timur', kota: 'Samarinda', lat: -0.5, lng: 117.15 },
    routeType: 'land', distanceKm: 115, cargoDesc: 'Excavator', cargoMode: 'unit',
    truckClass: 'lowbed', weightTon: 30, trucksNeeded, etaMaxDays: 5, shipDate: null,
    chosenCarrierId, allInPriceIDR: 13_000_000 * trucksNeeded,
  });
  return order.id;
}

/** Accept every held truck, pairing each with a driver by position. */
async function acceptAll(offerId: string, carrierId: string, driverIds: string[]) {
  const held = await prisma.offerTruck.findMany({ where: { offerId }, orderBy: { createdAt: 'asc' }, select: { truckId: true } });
  const assignments = held.map((h, i) => ({ truckId: h.truckId, driverId: driverIds[i]! }));
  return acceptAndAssign(offerId, assignments, carrierId);
}

const repEvents = (carrierId: string, orderId: string) =>
  prisma.reputationEvent.findMany({ where: { carrierId, orderId }, orderBy: { createdAt: 'asc' } });

d('M9 Slice C — multi-truck lifecycle (live DB)', () => {
  beforeEach(async () => {
    await wipe();
    await prisma.account.create({ data: { id: ACCT, phone: '+6289900009999' } });
  });
  afterAll(async () => { await wipe(); await prisma.$disconnect(); });

  it('order is delivered ONLY when ALL N trucks deliver; reputation emits once per order', async () => {
    const f = await seedFleet('a', 3);
    const orderId = await makeOrder(f.carrierId, 3);
    const offerId = (await startHinge(orderId) as { offerId: string }).offerId;
    const accepted = await acceptAll(offerId, f.carrierId, f.driverIds);
    expect(accepted.ok).toBe(true);
    const shipmentIds = (accepted as { shipmentIds: string[] }).shipmentIds;
    expect(shipmentIds).toHaveLength(3);

    // Load all three (so each is in_transit), and give one a tracking ping.
    for (const id of shipmentIds) expect((await recordWeighbridgeIn(id, { tonnage: 28 })).ok).toBe(true);
    await prisma.milestone.create({ data: { id: `mst_${TAG}_p`, shipmentId: shipmentIds[0]!, type: 'gps_ping', lat: -1.2, lng: 116.9 } });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).state).toBe('in_transit');

    // Deliver the first two — order MUST stay in_transit, no reputation yet.
    expect((await recordPod(shipmentIds[0]!, {})).ok).toBe(true);
    expect((await recordPod(shipmentIds[1]!, {})).ok).toBe(true);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).state).toBe('in_transit');
    expect(await repEvents(f.carrierId, orderId)).toHaveLength(0); // not emitted until the order completes
    // Their trucks freed per-POD (invariant #5), the third stays on_job.
    expect(await prisma.truck.count({ where: { carrierId: f.carrierId, state: 'available' } })).toBe(2);
    expect(await prisma.truck.count({ where: { carrierId: f.carrierId, state: 'on_job' } })).toBe(1);

    // Deliver the LAST truck → order flips to delivered, reputation emits ONCE.
    expect((await recordPod(shipmentIds[2]!, {})).ok).toBe(true);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).state).toBe('delivered');
    expect(await prisma.truck.count({ where: { carrierId: f.carrierId, state: 'available' } })).toBe(3);

    // ONE order-level reputation footprint: a single timeliness + a single tracking
    // signal (NOT one per truck — that would be up to 6 events for 3 trucks).
    const events = await repEvents(f.carrierId, orderId);
    expect(events.map((e) => e.type).sort()).toEqual(['milestones_complete', 'on_time']);
    expect((await prisma.carrier.findUniqueOrThrow({ where: { id: f.carrierId } })).reputationScore).not.toBeNull();

    // One invoice for the whole order = N × per-truck (3 × 13.000.000).
    const inv = await ensureInvoiceForOrder(orderId);
    expect(inv.ok).toBe(true);
    const invoice = await prisma.invoice.findFirstOrThrow({ where: { orderId } });
    expect(invoice.amount).toBe(39_000_000n);
  });

  it('customer status view surfaces all N trucks', async () => {
    const f = await seedFleet('v', 3);
    const orderId = await makeOrder(f.carrierId, 3);
    const offerId = (await startHinge(orderId) as { offerId: string }).offerId;
    expect((await acceptAll(offerId, f.carrierId, f.driverIds)).ok).toBe(true);

    const view = await getMyOrderStatus(ACCT, orderId);
    expect(view).not.toBeNull();
    expect(view!.trucksNeeded).toBe(3);
    expect(view!.shipments).toHaveLength(3);
    expect(view!.shipments.every((s) => s.state === 'assigned')).toBe(true);
    // distinct plates surfaced
    expect(new Set(view!.shipments.map((s) => s.truckPlate)).size).toBe(3);
  });

  it('N=1 still flips the order on the single POD (backward compatible)', async () => {
    const f = await seedFleet('one', 1);
    const orderId = await makeOrder(f.carrierId, 1);
    const offerId = (await startHinge(orderId) as { offerId: string }).offerId;
    expect((await acceptAll(offerId, f.carrierId, f.driverIds)).ok).toBe(true);
    const shipment = await prisma.shipment.findFirstOrThrow({ where: { orderId } });
    await recordWeighbridgeIn(shipment.id, {});
    expect((await recordPod(shipment.id, {})).ok).toBe(true);
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).state).toBe('delivered');
    const events = await repEvents(f.carrierId, orderId);
    expect(events.map((e) => e.type).sort()).toEqual(['data_gap', 'on_time']); // no pings → data_gap
  });
});
