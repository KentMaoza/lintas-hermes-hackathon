/**
 * DB-gated integration test for M5 Slice A — execution core + event-driven
 * readiness. Proves:
 *   - weighbridge-in moves shipment + order to in_transit (truck stays on_job)
 *   - POD moves shipment + order to delivered AND frees the truck (invariant #5)
 *   - POD is idempotent (double-tap is a no-op; truck stays available)
 *   - POD before load is rejected (bad_state); the truck is not freed
 *   - implausible tonnage is rejected
 *   - auth: a wrong join code / wrong carrier can't confirm; the right one can
 *   - exceptions are logged; unknown types rejected
 *   - no money moves in M5
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import {
  recordWeighbridgeIn, recordPod, recordException,
  driverConfirmPod, carrierConfirmPod, carrierConfirmLoaded, driverReportException,
} from './execution-repo';
import { getShipmentTimeline } from './tracking-repo';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_exec';

async function wipe() {
  await prisma.shipmentException.deleteMany({ where: { shipmentId: { startsWith: `shp_${TAG}` } } });
  await prisma.milestone.deleteMany({ where: { shipmentId: { startsWith: `shp_${TAG}` } } });
  const carrierIds = (await prisma.carrier.findMany({ where: { id: { startsWith: `car_${TAG}` } }, select: { id: true } })).map((c) => c.id);
  await prisma.shipment.deleteMany({ where: { id: { startsWith: `shp_${TAG}` } } });
  await prisma.order.deleteMany({ where: { id: { startsWith: `ord_${TAG}` } } });
  if (carrierIds.length) {
    await prisma.truck.deleteMany({ where: { carrierId: { in: carrierIds } } });
    await prisma.driver.deleteMany({ where: { carrierId: { in: carrierIds } } });
    await prisma.carrier.deleteMany({ where: { id: { in: carrierIds } } });
  }
  await prisma.customer.deleteMany({ where: { id: { startsWith: `cus_${TAG}` } } });
}

/** Seed a dispatched order + an assigned shipment whose truck is on_job for it
 *  (the post-accept state M3 leaves behind). */
async function seed(suffix: string, opts: { joinCode?: string | null } = {}) {
  const carrierId = `car_${TAG}_${suffix}`;
  const truckId = `trk_${TAG}_${suffix}`;
  const driverId = `drv_${TAG}_${suffix}`;
  const customerId = `cus_${TAG}_${suffix}`;
  const orderId = `ord_${TAG}_${suffix}`;
  const shipmentId = `shp_${TAG}_${suffix}`;
  const joinCode = opts.joinCode === undefined ? `JX-${TAG}-${suffix}` : opts.joinCode;

  await prisma.carrier.create({ data: { id: carrierId, companyName: `PT ${suffix}`, status: 'verified' } });
  await prisma.truck.create({ data: { id: truckId, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'on_job', currentShipmentId: shipmentId, plate: 'KT 9 ZZ' } });
  await prisma.driver.create({ data: { id: driverId, carrierId, name: `Driver ${suffix}`, phone: '0811-7777-8888', verificationStatus: 'verified', joinCode } });
  await prisma.customer.create({ data: { id: customerId, companyName: 'Pabrik X' } });
  await prisma.order.create({ data: { id: orderId, customerId, originKota: 'Balikpapan', destKota: 'Samarinda', weightTon: 30, truckClass: 'lowbed', state: 'dispatched' } });
  await prisma.shipment.create({ data: { id: shipmentId, orderId, carrierId, truckId, driverId, state: 'assigned' } });
  return { carrierId, truckId, driverId, customerId, orderId, shipmentId, joinCode };
}

