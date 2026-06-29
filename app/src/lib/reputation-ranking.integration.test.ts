/**
 * DB-gated integration test for M7 — discoverability: the COMPUTED, cached score
 * (written by the real emit path) drives sourcing rank. Proves the read side of the
 * flywheel: a high-reliability carrier outranks a low one, and both outrank a "Baru"
 * carrier — with no faked scores (DECISIONS 2.8).
 *
 * Asserts RELATIVE order of this test's carriers only (the live DB may hold other
 * verified carriers from parallel test files), which holds regardless of them.
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import { findMatchingCarriers } from './sourcing-repo';
import { emitReputationEvent } from './reputation-repo';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_reprank';

async function cleanup() {
  const ids = (await prisma.carrier.findMany({ where: { id: { startsWith: `car_${TAG}` } }, select: { id: true } })).map((c) => c.id);
  if (ids.length) await prisma.reputationEvent.deleteMany({ where: { carrierId: { in: ids } } });
  await prisma.truck.deleteMany({ where: { carrierId: { startsWith: `car_${TAG}` } } });
  await prisma.carrier.deleteMany({ where: { id: { startsWith: `car_${TAG}` } } });
}

async function seedCarrier(suffix: string) {
  const id = `car_${TAG}_${suffix}`;
  await prisma.carrier.create({ data: { id, companyName: `PT ${suffix}`, status: 'verified' } });
  await prisma.truck.create({ data: { id: `trk_${TAG}_${suffix}`, carrierId: id, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'available' } });
  return id;
}

d('M7 ranking: computed score drives discoverability (live DB)', () => {
  let high: string, low: string, neu: string;
  beforeAll(async () => {
    await cleanup();
    high = await seedCarrier('high');
    low = await seedCarrier('low');
    neu = await seedCarrier('new');
    // High: three on-time loads → well above baseline.
    for (let i = 0; i < 3; i++) await emitReputationEvent(high, 'on_time', null);
    // Low: a dispute + a late load → well below baseline.
    await emitReputationEvent(low, 'dispute_opened', null);
    await emitReputationEvent(low, 'late', null);
    // New: no events → score stays null ("Baru").
  });
  afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

  it('caches a real score (not a faked one) per the event log', async () => {
    const [h, l, n] = await Promise.all([
      prisma.carrier.findUniqueOrThrow({ where: { id: high } }),
      prisma.carrier.findUniqueOrThrow({ where: { id: low } }),
      prisma.carrier.findUniqueOrThrow({ where: { id: neu } }),
    ]);
    expect(h.reputationScore).toBe(86); // 80 + 3×2
    expect(l.reputationScore).toBe(64); // 80 − 10 − 6
    expect(n.reputationScore).toBeNull(); // "Baru — belum ada riwayat"
  });

  it('ranks high-reliability before low, and both before "Baru"', async () => {
    const matches = await findMatchingCarriers('lowbed', 30);
    const idx = (id: string) => matches.findIndex((m) => m.carrier.id === id);
    const iHigh = idx(high), iLow = idx(low), iNew = idx(neu);
    expect(iHigh).toBeGreaterThanOrEqual(0);
    expect(iLow).toBeGreaterThanOrEqual(0);
    expect(iNew).toBeGreaterThanOrEqual(0);
    expect(iHigh).toBeLessThan(iLow); // higher score first
    expect(iLow).toBeLessThan(iNew); // scored before "Baru"
  });
});
