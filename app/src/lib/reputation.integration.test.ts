/**
 * DB-gated integration test for M7 — the reputation engine (write/compute path). Proves:
 *   - a carrier is "Baru" (score null) until its first completed load
 *   - POD emits the delivery signals (on_time/late + milestones_complete/data_gap)
 *     and refreshes the cached Carrier.reputationScore from the append-only log
 *   - an on-time tracked load scores above a late / dark one
 *   - a re-confirmed (idempotent) POD does NOT double-emit
 *   - opening a dispute (hold) emits dispute_opened and drops the score; resolving it
 *     (resolve→disburse) emits dispute_resolved and recovers most of the hit
 *   - getCarrierReputation reports score + completed-load count + a breakdown
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import { recordPod } from './execution-repo';
import { getCarrierReputation, sweepDeliveredForReputation, sweepRecomputeCarrierScores } from './reputation-repo';
import { holdPayout, resolvePayout, ensureInvoiceForOrder } from './settlement-repo';
import { SCORE_BASELINE, DELTA_BY_TYPE } from './reputation';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_rep';
const DAY = 86_400_000;

async function wipe() {
  const carrierIds = (await prisma.carrier.findMany({ where: { id: { startsWith: `car_${TAG}` } }, select: { id: true } })).map((c) => c.id);
  if (carrierIds.length) await prisma.reputationEvent.deleteMany({ where: { carrierId: { in: carrierIds } } });
  await prisma.payout.deleteMany({ where: { carrierId: { in: carrierIds.length ? carrierIds : ['__none__'] } } });
  await prisma.invoice.deleteMany({ where: { orderId: { startsWith: `ord_${TAG}` } } });
  await prisma.milestone.deleteMany({ where: { shipmentId: { startsWith: `shp_${TAG}` } } });
  await prisma.shipment.deleteMany({ where: { id: { startsWith: `shp_${TAG}` } } });
  await prisma.order.deleteMany({ where: { id: { startsWith: `ord_${TAG}` } } });
  if (carrierIds.length) {
    await prisma.truck.deleteMany({ where: { carrierId: { in: carrierIds } } });
    await prisma.driver.deleteMany({ where: { carrierId: { in: carrierIds } } });
    await prisma.carrier.deleteMany({ where: { id: { in: carrierIds } } });
  }
  await prisma.customer.deleteMany({ where: { id: { startsWith: `cus_${TAG}` } } });
}

/** Seed an in_transit shipment ready for POD. `loadedDaysAgo` + `etaMaxDays` drive
 *  timeliness; `pings` drives milestones_complete vs data_gap. */
async function seedInTransit(
  suffix: string,
  opts: { etaMaxDays?: number | null; loadedDaysAgo?: number; pings?: number } = {},
) {
  const { etaMaxDays = 5, loadedDaysAgo = 1, pings = 1 } = opts;
  const carrierId = `car_${TAG}_${suffix}`, customerId = `cus_${TAG}_${suffix}`, orderId = `ord_${TAG}_${suffix}`;
  const shipmentId = `shp_${TAG}_${suffix}`, truckId = `trk_${TAG}_${suffix}`, driverId = `drv_${TAG}_${suffix}`;
  await prisma.carrier.create({ data: { id: carrierId, companyName: `PT ${suffix}`, status: 'verified' } });
  await prisma.truck.create({ data: { id: truckId, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'on_job', currentShipmentId: shipmentId } });
  await prisma.driver.create({ data: { id: driverId, carrierId, name: `Driver ${suffix}`, verificationStatus: 'verified', joinCode: `JR-${TAG}-${suffix}` } });
  await prisma.customer.create({ data: { id: customerId, companyName: 'Pabrik X' } });
  await prisma.order.create({ data: { id: orderId, customerId, originKota: 'Balikpapan', destKota: 'Samarinda', weightTon: 30, truckClass: 'lowbed', state: 'in_transit', etaMaxDays, allInPrice: 13_000_000n } });
  await prisma.shipment.create({ data: { id: shipmentId, orderId, carrierId, truckId, driverId, state: 'in_transit', weighbridgeInAt: new Date(Date.now() - loadedDaysAgo * DAY) } });
  for (let i = 0; i < pings; i++) {
    await prisma.milestone.create({ data: { id: `mst_${TAG}_${suffix}_${i}`, shipmentId, type: 'gps_ping', lat: -1.2 + i * 0.1, lng: 116.8 } });
  }
  return { carrierId, orderId, shipmentId, truckId };
}