d('M5 Slice A — execution + readiness (live DB)', () => {
  beforeEach(async () => { await wipe(); });
  afterAll(async () => { await wipe(); await prisma.$disconnect(); });

  it('weighbridge-in → in_transit; POD → delivered + truck auto-frees (invariant #5)', async () => {
    const s = await seed('a');
    expect((await recordWeighbridgeIn(s.shipmentId, { tonnage: 28, photoRef: 'wb1' })).ok).toBe(true);

    let shp = await prisma.shipment.findUniqueOrThrow({ where: { id: s.shipmentId } });
    let order = await prisma.order.findUniqueOrThrow({ where: { id: s.orderId } });
    let truck = await prisma.truck.findUniqueOrThrow({ where: { id: s.truckId } });
    expect(shp.state).toBe('in_transit');
    expect(shp.weighbridgeInTonnage).toBe(28);
    expect(shp.weighbridgeInPhotoRef).toBe('wb1');
    expect(order.state).toBe('in_transit');
    expect(truck.state).toBe('on_job'); // still on the job mid-transit

    expect((await recordPod(s.shipmentId, { photoRef: 'pod1' })).ok).toBe(true);
    shp = await prisma.shipment.findUniqueOrThrow({ where: { id: s.shipmentId } });
    order = await prisma.order.findUniqueOrThrow({ where: { id: s.orderId } });
    truck = await prisma.truck.findUniqueOrThrow({ where: { id: s.truckId } });
    expect(shp.state).toBe('delivered');
    expect(shp.podPhotoRef).toBe('pod1');
    expect(order.state).toBe('delivered');
    expect(truck.state).toBe('available'); // invariant #5: freed ONLY on delivery
    expect(truck.currentShipmentId).toBeNull();

    expect(await prisma.invoice.count({ where: { orderId: s.orderId } })).toBe(0); // no money in M5
    expect(await prisma.payout.count()).toBe(0);
  });

  it('POD is idempotent — a second confirm is a no-op; truck stays available', async () => {
    const s = await seed('a');
    await recordWeighbridgeIn(s.shipmentId, {});
    expect((await recordPod(s.shipmentId, {})).ok).toBe(true);
    expect((await recordPod(s.shipmentId, {})).ok).toBe(true); // idempotent
    const truck = await prisma.truck.findUniqueOrThrow({ where: { id: s.truckId } });
    expect(truck.state).toBe('available');
  });

  it('POD before load is rejected (bad_state); the truck stays on_job', async () => {
    const s = await seed('a');
    const r = await recordPod(s.shipmentId, {});
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toBe('bad_state');
    const truck = await prisma.truck.findUniqueOrThrow({ where: { id: s.truckId } });
    expect(truck.state).toBe('on_job');
  });

  it('rejects implausible tonnage', async () => {
    const s = await seed('a');
    const r = await recordWeighbridgeIn(s.shipmentId, { tonnage: 999 });
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toBe('invalid_tonnage');
  });

  it('auth: wrong join code / wrong carrier cannot confirm; correct driver can', async () => {
    const a = await seed('a');
    const b = await seed('b');
    await recordWeighbridgeIn(a.shipmentId, {}); // a is now in_transit

    const wrongDriver = await driverConfirmPod(b.joinCode!, a.shipmentId, {});
    expect(wrongDriver.ok).toBe(false);
    expect((wrongDriver as { error: string }).error).toBe('forbidden');

    const wrongCarrier = await carrierConfirmPod(b.carrierId, a.shipmentId, {});
    expect(wrongCarrier.ok).toBe(false);
    expect((wrongCarrier as { error: string }).error).toBe('forbidden');

    expect((await driverConfirmPod(a.joinCode!, a.shipmentId, {})).ok).toBe(true); // owner wins
    const truck = await prisma.truck.findUniqueOrThrow({ where: { id: a.truckId } });
    expect(truck.state).toBe('available');
  });

  it('dispatcher (carrier) can also confirm load + POD', async () => {
    const s = await seed('a');
    expect((await carrierConfirmLoaded(s.carrierId, s.shipmentId, { tonnage: 20 })).ok).toBe(true);
    expect((await carrierConfirmPod(s.carrierId, s.shipmentId, {})).ok).toBe(true);
    const truck = await prisma.truck.findUniqueOrThrow({ where: { id: s.truckId } });
    expect(truck.state).toBe('available');
  });

  it('driver reports an exception; it surfaces on the timeline; unknown type rejected; state unchanged', async () => {
    const s = await seed('a');
    await recordWeighbridgeIn(s.shipmentId, {});
    expect((await driverReportException(s.joinCode!, s.shipmentId, { type: 'breakdown', note: 'ban pecah km 40' })).ok).toBe(true);
    const exc = await prisma.shipmentException.findMany({ where: { shipmentId: s.shipmentId } });
    expect(exc).toHaveLength(1);
    expect(exc[0]!.type).toBe('breakdown');

    // Wave 4: the exception also lands as a "Kendala" milestone on the customer/dispatcher timeline.
    const tl = await getShipmentTimeline(s.shipmentId);
    expect(tl!.milestones.some((m) => m.type === 'exception' && m.label === 'Kendala')).toBe(true);
    expect(await prisma.milestone.count({ where: { shipmentId: s.shipmentId, type: 'exception' } })).toBe(1);

    const bad = await recordException(s.shipmentId, { type: 'nonsense' });
    expect(bad.ok).toBe(false);
    expect((bad as { error: string }).error).toBe('invalid_exception');
    // a rejected exception adds neither a record nor a timeline marker
    expect(await prisma.milestone.count({ where: { shipmentId: s.shipmentId, type: 'exception' } })).toBe(1);

    const shp = await prisma.shipment.findUniqueOrThrow({ where: { id: s.shipmentId } });
    expect(shp.state).toBe('in_transit'); // exceptions don't change state
  });
});
