/**
 * DB-gated integration test for M5 Slice B — tracking. Proves:
 *   - a GPS ping with coords is recorded; the timeline gives last-known + ETA
 *   - a coordinate-less ping is a dead-zone marker, but last-known remembers the
 *     previous fix (silence is expected, not lost)
 *   - ferry/barge handoff + offline-buffered pings are recorded
 *   - unknown milestone types are rejected; delivered shipments accept none
 *   - driver milestone logging is join-code-scoped
 *   - latestMilestoneByShipment is batched + newest-wins; carrier read is scoped
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import {
  recordMilestone, getShipmentTimeline, driverRecordMilestone,
  latestMilestoneByShipment, getCarrierShipmentTracking,
  recordBufferedPings, driverRecordBufferedPings,
} from './tracking-repo';
import type { ShipmentState } from '@lintas/types';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_trk';
const T1 = new Date('2026-06-01T08:00:00Z');
const T2 = new Date('2026-06-01T09:00:00Z');

async function wipe() {
  await prisma.milestone.deleteMany({ where: { shipmentId: { startsWith: `shp_${TAG}` } } });
  await prisma.shipmentException.deleteMany({ where: { shipmentId: { startsWith: `shp_${TAG}` } } });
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

async function seed(suffix: string, opts: { joinCode?: string | null; state?: ShipmentState } = {}) {
  const carrierId = `car_${TAG}_${suffix}`;
  const truckId = `trk_${TAG}_${suffix}`;
  const driverId = `drv_${TAG}_${suffix}`;
  const customerId = `cus_${TAG}_${suffix}`;
  const orderId = `ord_${TAG}_${suffix}`;
  const shipmentId = `shp_${TAG}_${suffix}`;
  const joinCode = opts.joinCode === undefined ? `JT-${TAG}-${suffix}` : opts.joinCode;
  const state = opts.state ?? 'in_transit';

  await prisma.carrier.create({ data: { id: carrierId, companyName: `PT ${suffix}`, status: 'verified' } });
  await prisma.truck.create({ data: { id: truckId, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'on_job', currentShipmentId: shipmentId } });
  await prisma.driver.create({ data: { id: driverId, carrierId, name: `Driver ${suffix}`, verificationStatus: 'verified', joinCode } });
  await prisma.customer.create({ data: { id: customerId, companyName: 'Pabrik X' } });
  await prisma.order.create({ data: { id: orderId, customerId, originKota: 'Balikpapan', originLat: -1.27, originLng: 116.8, destKota: 'Samarinda', destLat: -0.5, destLng: 117.15, weightTon: 30, truckClass: 'lowbed', state: 'in_transit' } });
  await prisma.shipment.create({ data: { id: shipmentId, orderId, carrierId, truckId, driverId, state } });
  return { carrierId, truckId, driverId, customerId, orderId, shipmentId, joinCode };
}

d('M5 Slice B — tracking (live DB)', () => {
  beforeEach(async () => { await wipe(); });
  afterAll(async () => { await wipe(); await prisma.$disconnect(); });

  it('GPS ping with coords → timeline + last-known + ETA (not a dead zone)', async () => {
    const s = await seed('a');
    expect((await recordMilestone(s.shipmentId, { type: 'gps_ping', lat: -1.0, lng: 116.9 })).ok).toBe(true);
    const tl = await getShipmentTimeline(s.shipmentId, { lat: -0.5, lng: 117.15 });
    expect(tl!.milestones).toHaveLength(1);
    expect(tl!.milestones[0]!.isDeadZone).toBe(false);
    expect(tl!.deadZone).toBe(false);
    expect(tl!.lastKnown).not.toBeNull();
    expect(tl!.etaHours).not.toBeNull();
  });

  it('coordinate-less ping → dead-zone, but last-known remembers the previous fix', async () => {
    const s = await seed('a');
    await recordMilestone(s.shipmentId, { type: 'gps_ping', lat: -1.0, lng: 116.9, recordedAt: T1 });
    await recordMilestone(s.shipmentId, { type: 'gps_ping', lat: null, lng: null, recordedAt: T2 }); // dead zone, newer
    const tl = await getShipmentTimeline(s.shipmentId, null);
    expect(tl!.deadZone).toBe(true); // latest is a dead zone
    expect(tl!.lastKnown).not.toBeNull(); // but we still know where it last was
    expect(tl!.lastKnown!.lat).toBeCloseTo(-1.0);
  });

  it('ferry/barge handoff + offline-buffered ping are recorded', async () => {
    const s = await seed('a');
    expect((await recordMilestone(s.shipmentId, { type: 'ferry_handoff', recordedAt: T1 })).ok).toBe(true);
    expect((await recordMilestone(s.shipmentId, { type: 'gps_ping', lat: -0.9, lng: 117.0, buffered: true, recordedAt: T2 })).ok).toBe(true);
    const tl = await getShipmentTimeline(s.shipmentId);
    expect(tl!.milestones.map((m) => m.type)).toContain('ferry_handoff');
    expect(tl!.milestones.some((m) => m.buffered)).toBe(true);
  });

  it('offline-buffered pings sync in bulk: buffered=true, original recordedAt, corrupt entries skipped (Wave 4)', async () => {
    const s = await seed('buf');
    const r = await recordBufferedPings(s.shipmentId, [
      { lat: -1.0, lng: 116.9, recordedAt: T1.toISOString() },
      { lat: null, lng: null, recordedAt: T2.toISOString() }, // captured in a dead zone
      { lat: 0, lng: 0, recordedAt: 'not-a-date' }, // corrupt timestamp → skipped, not fatal
    ]);
    expect(r.synced).toBe(2); // 2 landed (the corrupt one skipped)
    expect(r.accepted).toBe(3); // all 3 CONSUMED from the queue (so the client clears them)
    const ms = await prisma.milestone.findMany({ where: { shipmentId: s.shipmentId }, orderBy: { recordedAt: 'asc' } });
    expect(ms).toHaveLength(2);
    expect(ms.every((m) => m.buffered)).toBe(true); // all flagged offline-captured
    expect(ms[0]!.recordedAt.toISOString()).toBe(T1.toISOString()); // ORIGINAL capture time, not sync time
    expect(ms[1]!.isDeadZone).toBe(true); // the coordinate-less one is a dead-zone marker
    const tl = await getShipmentTimeline(s.shipmentId);
    expect(tl!.milestones.filter((m) => m.buffered)).toHaveLength(2);
  });

  it('a future-dated buffered ping is clamped to now so it cannot suppress the silence alarm (Wave 4 review)', async () => {
    const s = await seed('clamp');
    const future = new Date(Date.now() + 5 * 86_400_000).toISOString(); // bad device clock, 5 days ahead
    const r = await recordBufferedPings(s.shipmentId, [{ lat: -1, lng: 116.9, recordedAt: future }]);
    expect(r.synced).toBe(1);
    const ms = await prisma.milestone.findMany({ where: { shipmentId: s.shipmentId } });
    expect(ms).toHaveLength(1);
    expect(ms[0]!.recordedAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000); // clamped to ~server-now, not the future
  });

  it('driver buffered sync is join-code-scoped (Wave 4)', async () => {
    const a = await seed('a');
    const b = await seed('b');
    const wrong = await driverRecordBufferedPings(b.joinCode!, a.shipmentId, [{ lat: -1, lng: 116, recordedAt: T1.toISOString() }]);
    expect(wrong.ok).toBe(false);
    const right = await driverRecordBufferedPings(a.joinCode!, a.shipmentId, [{ lat: -1, lng: 116, recordedAt: T1.toISOString() }]);
    expect(right.ok && right.synced).toBe(1);
  });

  it('rejects an unknown milestone type', async () => {
    const s = await seed('a');
    const r = await recordMilestone(s.shipmentId, { type: 'teleport' });
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toBe('invalid_type');
  });

  it('a delivered shipment accepts no more milestones', async () => {
    const s = await seed('a', { state: 'delivered' });
    const r = await recordMilestone(s.shipmentId, { type: 'gps_ping', lat: -1, lng: 116 });
    expect(r.ok).toBe(false);
    expect((r as { error: string }).error).toBe('bad_state');
  });

  it('driver milestone logging is join-code-scoped', async () => {
    const a = await seed('a');
    const b = await seed('b');
    const wrong = await driverRecordMilestone(b.joinCode!, a.shipmentId, { type: 'town_anchor' });
    expect(wrong.ok).toBe(false);
    expect((wrong as { error: string }).error).toBe('forbidden');
    expect((await driverRecordMilestone(a.joinCode!, a.shipmentId, { type: 'town_anchor' })).ok).toBe(true);
  });

  it('latestMilestoneByShipment is newest-wins + batched; carrier tracking is scoped', async () => {
    const a = await seed('a');
    await recordMilestone(a.shipmentId, { type: 'town_anchor', recordedAt: T1 });
    await recordMilestone(a.shipmentId, { type: 'ferry_handoff', recordedAt: T2 });
    const map = await latestMilestoneByShipment([a.shipmentId]);
    expect(map.get(a.shipmentId)?.label).toBe('Naik feri / kapal'); // the newer one

    const b = await seed('b');
    expect(await getCarrierShipmentTracking(b.carrierId, a.shipmentId)).toBeNull(); // wrong carrier
    expect(await getCarrierShipmentTracking(a.carrierId, a.shipmentId)).not.toBeNull();
  });
});
