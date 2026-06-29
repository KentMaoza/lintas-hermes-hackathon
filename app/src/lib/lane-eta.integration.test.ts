/**
 * DB-gated integration test for M8 Slice B — lane-history ETA. Proves:
 *   - completedLaneTransits returns loaded→delivered transit days for finished loads
 *     on the exact lane, and excludes other lanes + still-running shipments
 *   - etaForLane uses history once a lane has ≥ MIN_LANE_SAMPLES completed loads,
 *     and falls back to the distance heuristic on a fresh lane
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import { completedLaneTransits, etaForLane } from './lane-repo';
import { MIN_LANE_SAMPLES } from './eta';
import { estimateEtaDays } from './sourcing';
import type { ShipmentState, OrderState } from '@lintas/types';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_lane';
const DAY_MS = 86_400_000;
const T0 = new Date('2026-06-01T00:00:00Z');

async function wipe() {
  const carrierIds = (await prisma.carrier.findMany({ where: { id: { startsWith: `car_${TAG}` } }, select: { id: true } })).map((c) => c.id);
  await prisma.shipment.deleteMany({ where: { id: { startsWith: `shp_${TAG}` } } });
  await prisma.order.deleteMany({ where: { id: { startsWith: `ord_${TAG}` } } });
  if (carrierIds.length) {
    await prisma.truck.deleteMany({ where: { carrierId: { in: carrierIds } } });
    await prisma.carrier.deleteMany({ where: { id: { in: carrierIds } } });
  }
  await prisma.customer.deleteMany({ where: { id: { startsWith: `cus_${TAG}` } } });
}

let n = 0;
/** Seed one finished load on a lane with a known transit time (in days). */
async function seedLoad(
  origin: string,
  dest: string,
  transitDays: number,
  opts: { shipmentState?: ShipmentState; orderState?: OrderState } = {},
) {
  const suffix = `${n++}`;
  const carrierId = `car_${TAG}_${suffix}`;
  const orderId = `ord_${TAG}_${suffix}`;
  const shipmentId = `shp_${TAG}_${suffix}`;
  await prisma.carrier.create({ data: { id: carrierId, companyName: `PT ${suffix}`, status: 'verified' } });
  await prisma.truck.create({ data: { id: `trk_${TAG}_${suffix}`, carrierId, type: 'lowbed', verificationStatus: 'verified', state: 'available' } });
  await prisma.customer.create({ data: { id: `cus_${TAG}_${suffix}`, companyName: 'Pabrik X' } });
  await prisma.order.create({ data: { id: orderId, customerId: `cus_${TAG}_${suffix}`, originKota: origin, destKota: dest, state: opts.orderState ?? 'settled' } });
  const loadedAt = new Date(T0.getTime());
  const podAt = new Date(T0.getTime() + transitDays * DAY_MS);
  await prisma.shipment.create({
    data: {
      id: shipmentId, orderId, carrierId, truckId: `trk_${TAG}_${suffix}`, driverId: `drv_${TAG}_${suffix}`,
      state: opts.shipmentState ?? 'delivered', weighbridgeInAt: loadedAt, podAt,
    },
  });
}

d('M8 Slice B — lane-history ETA (live DB)', () => {
  beforeEach(async () => { n = 0; await wipe(); });
  afterAll(async () => { await wipe(); await prisma.$disconnect(); });

  it('returns transit days for finished loads on the lane, excluding others', async () => {
    await seedLoad('Balikpapan', 'Samarinda', 2);
    await seedLoad('Balikpapan', 'Samarinda', 3);
    await seedLoad('Balikpapan', 'Samarinda', 2, { shipmentState: 'in_transit', orderState: 'in_transit' }); // not finished
    await seedLoad('Samarinda', 'Bontang', 5); // other lane

    const transits = await completedLaneTransits('Balikpapan', 'Samarinda');
    expect(transits.sort()).toEqual([2, 3]); // only the two finished same-lane loads
  });

  it('falls back to the heuristic on a fresh lane, uses history once there are enough loads', async () => {
    const km = 115;
    const fresh = await etaForLane('Balikpapan', 'Samarinda', km);
    expect(fresh).toMatchObject({ ...estimateEtaDays(km), basis: 'estimate' });

    for (let i = 0; i < MIN_LANE_SAMPLES; i++) await seedLoad('Balikpapan', 'Samarinda', 2);
    const withHistory = await etaForLane('Balikpapan', 'Samarinda', km);
    expect(withHistory.basis).toBe('history');
    expect(withHistory.min).toBeGreaterThanOrEqual(1);
    expect(withHistory.max).toBeGreaterThan(withHistory.min);
  });
});
