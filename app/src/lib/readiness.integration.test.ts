/**
 * DB-gated integration test for Phase READINESS (BUILD-PLAN-CARRIER-SIDE §5): the carrier
 * "Siap jalan" availability writer that fixes the live P0. Proves, against the real query layer:
 *   - a verified carrier + verified truck stays `offline` (unsourceable) until the explicit tap;
 *     after markAvailable it IS sourced (the P0 fix), with exactly one audit row + ZERO reputation
 *   - the carrier may flip only available↔offline; pending/on_job reject as truck_busy (#5/3.3)
 *   - the down-window ("Sampai kapan?") maps to unavailableUntil; manual = null (never auto-returns)
 *   - the auto-return sweep flips ONLY offline + expired (never null-until / future / available /
 *     pending / on_job) — so it can't become a back-door P0 writer
 *   - extend, fleet "Libur hari ini", and the verified-carrier/verified-truck guards
 *   - the 3 soft-lock partial indexes survive the migration
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 *   $env:RUN_DB_TESTS=1; pnpm --filter @lintas/app exec vitest run src/lib/readiness.integration.test.ts
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import {
  setTruckAvailable, setTruckUnavailable, extendUnavailable, fleetLibur, sweepReadinessReturns,
} from './readiness-repo';
import { findMatchingCarriers, availableTruckIdsForCarrier } from './sourcing-repo';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_rdy';
const cid = `car_${TAG}`;

async function cleanup() {
  await prisma.truckReadinessEvent.deleteMany({ where: { carrierId: { startsWith: cid } } });
  await prisma.reputationEvent.deleteMany({ where: { carrierId: { startsWith: cid } } });
  await prisma.truck.deleteMany({ where: { carrierId: { startsWith: cid } } });
  await prisma.carrier.deleteMany({ where: { id: { startsWith: cid } } });
}

/** Seed a verified carrier + one verified, OFFLINE truck (the realistic post-verify state). */
async function seedOfflineTruck(suffix: string, carrierStatus = 'verified', truckVer = 'verified') {
  const carrierId = `${cid}_${suffix}`;
  await prisma.carrier.create({ data: { id: carrierId, companyName: `CV ${suffix}`, status: carrierStatus as 'verified' } });
  const truckId = `trk_${TAG}_${suffix}`;
  await prisma.truck.create({
    data: { id: truckId, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: truckVer as 'verified', state: 'offline' },
  });
  return { carrierId, truckId };
}

