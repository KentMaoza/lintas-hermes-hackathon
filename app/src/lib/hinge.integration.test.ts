/**
 * DB-gated integration test for the M3 Slice-A hinge (synchronous core). Proves
 * the concurrency-critical paths the design flagged:
 *   - soft-lock: two customers can't book the same truck (invariant #1)
 *   - accept → Shipment + truck on_job + order dispatched, NO money (1.6/1.8)
 *   - manual decline → cascade to next-best carrier (re-sourced live)
 *   - cascade exhaustion → order cancelled, NO money
 *   - driver-from-wrong-carrier rejected, offer stays pending (invariant: validation)
 *   - cascade skips a concurrently-locked truck and lands on the next available one
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import { startHinge, acceptAndAssign, declineAndCascade, cancelByCustomer, listAssignableDrivers } from './offer-repo';
import { createSourcedOrder } from './customer-repo';
import { genId } from './ids';
import { countdownExpiry } from './offer';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_hinge';
const ACCT = `acc_${TAG}`;

async function wipe() {
  // delete in FK-free order (no cascades in this model)
  const carrierIds = (await prisma.carrier.findMany({ where: { id: { startsWith: `car_${TAG}` } }, select: { id: true } })).map((c) => c.id);
  const cust = await prisma.customer.findFirst({ where: { accountId: ACCT } });
  if (cust) {
    const orderIds = (await prisma.order.findMany({ where: { customerId: cust.id }, select: { id: true } })).map((o) => o.id);
    if (orderIds.length) {
      const offerIds = (await prisma.offer.findMany({ where: { orderId: { in: orderIds } }, select: { id: true } })).map((o) => o.id);
      if (offerIds.length) await prisma.offerTruck.deleteMany({ where: { offerId: { in: offerIds } } });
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

/** Seed a verified carrier with one verified available lowbed + one verified driver. */
async function seedCarrier(suffix: string) {
  const carrierId = `car_${TAG}_${suffix}`;
  const truckId = `trk_${TAG}_${suffix}`;
  const driverId = `drv_${TAG}_${suffix}`;
  await prisma.carrier.create({ data: { id: carrierId, companyName: `Carrier ${suffix}`, status: 'verified' } });
  await prisma.truck.create({ data: { id: truckId, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'available' } });
  await prisma.driver.create({ data: { id: driverId, carrierId, name: `Driver ${suffix}`, verificationStatus: 'verified', joinCode: `J-${TAG}-${suffix}` } });
  return { carrierId, truckId, driverId };
}

/** Seed a verified carrier with `trucks` available lowbeds + `drivers` verified drivers (M9). */
async function seedFleet(suffix: string, trucks: number, drivers: number) {
  const carrierId = `car_${TAG}_${suffix}`;
  await prisma.carrier.create({ data: { id: carrierId, companyName: `Carrier ${suffix}`, status: 'verified' } });
  const truckIds: string[] = [];
  for (let i = 0; i < trucks; i++) {
    const id = `trk_${TAG}_${suffix}_${i}`;
    await prisma.truck.create({ data: { id, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'available' } });
    truckIds.push(id);
  }
  const driverIds: string[] = [];
  for (let i = 0; i < drivers; i++) {
    const id = `drv_${TAG}_${suffix}_${i}`;
    await prisma.driver.create({ data: { id, carrierId, name: `Driver ${suffix}-${i}`, verificationStatus: 'verified', joinCode: `J-${TAG}-${suffix}-${i}` } });
    driverIds.push(id);
  }
  return { carrierId, truckIds, driverIds };
}

async function makeOrder(chosenCarrierId: string, trucksNeeded = 1) {
  const order = await createSourcedOrder(ACCT, {
    origin: { prov: 'Kalimantan Timur', kota: 'Balikpapan', lat: -1.27, lng: 116.8 },
    dest: { prov: 'Kalimantan Timur', kota: 'Samarinda', lat: -0.5, lng: 117.15 },
    routeType: 'land', distanceKm: 115, cargoDesc: 'Excavator', cargoMode: 'unit',
    truckClass: 'lowbed', weightTon: 30, trucksNeeded, shipDate: null,
    chosenCarrierId, allInPriceIDR: 13_000_000,
  });
  return order.id;
}