/** Seed a settled order + customer_paid invoice + pending payout (for the dispute path). */
async function seedPayout(suffix: string) {
  const carrierId = `car_${TAG}_${suffix}`, customerId = `cus_${TAG}_${suffix}`, orderId = `ord_${TAG}_${suffix}`;
  const shipmentId = `shp_${TAG}_${suffix}`, truckId = `trk_${TAG}_${suffix}`, driverId = `drv_${TAG}_${suffix}`;
  await prisma.carrier.create({ data: { id: carrierId, companyName: `PT ${suffix}`, status: 'verified', payoutBankName: 'BCA', payoutBankAcctNo: '123456', payoutBankAcctName: `PT ${suffix}` } });
  await prisma.truck.create({ data: { id: truckId, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'available' } });
  await prisma.driver.create({ data: { id: driverId, carrierId, name: `Driver ${suffix}`, verificationStatus: 'verified', joinCode: `JR2-${TAG}-${suffix}` } });
  await prisma.customer.create({ data: { id: customerId, companyName: 'Pabrik X' } });
  await prisma.order.create({ data: { id: orderId, customerId, originKota: 'Balikpapan', destKota: 'Samarinda', weightTon: 30, truckClass: 'lowbed', state: 'settled', allInPrice: 13_000_000n } });
  await prisma.shipment.create({ data: { id: shipmentId, orderId, carrierId, truckId, driverId, state: 'delivered' } });
  const inv = await ensureInvoiceForOrder(orderId);
  const invoiceId = (inv as { invoiceId: string }).invoiceId;
  await prisma.invoice.update({ where: { id: invoiceId }, data: { state: 'customer_paid', paidAt: new Date() } });
  const payoutId = `pay_${TAG}_${suffix}`;
  await prisma.payout.create({ data: { id: payoutId, invoiceId, carrierId, amount: 11_960_000n, state: 'pending' } });
  return { carrierId, orderId, payoutId };
}

/** Seed a fully-delivered order + delivered shipment (timestamps + pings) but NO
 *  reputation events — simulates a delivery whose inline POD emit was lost, so the
 *  reconcile sweep has something to catch. */
async function seedDeliveredNoRep(
  suffix: string,
  opts: { etaMaxDays?: number | null; loadedDaysAgo?: number; pings?: number } = {},
) {
  const { etaMaxDays = 5, loadedDaysAgo = 1, pings = 1 } = opts;
  const carrierId = `car_${TAG}_${suffix}`, customerId = `cus_${TAG}_${suffix}`, orderId = `ord_${TAG}_${suffix}`;
  const shipmentId = `shp_${TAG}_${suffix}`, truckId = `trk_${TAG}_${suffix}`, driverId = `drv_${TAG}_${suffix}`;
  await prisma.carrier.create({ data: { id: carrierId, companyName: `PT ${suffix}`, status: 'verified' } });
  await prisma.truck.create({ data: { id: truckId, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'available' } });
  await prisma.driver.create({ data: { id: driverId, carrierId, name: `Driver ${suffix}`, verificationStatus: 'verified', joinCode: `JR3-${TAG}-${suffix}` } });
  await prisma.customer.create({ data: { id: customerId, companyName: 'Pabrik X' } });
  await prisma.order.create({ data: { id: orderId, customerId, originKota: 'Balikpapan', destKota: 'Samarinda', weightTon: 30, truckClass: 'lowbed', state: 'delivered', etaMaxDays, allInPrice: 13_000_000n } });
  await prisma.shipment.create({ data: { id: shipmentId, orderId, carrierId, truckId, driverId, state: 'delivered', weighbridgeInAt: new Date(Date.now() - loadedDaysAgo * DAY), podAt: new Date() } });
  for (let i = 0; i < pings; i++) {
    await prisma.milestone.create({ data: { id: `mst_${TAG}_${suffix}_${i}`, shipmentId, type: 'gps_ping', lat: -1.2 + i * 0.1, lng: 116.8 } });
  }
  return { carrierId, orderId, shipmentId };
}

