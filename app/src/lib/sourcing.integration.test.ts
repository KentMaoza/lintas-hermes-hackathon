/**
 * DB-gated integration test for M2 sourcing. Proves the verified-before-visible
 * (#6) + bodong-gate (#7) + capacity/class filters at the real query layer.
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 *
 *   $env:RUN_DB_TESTS=1; $env:DATABASE_URL=...; pnpm --filter @lintas/app exec vitest run src/lib/sourcing.integration.test.ts
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import { findMatchingCarriers } from './sourcing-repo';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_m2';

async function cleanup() {
  await prisma.truck.deleteMany({ where: { carrierId: { startsWith: `car_${TAG}` } } });
  await prisma.carrier.deleteMany({ where: { id: { startsWith: `car_${TAG}` } } });
}

d('M2 sourcing: verified-before-visible (live DB)', () => {
  beforeAll(async () => {
    await cleanup();
    // verified carrier with a verified, in-service lowbed (should appear)
    await prisma.carrier.create({ data: { id: `car_${TAG}_ok`, companyName: 'Verified Co', status: 'verified' } });
    await prisma.truck.create({ data: { id: `trk_${TAG}_ok`, carrierId: `car_${TAG}_ok`, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'available' } });

    // verified carrier but truck NOT bodong-verified (should be hidden — #7)
    await prisma.carrier.create({ data: { id: `car_${TAG}_unvtruck`, companyName: 'Unverified Truck Co', status: 'verified' } });
    await prisma.truck.create({ data: { id: `trk_${TAG}_unv`, carrierId: `car_${TAG}_unvtruck`, type: 'lowbed', maxTon: 45, verificationStatus: 'pending', state: 'available' } });

    // submitted (NOT verified) carrier with a verified truck (should be hidden — #6)
    await prisma.carrier.create({ data: { id: `car_${TAG}_submitted`, companyName: 'Submitted Co', status: 'submitted' } });
    await prisma.truck.create({ data: { id: `trk_${TAG}_sub`, carrierId: `car_${TAG}_submitted`, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'available' } });

    // verified carrier but truck too small (capacity filter)
    await prisma.carrier.create({ data: { id: `car_${TAG}_small`, companyName: 'Small Truck Co', status: 'verified' } });
    await prisma.truck.create({ data: { id: `trk_${TAG}_small`, carrierId: `car_${TAG}_small`, type: 'lowbed', maxTon: 8, verificationStatus: 'verified', state: 'available' } });

    // M9: verified carrier with TWO verified, available lowbeds (multi-truck capacity)
    await prisma.carrier.create({ data: { id: `car_${TAG}_two`, companyName: 'Two Truck Co', status: 'verified' } });
    await prisma.truck.create({ data: { id: `trk_${TAG}_two_a`, carrierId: `car_${TAG}_two`, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'available' } });
    await prisma.truck.create({ data: { id: `trk_${TAG}_two_b`, carrierId: `car_${TAG}_two`, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'available' } });

    // verified carrier whose only truck has NO declared capacity (legacy/bad data):
    // must NOT be sourced even when the weight is unknown (capacity filter off).
    await prisma.carrier.create({ data: { id: `car_${TAG}_nocap`, companyName: 'No Capacity Co', status: 'verified' } });
    await prisma.truck.create({ data: { id: `trk_${TAG}_nocap`, carrierId: `car_${TAG}_nocap`, type: 'lowbed', maxTon: null, verificationStatus: 'verified', state: 'available' } });
  });
  afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

  it('only surfaces verified carriers with verified, sufficiently-large trucks', async () => {
    const matches = await findMatchingCarriers('lowbed', 30);
    const ids = matches.map((m) => m.carrier.id);
    expect(ids).toContain(`car_${TAG}_ok`);          // verified carrier + verified truck + capacity
    expect(ids).not.toContain(`car_${TAG}_unvtruck`); // #7 bodong: truck not verified
    expect(ids).not.toContain(`car_${TAG}_submitted`); // #6: carrier not verified
    expect(ids).not.toContain(`car_${TAG}_small`);    // capacity: 8t < 30t
  });

  it('returns no faked score for a brand-new verified carrier', async () => {
    const matches = await findMatchingCarriers('lowbed', 30);
    const ok = matches.find((m) => m.carrier.id === `car_${TAG}_ok`);
    expect(ok?.carrier.reputationScore).toBeNull(); // "Baru — belum ada riwayat"
  });

  it('multi-truck (M9): only carriers with ≥ N suitable available trucks qualify', async () => {
    const one = (await findMatchingCarriers('lowbed', 30, 1)).map((m) => m.carrier.id);
    expect(one).toContain(`car_${TAG}_ok`);  // 1 truck satisfies N=1
    expect(one).toContain(`car_${TAG}_two`); // 2 trucks satisfies N=1

    const two = (await findMatchingCarriers('lowbed', 30, 2)).map((m) => m.carrier.id);
    expect(two).not.toContain(`car_${TAG}_ok`); // 1 truck < 2 → excluded
    expect(two).toContain(`car_${TAG}_two`);    // 2 trucks ≥ 2 → qualifies

    const three = (await findMatchingCarriers('lowbed', 30, 3)).map((m) => m.carrier.id);
    expect(three).not.toContain(`car_${TAG}_two`); // 2 trucks < 3 → excluded
  });

  it('weight unknown (0): drops the capacity filter but still requires a declared maxTon', async () => {
    // weightTon 0 = volume-/length-bound cargo with no tonnage (allowed by D5): capacity
    // can't filter, but a truck with NO declared capacity is still excluded (not a silent
    // `gte: 0` match of everything).
    const ids = (await findMatchingCarriers('lowbed', 0)).map((m) => m.carrier.id);
    expect(ids).toContain(`car_${TAG}_ok`);        // 45t declared → matches
    expect(ids).toContain(`car_${TAG}_small`);     // 8t declared → matches too (no weight constraint now)
    expect(ids).not.toContain(`car_${TAG}_nocap`); // null capacity → still excluded
  });
});
