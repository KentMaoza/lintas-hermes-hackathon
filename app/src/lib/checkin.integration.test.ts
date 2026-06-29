/**
 * DB-gated integration test for M8 Slice A — the check-in agent's scan. Proves:
 *   - a healthy in-transit shipment (recent ping) is NOT flagged
 *   - a long-silent in-transit shipment is flagged `silent`
 *   - a dead-zone last ping suppresses the silent flag (expected silence)
 *   - an assigned-but-never-loaded shipment past the window is flagged `not_loaded`
 *   - a load past its ETA is flagged `overdue`
 *   - anomaliesForShipments returns only the flagged ids; delivered are excluded
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import { recordMilestone } from './tracking-repo';
import { scanActiveShipmentsForAnomalies, anomaliesForShipments, anomaliesForJobs } from './checkin-repo';
import { SILENT_HOURS, NOT_LOADED_HOURS } from './anomaly';
import type { ShipmentState, MilestoneType } from '@lintas/types';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_chk';
const NOW = new Date('2026-06-10T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

async function wipe() {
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

async function seed(
  suffix: string,
  opts: {
    state?: ShipmentState;
    createdAt?: Date;
    loadedAt?: Date | null;
    etaMaxDays?: number | null;
    shipDate?: Date | null;
    ping?: { type: MilestoneType; lat: number | null; lng: number | null; recordedAt: Date } | null;
  } = {},
) {
  const carrierId = `car_${TAG}_${suffix}`;
  const orderId = `ord_${TAG}_${suffix}`;
  const shipmentId = `shp_${TAG}_${suffix}`;
  const state = opts.state ?? 'in_transit';
  await prisma.carrier.create({ data: { id: carrierId, companyName: `PT ${suffix}`, status: 'verified' } });
  await prisma.truck.create({ data: { id: `trk_${TAG}_${suffix}`, carrierId, type: 'lowbed', verificationStatus: 'verified', state: 'on_job', currentShipmentId: shipmentId } });
  await prisma.driver.create({ data: { id: `drv_${TAG}_${suffix}`, carrierId, name: `Driver ${suffix}`, verificationStatus: 'verified', joinCode: `JC-${TAG}-${suffix}` } });
  await prisma.customer.create({ data: { id: `cus_${TAG}_${suffix}`, companyName: 'Pabrik X' } });
  await prisma.order.create({ data: { id: orderId, customerId: `cus_${TAG}_${suffix}`, originKota: 'Balikpapan', destKota: 'Samarinda', state: 'in_transit', etaMaxDays: opts.etaMaxDays ?? null, shipDate: opts.shipDate ?? null } });
  await prisma.shipment.create({
    data: { id: shipmentId, orderId, carrierId, truckId: `trk_${TAG}_${suffix}`, driverId: `drv_${TAG}_${suffix}`, state, createdAt: opts.createdAt ?? daysAgo(1), weighbridgeInAt: opts.loadedAt ?? null },
  });
  if (opts.ping) {
    await recordMilestone(shipmentId, { type: opts.ping.type, lat: opts.ping.lat, lng: opts.ping.lng, recordedAt: opts.ping.recordedAt });
  }
  return { carrierId, orderId, shipmentId };
}

d('M8 Slice A — check-in scan (live DB)', () => {
  beforeEach(async () => { await wipe(); });
  afterAll(async () => { await wipe(); await prisma.$disconnect(); });

  it('classifies each shipment and skips the healthy one', async () => {
    const healthy = await seed('ok', { loadedAt: hoursAgo(3), ping: { type: 'gps_ping', lat: -1, lng: 116.9, recordedAt: hoursAgo(1) } });
    const silent = await seed('sil', { loadedAt: daysAgo(1), ping: { type: 'gps_ping', lat: -1, lng: 116.9, recordedAt: hoursAgo(SILENT_HOURS + 4) } });
    const stalled = await seed('nl', { state: 'assigned', createdAt: hoursAgo(NOT_LOADED_HOURS + 3), loadedAt: null });
    const overdue = await seed('od', { loadedAt: daysAgo(6), etaMaxDays: 2, ping: { type: 'gps_ping', lat: -1, lng: 116.9, recordedAt: hoursAgo(1) } });

    const flagged = (await scanActiveShipmentsForAnomalies(NOW)).filter((f) => f.shipmentId.startsWith(`shp_${TAG}`));
    const byId = new Map(flagged.map((f) => [f.shipmentId, f.reason]));

    expect(byId.has(healthy.shipmentId)).toBe(false);
    expect(byId.get(silent.shipmentId)).toBe('silent');
    expect(byId.get(stalled.shipmentId)).toBe('not_loaded');
    expect(byId.get(overdue.shipmentId)).toBe('overdue');
  });

  it('a recent dead-zone ping counts as engagement; a stale one is silent (no infinite suppression)', async () => {
    // A coordinate-less (dead-zone) ping is still a locating ping → resets the silence clock.
    const fresh = await seed('dzfresh', { loadedAt: daysAgo(1), etaMaxDays: null, ping: { type: 'gps_ping', lat: null, lng: null, recordedAt: hoursAgo(2) } });
    expect((await anomaliesForShipments([fresh.shipmentId], NOW)).has(fresh.shipmentId)).toBe(false);
    // But once even that dead-zone ping goes stale, we've lost contact → silent.
    const stale = await seed('dzstale', { loadedAt: daysAgo(1), etaMaxDays: null, ping: { type: 'gps_ping', lat: null, lng: null, recordedAt: hoursAgo(SILENT_HOURS + 6) } });
    expect((await anomaliesForShipments([stale.shipmentId], NOW)).get(stale.shipmentId)?.reason).toBe('silent');
  });

  it('does not flag a future-dated booking not yet loaded (order.shipDate wired through)', async () => {
    const future = await seed('fut', { state: 'assigned', createdAt: hoursAgo(NOT_LOADED_HOURS + 5), loadedAt: null, shipDate: daysAgo(-5) });
    expect((await anomaliesForShipments([future.shipmentId], NOW)).has(future.shipmentId)).toBe(false);
  });

  it('anomaliesForJobs assesses from already-loaded rows and matches the id-based read (Wave 3 fold)', async () => {
    // The dashboard path: it already holds each job's state + timing, so anomaliesForJobs
    // re-fetches NO shipments/orders — only the locating ping — yet must judge identically.
    const loadedAt = daysAgo(1);
    const silent = await seed('jobsil', { loadedAt, ping: { type: 'gps_ping', lat: -1, lng: 116.9, recordedAt: hoursAgo(SILENT_HOURS + 3) } });
    const job = { shipmentId: silent.shipmentId, carrierId: silent.carrierId, state: 'in_transit', assignedAt: daysAgo(1), shipDate: null, loadedAt, etaMaxDays: null };
    const viaJobs = await anomaliesForJobs([job], NOW);
    const viaIds = await anomaliesForShipments([silent.shipmentId], NOW);
    expect(viaJobs.get(silent.shipmentId)?.reason).toBe('silent');
    expect(viaJobs.get(silent.shipmentId)?.reason).toBe(viaIds.get(silent.shipmentId)?.reason);
    expect(await anomaliesForJobs([], NOW)).toEqual(new Map()); // empty short-circuits
  });

  it('anomaliesForShipments returns only flagged ids and excludes delivered', async () => {
    const silent = await seed('sil2', { loadedAt: daysAgo(1), ping: { type: 'gps_ping', lat: -1, lng: 116.9, recordedAt: hoursAgo(SILENT_HOURS + 2) } });
    const delivered = await seed('done', { state: 'delivered', loadedAt: daysAgo(9) });
    const map = await anomaliesForShipments([silent.shipmentId, delivered.shipmentId], NOW);
    expect(map.get(silent.shipmentId)?.reason).toBe('silent');
    expect(map.has(delivered.shipmentId)).toBe(false); // not active → filtered out
  });
});