const eventsFor = (carrierId: string) => prisma.reputationEvent.findMany({ where: { carrierId }, orderBy: { createdAt: 'asc' } });

d('M7 — reputation engine (live DB)', () => {
  beforeEach(async () => { await wipe(); });
  afterAll(async () => { await wipe(); await prisma.$disconnect(); });

  it('a carrier is "Baru" (score null) until its first completed load', async () => {
    const s = await seedInTransit('a');
    expect((await prisma.carrier.findUniqueOrThrow({ where: { id: s.carrierId } })).reputationScore).toBeNull();
    expect((await getCarrierReputation(s.carrierId)).score).toBeNull();
  });

  it('POD of an on-time, tracked load → on_time + milestones_complete; score = baseline + both', async () => {
    const s = await seedInTransit('a', { etaMaxDays: 5, loadedDaysAgo: 1, pings: 2 });
    expect((await recordPod(s.shipmentId, {})).ok).toBe(true);
    const events = await eventsFor(s.carrierId);
    expect(events.map((e) => e.type).sort()).toEqual(['milestones_complete', 'on_time']);
    expect(events.every((e) => e.orderId === s.orderId)).toBe(true);
    const carrier = await prisma.carrier.findUniqueOrThrow({ where: { id: s.carrierId } });
    expect(carrier.reputationScore).toBe(SCORE_BASELINE + DELTA_BY_TYPE.on_time + DELTA_BY_TYPE.milestones_complete); // 83
  });

  it('a late load scores below an on-time one; a dark load emits data_gap', async () => {
    const late = await seedInTransit('a', { etaMaxDays: 3, loadedDaysAgo: 10, pings: 1 });
    const dark = await seedInTransit('b', { etaMaxDays: null, loadedDaysAgo: 1, pings: 0 });
    await recordPod(late.shipmentId, {});
    await recordPod(dark.shipmentId, {});
    const lateTypes = (await eventsFor(late.carrierId)).map((e) => e.type).sort();
    const darkTypes = (await eventsFor(dark.carrierId)).map((e) => e.type);
    expect(lateTypes).toEqual(['late', 'milestones_complete']); // 80 − 6 + 1 = 75
    expect(darkTypes).toEqual(['data_gap']); // no ETA → no timeliness event; zero pings → gap. 80 − 3 = 77
    const lateScore = (await prisma.carrier.findUniqueOrThrow({ where: { id: late.carrierId } })).reputationScore!;
    const onTimeScore = SCORE_BASELINE + DELTA_BY_TYPE.on_time + DELTA_BY_TYPE.milestones_complete;
    expect(lateScore).toBeLessThan(onTimeScore);
  });

  it('a re-confirmed POD does not double-emit (idempotent delivery)', async () => {
    const s = await seedInTransit('a', { pings: 1 });
    await recordPod(s.shipmentId, {});
    const firstCount = (await eventsFor(s.carrierId)).length;
    const firstScore = (await prisma.carrier.findUniqueOrThrow({ where: { id: s.carrierId } })).reputationScore;
    expect((await recordPod(s.shipmentId, {})).ok).toBe(true); // idempotent re-confirm
    expect((await eventsFor(s.carrierId)).length).toBe(firstCount);
    expect((await prisma.carrier.findUniqueOrThrow({ where: { id: s.carrierId } })).reputationScore).toBe(firstScore);
  });

  it('reputationSweep is the durable catch-up: emits for a delivered order whose inline emit was lost', async () => {
    const s = await seedDeliveredNoRep('a', { etaMaxDays: 5, loadedDaysAgo: 1, pings: 2 });
    expect((await eventsFor(s.carrierId)).length).toBe(0); // inline POD emit "lost"
    const { emitted } = await sweepDeliveredForReputation();
    expect(emitted).toBeGreaterThanOrEqual(1);
    expect((await eventsFor(s.carrierId)).map((e) => e.type).sort()).toEqual(['milestones_complete', 'on_time']);
    expect((await prisma.carrier.findUniqueOrThrow({ where: { id: s.carrierId } })).reputationScore)
      .toBe(SCORE_BASELINE + DELTA_BY_TYPE.on_time + DELTA_BY_TYPE.milestones_complete);
    // idempotent: a 2nd sweep does not re-emit (the order now has its tracking signal)
    await sweepDeliveredForReputation();
    expect((await eventsFor(s.carrierId)).length).toBe(2);
  });

  it('POD issues the invoice at delivery (single trigger off the delivery event)', async () => {
    const s = await seedInTransit('a', { etaMaxDays: 5, loadedDaysAgo: 1, pings: 1 });
    expect(await prisma.invoice.findFirst({ where: { orderId: s.orderId } })).toBeNull();
    expect((await recordPod(s.shipmentId, {})).ok).toBe(true);
    const inv = await prisma.invoice.findFirst({ where: { orderId: s.orderId } });
    expect(inv).not.toBeNull();
    expect(inv!.state).toBe('issued'); // lazy-read + invoiceSweep are now just backstops
  });

  it('reputationRecompute heals a drifted cached score from the append-only log', async () => {
    const s = await seedInTransit('a', { etaMaxDays: 5, loadedDaysAgo: 1, pings: 2 });
    await recordPod(s.shipmentId, {});
    const correct = (await prisma.carrier.findUniqueOrThrow({ where: { id: s.carrierId } })).reputationScore;
    // Corrupt the cache (simulate concurrent-emit drift / a pre-retune stale value).
    await prisma.carrier.update({ where: { id: s.carrierId }, data: { reputationScore: 1 } });
    const { recomputed } = await sweepRecomputeCarrierScores();
    expect(recomputed).toBeGreaterThanOrEqual(1);
    expect((await prisma.carrier.findUniqueOrThrow({ where: { id: s.carrierId } })).reputationScore).toBe(correct);
  });

  it('opening a dispute drops the score; resolving it recovers most of the hit', async () => {
    const s = await seedPayout('a');
    expect((await holdPayout(s.payoutId)).ok).toBe(true);
    let events = await eventsFor(s.carrierId);
    expect(events.map((e) => e.type)).toEqual(['dispute_opened']);
    expect(events[0]!.orderId).toBe(s.orderId);
    const opened = (await prisma.carrier.findUniqueOrThrow({ where: { id: s.carrierId } })).reputationScore!;
    expect(opened).toBe(SCORE_BASELINE + DELTA_BY_TYPE.dispute_opened); // 70

    expect((await resolvePayout(s.payoutId)).ok).toBe(true);
    expect((await prisma.payout.findUniqueOrThrow({ where: { id: s.payoutId } })).state).toBe('paid');
    events = await eventsFor(s.carrierId);
    expect(events.map((e) => e.type)).toEqual(['dispute_opened', 'dispute_resolved']);
    const resolved = (await prisma.carrier.findUniqueOrThrow({ where: { id: s.carrierId } })).reputationScore!;
    expect(resolved).toBe(SCORE_BASELINE + DELTA_BY_TYPE.dispute_opened + DELTA_BY_TYPE.dispute_resolved); // 76
    expect(resolved).toBeGreaterThan(opened); // recovered
  });

  it('getCarrierReputation reports score, completed-load count, and a breakdown', async () => {
    const s = await seedInTransit('a', { etaMaxDays: 5, loadedDaysAgo: 1, pings: 1 });
    await recordPod(s.shipmentId, {});
    const view = await getCarrierReputation(s.carrierId);
    expect(view.score).toBe(SCORE_BASELINE + DELTA_BY_TYPE.on_time + DELTA_BY_TYPE.milestones_complete);
    expect(view.completedLoads).toBe(1); // one order produced a delivery signal
    const types = view.counts.map((c) => c.type).sort();
    expect(types).toEqual(['milestones_complete', 'on_time']);
    expect(view.counts.every((c) => c.count === 1 && c.label.length > 0)).toBe(true);
  });
});
