/**
 * DB-gated integration test for the carrier onboarding SUBMIT transition (the gabung "Ship untuk
 * verifikasi" action → submitForReview). This transition had ZERO integration coverage, and the
 * happy path was never exercised end-to-end — which is exactly what masked the missing-KIR-expiry
 * onboarding blocker. Proves at the real query layer:
 *   - a complete draft carrier (company + 1 valid truck + 1 valid driver) submits:
 *     draft→submitted, submittedAt set, a prior rejectionReason cleared
 *   - a truck missing KIR expiry (the exact bug) → submit refused, carrier stays draft
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 *   $env:RUN_DB_TESTS=1; pnpm --filter @lintas/app exec vitest run src/lib/onboarding-submit.integration.test.ts
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import { addTruck, addDriver, submitForReview, type TruckInput, type DriverInput } from './carrier-repo';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_sub';
const cid = (s: string) => `car_${TAG}_${s}`;

async function cleanup() {
  const carrierLike = { startsWith: `car_${TAG}` };
  await prisma.truck.deleteMany({ where: { carrierId: carrierLike } });
  await prisma.driver.deleteMany({ where: { carrierId: carrierLike } });
  await prisma.carrier.deleteMany({ where: { id: carrierLike } });
}

/**
 * A DRAFT carrier with complete, gate-valid company fields (NPWP 15, NIB 13)
 * AND termsAcceptedAt set (Wave 5 / D5 — the submit gate now requires it).
 */
async function draftCarrier(slug: string): Promise<void> {
  await prisma.carrier.create({
    data: {
      id: cid(slug), status: 'draft',
      companyName: 'CV Onboarding Kaltim', npwp: '123456789012345', nib: '1234567890123',
      payoutBankName: 'BCA', payoutBankAcctNo: '1234567890', payoutBankAcctName: 'CV Onboarding Kaltim',
      termsAcceptedAt: new Date('2026-01-01'), // required by readyToSubmit.termsAccepted (Wave 5)
    },
  });
}

// A complete truck (every gate field but kirValidUntil, supplied per-case) + a complete driver.
const VALID_TRUCK: Omit<TruckInput, 'kirValidUntil'> = {
  type: 'tronton', typeCustomName: null, maxTon: 30, bakP: null, bakL: null, bakT: null,
  kondisi: 'standar', catatan: null, plate: 'KT 8888 UT', stnkValidUntil: new Date('2027-12-31'), nomorRangka: 'RANGKA-S',
  enginePhotoRef: 'stub://engine/s', stnkPhotoRef: 'stub://stnk/s', kirNo: 'KIR-S',
  frontPhotoRef: 'stub://front/s', leftPhotoRef: 'stub://left/s', rightPhotoRef: 'stub://right/s', rearPhotoRef: 'stub://rear/s',
};
const VALID_DRIVER: DriverInput = {
  name: 'Andi Driver', phone: null, ktpNo: '6471000000001111', simType: 'B2 Umum',
  ktpPhotoRef: 'stub://ktp/s', simPhotoRef: 'stub://sim/s',
  penanggungJawabName: 'Pak PJ', defaultTruckId: null,
};

d('Onboarding submit transition (live DB)', () => {
  beforeAll(async () => { await cleanup(); });
  afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

  it('a complete draft carrier submits: draft→submitted, submittedAt set, rejectionReason cleared', async () => {
    await draftCarrier('ok');
    // a prior rejection — prove a resubmit clears it
    await prisma.carrier.update({ where: { id: cid('ok') }, data: { rejectionReason: 'sebelumnya ditolak' } });
    await addTruck(cid('ok'), { ...VALID_TRUCK, kirValidUntil: new Date('2027-12-31') });
    await addDriver(cid('ok'), { ...VALID_DRIVER });

    const r = await submitForReview(cid('ok'));
    expect(r.ok).toBe(true);
    const c = await prisma.carrier.findUniqueOrThrow({ where: { id: cid('ok') } });
    expect(c.status).toBe('submitted');
    expect(c.submittedAt).not.toBeNull();
    expect(c.rejectionReason).toBeNull();
  });

  it('a truck missing KIR expiry (the onboarding blocker) refuses submit; carrier stays draft', async () => {
    await draftCarrier('bad');
    await addTruck(cid('bad'), { ...VALID_TRUCK, plate: 'KT 9 BAD', kirValidUntil: null });
    await addDriver(cid('bad'), { ...VALID_DRIVER, ktpNo: '6471000000002222' });

    const r = await submitForReview(cid('bad'));
    expect(r.ok).toBe(false);
    expect(r.readiness.trucks.some((t) => t.missing.includes('Masa berlaku KIR (masih berlaku)'))).toBe(true);
    expect((await prisma.carrier.findUniqueOrThrow({ where: { id: cid('bad') } })).status).toBe('draft');
  });

  it('refuses submit when termsAcceptedAt is null (Wave 5 / D5)', async () => {
    // A carrier that skipped the ContractStep checkbox cannot submit for review.
    await prisma.carrier.create({
      data: {
        id: cid('noterms'), status: 'draft',
        companyName: 'CV Tanpa Syarat', npwp: '123456789012345', nib: '1234567890123',
        payoutBankName: 'BCA', payoutBankAcctNo: '9999999999', payoutBankAcctName: 'CV Tanpa Syarat',
        termsAcceptedAt: null, // deliberately unset
      },
    });
    await addTruck(cid('noterms'), { ...VALID_TRUCK, plate: 'KT 7 NTA', kirValidUntil: new Date('2027-12-31') });
    await addDriver(cid('noterms'), { ...VALID_DRIVER, ktpNo: '6471000000003333' });

    const r = await submitForReview(cid('noterms'));
    expect(r.ok).toBe(false);
    expect(r.readiness.termsAccepted).toBe(false);
    expect((await prisma.carrier.findUniqueOrThrow({ where: { id: cid('noterms') } })).status).toBe('draft');
  });
});