/** Build accept assignments by pairing the offer's held trucks with the given drivers. */
async function assignmentsFor(offerId: string, driverIds: string[]) {
  const held = await prisma.offerTruck.findMany({ where: { offerId }, orderBy: { createdAt: 'asc' }, select: { truckId: true } });
  return held.map((h, i) => ({ truckId: h.truckId, driverId: driverIds[i]! }));
}

const noMoney = async (orderId: string) => {
  // No Invoice for this order, and therefore no Payout (Payout links via invoiceId).
  expect(await prisma.invoice.count({ where: { orderId } })).toBe(0);
  expect(await prisma.payout.count()).toBe(0); // M3 moves zero money at all (1.6/1.8)
};

d('M3 hinge — Slice A (live DB)', () => {
  beforeEach(async () => {
    await wipe();
    await prisma.account.create({ data: { id: ACCT, phone: '+6289900003333' } });
  });
  afterAll(async () => { await wipe(); await prisma.$disconnect(); });

  it('accept → Shipment + truck on_job + order dispatched, no money', async () => {
    const a = await seedCarrier('a');
    const orderId = await makeOrder(a.carrierId);
    const started = await startHinge(orderId);
    expect(started.ok).toBe(true);
    const offerId = (started as { offerId: string }).offerId;

    const accepted = await acceptAndAssign(offerId, [{ truckId: a.truckId, driverId: a.driverId }], a.carrierId);
    expect(accepted.ok).toBe(true);

    const offer = await prisma.offer.findUniqueOrThrow({ where: { id: offerId } });
    const truck = await prisma.truck.findUniqueOrThrow({ where: { id: a.truckId } });
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    const shipments = await prisma.shipment.findMany({ where: { orderId } });
    expect(offer.state).toBe('accepted');
    expect(truck.state).toBe('on_job');
    expect(truck.currentShipmentId).toBe(shipments[0]?.id);
    expect(order.state).toBe('dispatched');
    expect(shipments).toHaveLength(1);
    await noMoney(orderId);
  });

  it('soft-lock: two orders for the same truck — exactly one wins (invariant #1)', async () => {
    const a = await seedCarrier('a');
    const o1 = await makeOrder(a.carrierId);
    const o2 = await makeOrder(a.carrierId);
    const [r1, r2] = await Promise.all([startHinge(o1), startHinge(o2)]);
    const wins = [r1, r2].filter((r) => r.ok).length;
    expect(wins).toBe(1); // the other got truck_unavailable / carrier_unavailable
    // exactly one pending offer references the truck; the truck is pending once
    const pendingOnTruck = await prisma.offer.count({ where: { truckId: a.truckId, state: 'pending' } });
    expect(pendingOnTruck).toBe(1);
    const truck = await prisma.truck.findUniqueOrThrow({ where: { id: a.truckId } });
    expect(truck.state).toBe('pending');
  });

  it('manual decline → cascade to the next-best carrier (re-sourced live)', async () => {
    const a = await seedCarrier('a');
    const b = await seedCarrier('b');
    const orderId = await makeOrder(a.carrierId);
    const started = await startHinge(orderId);
    const offerA = (started as { offerId: string }).offerId;

    const declined = await declineAndCascade(offerA, a.carrierId);
    expect(declined.ok && declined.outcome).toBe('cascaded');

    const offA = await prisma.offer.findUniqueOrThrow({ where: { id: offerA } });
    const truckA = await prisma.truck.findUniqueOrThrow({ where: { id: a.truckId } });
    expect(offA.state).toBe('declined');
    expect(truckA.state).toBe('available'); // freed (pending → available, not on_job)

    const pending = await prisma.offer.findFirstOrThrow({ where: { orderId, state: 'pending' } });
    expect(pending.carrierId).toBe(b.carrierId);
    expect(pending.rank).toBe(1);
    const truckB = await prisma.truck.findUniqueOrThrow({ where: { id: b.truckId } });
    expect(truckB.state).toBe('pending');
    await noMoney(orderId);
  });

  it('cascade exhaustion → order cancelled, no money', async () => {
    const a = await seedCarrier('a'); // only one carrier
    const orderId = await makeOrder(a.carrierId);
    const started = await startHinge(orderId);
    const offerA = (started as { offerId: string }).offerId;

    const declined = await declineAndCascade(offerA, a.carrierId);
    expect(declined.ok && declined.outcome).toBe('cancelled');

    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    const truckA = await prisma.truck.findUniqueOrThrow({ where: { id: a.truckId } });
    expect(order.state).toBe('cancelled');
    expect(truckA.state).toBe('available');
    await noMoney(orderId);
  });

  it('driver from another carrier is rejected; offer stays pending', async () => {
    const a = await seedCarrier('a');
    const b = await seedCarrier('b');
    const orderId = await makeOrder(a.carrierId);
    const started = await startHinge(orderId);
    const offerA = (started as { offerId: string }).offerId;

    const bad = await acceptAndAssign(offerA, [{ truckId: a.truckId, driverId: b.driverId }], a.carrierId); // driver from B
    expect(bad.ok).toBe(false);
    expect((bad as { error: string }).error).toBe('driver_wrong_carrier');

    const offer = await prisma.offer.findUniqueOrThrow({ where: { id: offerA } });
    const truck = await prisma.truck.findUniqueOrThrow({ where: { id: a.truckId } });
    expect(offer.state).toBe('pending'); // claim rolled back
    expect(truck.state).toBe('pending');
    expect(await prisma.shipment.count({ where: { orderId } })).toBe(0);
  });

  it('cascade skips a concurrently-locked truck and lands on the next available carrier', async () => {
    const a = await seedCarrier('a');
    const b = await seedCarrier('b');
    const c = await seedCarrier('c');
    // lock B with a separate order so its truck is pending
    const lockOrder = await makeOrder(b.carrierId);
    await startHinge(lockOrder);
    const truckBlocked = await prisma.truck.findUniqueOrThrow({ where: { id: b.truckId } });
    expect(truckBlocked.state).toBe('pending');

    // order chooses A; decline → cascade should skip B (locked) and reach C
    const orderId = await makeOrder(a.carrierId);
    const offerA = (await startHinge(orderId) as { offerId: string }).offerId;
    const declined = await declineAndCascade(offerA, a.carrierId);
    expect(declined.ok && declined.outcome).toBe('cascaded');

    const pending = await prisma.offer.findFirstOrThrow({ where: { orderId, state: 'pending' } });
    expect(pending.carrierId).toBe(c.carrierId); // B skipped, landed on C
  });

  it('customer cancel during the window → offer superseded, truck freed, order cancelled', async () => {
    const a = await seedCarrier('a');
    const orderId = await makeOrder(a.carrierId);
    const offerA = (await startHinge(orderId) as { offerId: string }).offerId;

    const cancelled = await cancelByCustomer(orderId, ACCT);
    expect(cancelled.ok && cancelled.cancelled).toBe(true);

    const offer = await prisma.offer.findUniqueOrThrow({ where: { id: offerA } });
    const truck = await prisma.truck.findUniqueOrThrow({ where: { id: a.truckId } });
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(offer.state).toBe('superseded');
    expect(truck.state).toBe('available');
    expect(order.state).toBe('cancelled');
    await noMoney(orderId);
  });

  it('driver soft-lock: same driver cannot be assigned to two concurrent shipments (#1)', async () => {
    // One carrier, TWO trucks, ONE driver. Two pending offers (one per truck).
    const carrierId = `car_${TAG}_dl`;
    await prisma.carrier.create({ data: { id: carrierId, companyName: 'DL Co', status: 'verified' } });
    await prisma.truck.createMany({ data: [
      { id: `trk_${TAG}_dl1`, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'pending' },
      { id: `trk_${TAG}_dl2`, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'pending' },
    ] });
    const driverId = `drv_${TAG}_dl`;
    await prisma.driver.create({ data: { id: driverId, carrierId, name: 'Solo Driver', verificationStatus: 'verified', joinCode: `J-${TAG}-dl` } });

    const o1 = await makeOrder(carrierId);
    const o2 = await makeOrder(carrierId);
    await prisma.order.updateMany({ where: { id: { in: [o1, o2] } }, data: { state: 'awaiting_acceptance' } });
    const now = new Date();
    const ofr1 = genId('offer');
    const ofr2 = genId('offer');
    await prisma.offer.createMany({ data: [
      { id: ofr1, orderId: o1, carrierId, rank: 0, truckId: `trk_${TAG}_dl1`, state: 'pending', countdownStartedAt: now, countdownExpiresAt: countdownExpiry(now) },
      { id: ofr2, orderId: o2, carrierId, rank: 0, truckId: `trk_${TAG}_dl2`, state: 'pending', countdownStartedAt: now, countdownExpiresAt: countdownExpiry(now) },
    ] });

    // First accept with the driver succeeds; the second must be rejected driver_busy.
    const r1 = await acceptAndAssign(ofr1, [{ truckId: `trk_${TAG}_dl1`, driverId }], carrierId);
    const r2 = await acceptAndAssign(ofr2, [{ truckId: `trk_${TAG}_dl2`, driverId }], carrierId);
    const oks = [r1.ok, r2.ok].filter(Boolean).length;
    expect(oks).toBe(1);
    const loser = r1.ok ? r2 : r1;
    expect(loser.ok).toBe(false);
    expect((loser as { error: string }).error).toBe('driver_busy');

    // Exactly one active shipment references the driver.
    const active = await prisma.shipment.count({ where: { driverId, state: { in: ['assigned', 'loading', 'in_transit'] } } });
    expect(active).toBe(1);

    // listAssignableDrivers now excludes the busy driver.
    const assignable = await listAssignableDrivers(carrierId);
    expect(assignable.find((dr) => dr.id === driverId)).toBeUndefined();
  });

  /* ---------------------------- M9: multi-truck, single-carrier (1.5) ---------------------------- */

  it('multi-truck accept → N shipments, N trucks on_job, order dispatched (one carrier)', async () => {
    const f = await seedFleet('mt', 3, 3);
    const orderId = await makeOrder(f.carrierId, 3);
    const started = await startHinge(orderId);
    expect(started.ok).toBe(true);
    const offerId = (started as { offerId: string }).offerId;

    // The offer holds exactly 3 trucks; all 3 are soft-locked (pending).
    const held = await prisma.offerTruck.findMany({ where: { offerId } });
    expect(held).toHaveLength(3);
    const lockedPending = await prisma.truck.count({ where: { carrierId: f.carrierId, state: 'pending' } });
    expect(lockedPending).toBe(3);

    const assignments = await assignmentsFor(offerId, f.driverIds);
    const accepted = await acceptAndAssign(offerId, assignments, f.carrierId);
    expect(accepted.ok).toBe(true);
    expect((accepted as { shipmentIds: string[] }).shipmentIds).toHaveLength(3);

    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    const shipments = await prisma.shipment.findMany({ where: { orderId } });
    const onJob = await prisma.truck.count({ where: { carrierId: f.carrierId, state: 'on_job' } });
    expect(order.state).toBe('dispatched');
    expect(shipments).toHaveLength(3);
    expect(onJob).toBe(3);
    // Each shipment owns a distinct truck + driver.
    expect(new Set(shipments.map((s) => s.truckId)).size).toBe(3);
    expect(new Set(shipments.map((s) => s.driverId)).size).toBe(3);
    await noMoney(orderId);
  });

  it('multi-truck: all-or-nothing lock — chosen carrier with < N available cannot start', async () => {
    const f = await seedFleet('few', 2, 2); // only 2 trucks
    const orderId = await makeOrder(f.carrierId, 3); // needs 3
    const started = await startHinge(orderId);
    expect(started.ok).toBe(false);
    expect((started as { error: string }).error).toBe('carrier_unavailable');
    // No truck left soft-locked, no offer created (never a half-reserved order).
    expect(await prisma.truck.count({ where: { carrierId: f.carrierId, state: 'pending' } })).toBe(0);
    expect(await prisma.offer.count({ where: { orderId } })).toBe(0);
  });

  it('multi-truck decline → releases ALL N trucks, then cascades on ≥N', async () => {
    const a = await seedFleet('mta', 3, 3);
    const b = await seedFleet('mtb', 3, 3);
    const orderId = await makeOrder(a.carrierId, 3);
    const offerA = (await startHinge(orderId) as { offerId: string }).offerId;

    const declined = await declineAndCascade(offerA, a.carrierId);
    expect(declined.ok && declined.outcome).toBe('cascaded');

    // A's 3 trucks all freed (pending → available, never on_job).
    expect(await prisma.truck.count({ where: { carrierId: a.carrierId, state: 'available' } })).toBe(3);
    // Cascaded to B (which can cover all 3), B's 3 trucks now pending.
    const pending = await prisma.offer.findFirstOrThrow({ where: { orderId, state: 'pending' } });
    expect(pending.carrierId).toBe(b.carrierId);
    expect(await prisma.offerTruck.count({ where: { offerId: pending.id } })).toBe(3);
    expect(await prisma.truck.count({ where: { carrierId: b.carrierId, state: 'pending' } })).toBe(3);
    await noMoney(orderId);
  });

  it('multi-truck cascade skips a carrier that cannot cover all N → cancels if none can', async () => {
    const a = await seedFleet('ca', 3, 3); // chosen
    await seedFleet('cb', 2, 2); // only 2 trucks — cannot cover 3
    const orderId = await makeOrder(a.carrierId, 3);
    const offerA = (await startHinge(orderId) as { offerId: string }).offerId;

    const declined = await declineAndCascade(offerA, a.carrierId);
    // B can't cover 3 and A is tried → cascade exhausted → cancelled.
    expect(declined.ok && declined.outcome).toBe('cancelled');
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(order.state).toBe('cancelled');
    expect(await prisma.truck.count({ where: { carrierId: a.carrierId, state: 'available' } })).toBe(3);
    await noMoney(orderId);
  });

  it('multi-truck customer cancel → all N trucks freed, order cancelled', async () => {
    const f = await seedFleet('cc', 3, 3);
    const orderId = await makeOrder(f.carrierId, 3);
    await startHinge(orderId);

    const cancelled = await cancelByCustomer(orderId, ACCT);
    expect(cancelled.ok && cancelled.cancelled).toBe(true);
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(order.state).toBe('cancelled');
    expect(await prisma.truck.count({ where: { carrierId: f.carrierId, state: 'available' } })).toBe(3);
    await noMoney(orderId);
  });

  it('multi-truck accept rejects a duplicate driver across two trucks (one order)', async () => {
    const f = await seedFleet('dup', 3, 3);
    const orderId = await makeOrder(f.carrierId, 3);
    const offerId = (await startHinge(orderId) as { offerId: string }).offerId;
    // Same driver on two trucks → duplicate_driver (caught before any shipment is created).
    const dupAssignments = await assignmentsFor(offerId, [f.driverIds[0]!, f.driverIds[0]!, f.driverIds[2]!]);
    const bad = await acceptAndAssign(offerId, dupAssignments, f.carrierId);
    expect(bad.ok).toBe(false);
    expect((bad as { error: string }).error).toBe('duplicate_driver');
    // Offer untouched (still pending), no shipments created.
    expect((await prisma.offer.findUniqueOrThrow({ where: { id: offerId } })).state).toBe('pending');
    expect(await prisma.shipment.count({ where: { orderId } })).toBe(0);
  });
});