d('Phase READINESS: Siap jalan + mediated down-window (live DB)', () => {
  beforeEach(async () => { await cleanup(); });
  afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

  it('P0 FIX: a verified truck stays offline/unsourceable until "Siap jalan", then is sourced', async () => {
    const { carrierId, truckId } = await seedOfflineTruck('p0');
    // before the tap: offline → NOT sourceable
    expect((await prisma.truck.findUniqueOrThrow({ where: { id: truckId } })).state).toBe('offline');
    expect(await availableTruckIdsForCarrier(carrierId, 'lowbed', 20, 1)).toHaveLength(0);
    expect((await findMatchingCarriers('lowbed', 20)).map((m) => m.carrier.id)).not.toContain(carrierId);

    const r = await setTruckAvailable(carrierId, truckId, 'acc_x');
    expect(r.ok).toBe(true);
    const t = await prisma.truck.findUniqueOrThrow({ where: { id: truckId } });
    expect(t.state).toBe('available');
    expect(t.unavailableUntil).toBeNull();
    // now sourceable (the P0 fix)
    expect(await availableTruckIdsForCarrier(carrierId, 'lowbed', 20, 1)).toEqual([truckId]);
    expect((await findMatchingCarriers('lowbed', 20)).map((m) => m.carrier.id)).toContain(carrierId);

    // exactly one audit row; ZERO reputation events (reputation-neutral, 1.10)
    const events = await prisma.truckReadinessEvent.findMany({ where: { truckId } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ fromState: 'offline', toState: 'available', actorAccountId: 'acc_x' });
    expect(await prisma.reputationEvent.count({ where: { carrierId } })).toBe(0);
  });

  it('guards: unverified carrier / unverified truck / busy truck are rejected', async () => {
    const submitted = await seedOfflineTruck('sub', 'submitted', 'verified');
    expect(await setTruckAvailable(submitted.carrierId, submitted.truckId)).toEqual({ ok: false, error: 'carrier_not_verified' });

    const unv = await seedOfflineTruck('unv', 'verified', 'pending');
    expect(await setTruckAvailable(unv.carrierId, unv.truckId)).toEqual({ ok: false, error: 'truck_not_verified' });
    // #6 symmetry: resting also requires a verified truck (matches the UI hiding controls for unverified)
    expect(await setTruckUnavailable(unv.carrierId, unv.truckId, 'besok')).toEqual({ ok: false, error: 'truck_not_verified' });

    const busy = await seedOfflineTruck('busy', 'verified', 'verified');
    await prisma.truck.update({ where: { id: busy.truckId }, data: { state: 'on_job', currentShipmentId: 'shp_x' } });
    expect(await setTruckAvailable(busy.carrierId, busy.truckId)).toEqual({ ok: false, error: 'truck_busy' });

    // a non-existent / other-carrier truck
    expect(await setTruckAvailable(busy.carrierId, 'trk_nope')).toEqual({ ok: false, error: 'truck_not_found' });
  });

  it('down-window: Tandai istirahat sets unavailableUntil per choice; manual = null', async () => {
    const { carrierId, truckId } = await seedOfflineTruck('down');
    await setTruckAvailable(carrierId, truckId); // → available first
    const now = new Date('2026-06-08T03:00:00Z'); // 11:00 WITA

    const r = await setTruckUnavailable(carrierId, truckId, 'besok', 'servis', 'acc_x', now);
    expect(r.ok).toBe(true);
    let t = await prisma.truck.findUniqueOrThrow({ where: { id: truckId } });
    expect(t.state).toBe('offline');
    expect(t.unavailableReason).toBe('servis');
    expect(t.unavailableUntil?.toISOString()).toBe('2026-06-08T22:00:00.000Z'); // tomorrow 06:00 WITA

    // back available, then rest with 'manual' → null (never auto-returns)
    await setTruckAvailable(carrierId, truckId);
    await setTruckUnavailable(carrierId, truckId, 'manual', null, 'acc_x', now);
    t = await prisma.truck.findUniqueOrThrow({ where: { id: truckId } });
    expect(t.state).toBe('offline');
    expect(t.unavailableUntil).toBeNull();

    // resting an already-offline truck → not_available; resting a busy truck → truck_busy
    expect(await setTruckUnavailable(carrierId, truckId, 'besok', null, null, now)).toEqual({ ok: false, error: 'not_available' });
    await prisma.truck.update({ where: { id: truckId }, data: { state: 'on_job' } });
    expect(await setTruckUnavailable(carrierId, truckId, 'besok', null, null, now)).toEqual({ ok: false, error: 'truck_busy' });
  });

  it('extend updates the window only while offline', async () => {
    const { carrierId, truckId } = await seedOfflineTruck('ext');
    const now = new Date('2026-06-08T03:00:00Z');
    await setTruckAvailable(carrierId, truckId);
    await setTruckUnavailable(carrierId, truckId, 'today', null, null, now);
    const before = (await prisma.truck.findUniqueOrThrow({ where: { id: truckId } })).unavailableUntil?.toISOString();
    expect(before).toBe('2026-06-08T16:00:00.000Z'); // tomorrow 00:00 WITA

    const r = await extendUnavailable(carrierId, truckId, 'besok', 'acc_x', now);
    expect(r.ok).toBe(true);
    expect((await prisma.truck.findUniqueOrThrow({ where: { id: truckId } })).unavailableUntil?.toISOString()).toBe('2026-06-08T22:00:00.000Z');

    // extending an available truck → not_offline
    await setTruckAvailable(carrierId, truckId);
    expect(await extendUnavailable(carrierId, truckId, 'besok', null, now)).toEqual({ ok: false, error: 'not_offline' });
  });

  it('sweep returns ONLY offline + expired trucks (never null-until / future / available / busy)', async () => {
    const carrierId = `${cid}_sweep`;
    await prisma.carrier.create({ data: { id: carrierId, companyName: 'Sweep Co', status: 'verified' } });
    const mk = async (sfx: string, state: string, until: Date | null, ver = 'verified') => {
      const id = `trk_${TAG}_sweep_${sfx}`;
      await prisma.truck.create({ data: { id, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: ver as 'verified', state: state as 'offline', unavailableUntil: until } });
      return id;
    };
    const past = new Date('2026-06-01T00:00:00Z');
    const future = new Date('2999-01-01T00:00:00Z');
    const now = new Date('2026-06-08T00:00:00Z');
    const expired = await mk('expired', 'offline', past);  // → returned
    const manual = await mk('manual', 'offline', null);    // null → NEVER returned (P0 guard)
    const futureT = await mk('future', 'offline', future); // not yet due
    const avail = await mk('avail', 'available', null);    // already available
    const onjob = await mk('onjob', 'on_job', past);       // on a job — untouchable
    const unverif = await mk('unverif', 'offline', past, 'pending'); // expired but UNVERIFIED → not returned

    const { returned } = await sweepReadinessReturns(now);
    expect(returned).toBeGreaterThanOrEqual(1);
    const state = async (id: string) => (await prisma.truck.findUniqueOrThrow({ where: { id } })).state;
    expect(await state(expired)).toBe('available'); // flipped back
    expect((await prisma.truck.findUniqueOrThrow({ where: { id: expired } })).unavailableUntil).toBeNull(); // cleared
    expect(await state(manual)).toBe('offline');    // null-until: NEVER auto-returned
    expect(await state(futureT)).toBe('offline');   // future: not due
    expect(await state(avail)).toBe('available');   // untouched
    expect(await state(onjob)).toBe('on_job');      // untouched (#5)
    expect(await state(unverif)).toBe('offline');   // unverified: sweep never activates it
    // the expired truck got an audit row (actorAccountId null = cron)
    const ev = await prisma.truckReadinessEvent.findMany({ where: { truckId: expired } });
    expect(ev.some((e) => e.toState === 'available' && e.actorAccountId === null)).toBe(true);
    // reputation-neutral
    expect(await prisma.reputationEvent.count({ where: { carrierId } })).toBe(0);
  });

  it('Libur hari ini rests every available truck, skips pending/on_job', async () => {
    const carrierId = `${cid}_libur`;
    await prisma.carrier.create({ data: { id: carrierId, companyName: 'Libur Co', status: 'verified' } });
    const mk = async (sfx: string, state: string) => {
      const id = `trk_${TAG}_libur_${sfx}`;
      await prisma.truck.create({ data: { id, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: state as 'available' } });
      return id;
    };
    const a = await mk('a', 'available');
    const b = await mk('b', 'available');
    const onjob = await mk('c', 'on_job');
    const now = new Date('2026-06-08T03:00:00Z');

    const r = await fleetLibur(carrierId, 'supir', 'acc_x', now);
    expect(r).toMatchObject({ ok: true, rested: 2 });
    expect((await prisma.truck.findUniqueOrThrow({ where: { id: a } })).state).toBe('offline');
    expect((await prisma.truck.findUniqueOrThrow({ where: { id: b } })).state).toBe('offline');
    expect((await prisma.truck.findUniqueOrThrow({ where: { id: onjob } })).state).toBe('on_job'); // skipped
    expect(await prisma.truckReadinessEvent.count({ where: { carrierId } })).toBe(2);
  });

  it('the 3 soft-lock partial unique indexes survive the readiness migration', async () => {
    const rows = await prisma.$queryRawUnsafe<{ indexname: string }[]>(
      "SELECT indexname FROM pg_indexes WHERE indexname IN ('offer_active_truck_unique','shipment_active_driver_unique','offers_carrier_pending_idx')",
    );
    expect(rows.map((r) => r.indexname).sort()).toEqual(['offer_active_truck_unique', 'offers_carrier_pending_idx', 'shipment_active_driver_unique']);
  });
});
