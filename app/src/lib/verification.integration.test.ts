/**
 * DB-gated integration test for the M1 verification gate. Skipped in the normal
 * (no-DB) `pnpm test` run; enabled only when RUN_DB_TESTS=1 and DATABASE_URL are
 * set. Exercises the REAL gate logic + Prisma client against the live database.
 *
 *   $env:RUN_DB_TESTS=1; pnpm --filter @lintas/app exec vitest run src/lib/verification.integration.test.ts
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import { evaluateGate, nextStatus } from './onboarding';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;

const prisma = new PrismaClient();
const TAG = 'itest_m1';
const id = (s: string) => `${s}_${TAG}`;

async function cleanup() {
  await prisma.truck.deleteMany({ where: { carrierId: id('car') } });
  await prisma.driver.deleteMany({ where: { carrierId: id('car') } });
  await prisma.carrier.deleteMany({ where: { id: id('car') } });
  await prisma.account.deleteMany({ where: { phone: '+6289900000001' } });
}

d('M1 verification gate (live DB)', () => {
  beforeAll(async () => { await cleanup(); });
  afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

  it('runs the full draft → submit → bodong-check → verify → visible flow', async () => {
    // account + draft carrier (one carrier per account via accountId @unique)
    const account = await prisma.account.create({ data: { id: id('acc'), phone: '+6289900000001' } });
    await prisma.carrier.create({
      data: {
        id: id('car'), accountId: account.id, status: 'draft',
        companyName: 'CV Itest Trans', npwp: '123456789012345', nib: '1234567890123',
        payoutBankName: 'BCA', payoutBankAcctNo: '1234567890', payoutBankAcctName: 'CV Itest Trans',
      },
    });
    const truck = await prisma.truck.create({
      data: {
        id: id('trk'), carrierId: id('car'), type: 'lowbed', maxTon: 30, plate: 'KT 9 ITEST',
        stnkNo: 'STNK-IT', stnkValidUntil: new Date('2027-12-31'), nomorRangka: 'RANGKA-IT', enginePhotoRef: 'stub://engine/it',
        stnkPhotoRef: 'stub://stnk/it', frontPhotoRef: 'stub://f/it', leftPhotoRef: 'stub://l/it', rightPhotoRef: 'stub://r/it', rearPhotoRef: 'stub://b/it',
        kirNo: 'KIR-IT', kirValidUntil: new Date('2027-12-31'),
      },
    });
    await prisma.driver.create({
      data: {
        id: id('drv'), carrierId: id('car'), name: 'Itest Driver', ktpNo: '7371000000009999',
        simType: 'B2 Umum', ktpPhotoRef: 'stub://ktp/it', simPhotoRef: 'stub://sim/it', penanggungJawabName: 'Pak Itest', joinCode: `IT-${TAG.slice(0, 4)}`,
      },
    });

    // verified-before-visible (#6): a non-verified carrier is NOT in sourcing
    const visibleBefore = await prisma.carrier.findMany({ where: { status: 'verified', id: id('car') } });
    expect(visibleBefore).toHaveLength(0);

    // submit (draft → submitted)
    await prisma.carrier.update({ where: { id: id('car') }, data: { status: nextStatus('draft', 'submit')!, submittedAt: new Date() } });

    // gate FAILS while bodong unchecked (#7)
    let carrier = await prisma.carrier.findUniqueOrThrow({ where: { id: id('car') } });
    let trucks = await prisma.truck.findMany({ where: { carrierId: id('car') } });
    let drivers = await prisma.driver.findMany({ where: { carrierId: id('car') } });
    const gateBefore = evaluateGate(carrier, trucks, drivers);
    expect(gateBefore.pass).toBe(false);
    expect(gateBefore.reasons.some((r) => r.includes('bodong'))).toBe(true);

    // admin runs the bodong cross-check (rangka matches STNK)
    await prisma.truck.update({
      where: { id: truck.id },
      data: { bodongRangkaMatchesStnk: true, bodongCheckedBy: '+6289900000000', bodongCheckedAt: new Date(), verificationStatus: 'verified' },
    });

    // gate PASSES now
    trucks = await prisma.truck.findMany({ where: { carrierId: id('car') } });
    const gateAfter = evaluateGate(carrier, trucks, drivers);
    expect(gateAfter.pass).toBe(true);

    // confirm (submitted → verified)
    await prisma.carrier.update({ where: { id: id('car') }, data: { status: nextStatus('submitted', 'confirm')!, verifiedAt: new Date() } });

    // verified-before-visible: NOW it appears in sourcing
    carrier = await prisma.carrier.findUniqueOrThrow({ where: { id: id('car') } });
    expect(carrier.status).toBe('verified');
    expect(carrier.verifiedAt).not.toBeNull();
    const visibleAfter = await prisma.carrier.findMany({ where: { status: 'verified', id: id('car') } });
    expect(visibleAfter).toHaveLength(1);
  });
});
