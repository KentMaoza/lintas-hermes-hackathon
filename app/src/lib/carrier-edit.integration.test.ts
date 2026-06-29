/**
 * DB-gated integration test for Phase 0 (BUILD-PLAN-CARRIER-SIDE §4): field-scoped
 * editability + soft-delete. Proves, against the real query layer:
 *   - the editability policy (legal/money lock post-draft; contact + fleet open to verified)
 *   - soft-deleted trucks/drivers vanish from sourcing (×2), the fleet view, the gate read,
 *     and the assign dropdown
 *   - the in-use guard rejects removing a committed truck/driver (#1/#5)
 *   - soft-deleting a bad truck UNBLOCKS the verification gate
 *   - a verified carrier's added/edited item lands `pending` (unsourced until re-approval)
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 *   $env:RUN_DB_TESTS=1; pnpm --filter @lintas/app exec vitest run src/lib/carrier-edit.integration.test.ts
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import {
  updateCompany, addTruck, updateTruck, removeTruck,
  addDriver, updateDriver, removeDriver, getMyCarrier,
} from './carrier-repo';
import { findMatchingCarriers, availableTruckIdsForCarrier } from './sourcing-repo';
import { listAssignableDrivers } from './offer-repo';
import { evaluateGate, truckMissing } from './onboarding';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_p0';
const cid = (s: string) => `car_${TAG}_${s}`;

async function cleanup() {
  const carrierLike = { startsWith: `car_${TAG}` };
  await prisma.offerTruck.deleteMany({ where: { offerId: { startsWith: `ofr_${TAG}` } } });
  await prisma.offer.deleteMany({ where: { carrierId: carrierLike } });
  await prisma.shipment.deleteMany({ where: { carrierId: carrierLike } });
  await prisma.truck.deleteMany({ where: { carrierId: carrierLike } });
  await prisma.driver.deleteMany({ where: { carrierId: carrierLike } });
  await prisma.carrier.deleteMany({ where: { id: carrierLike } });
  await prisma.account.deleteMany({ where: { phone: { startsWith: `+62899P0` } } });
}

/** A verified carrier linked to an account, returning the account id (for getMyCarrier). */
async function verifiedCarrier(slug: string, accountPhone: string): Promise<string> {
  const accId = `acc_${TAG}_${slug}`;
  await prisma.account.create({ data: { id: accId, phone: accountPhone } });
  await prisma.carrier.create({
    data: {
      id: cid(slug), accountId: accId, status: 'verified',
      companyName: 'CV Verified Kaltim', npwp: '123456789012345', nib: '1234567890123',
      payoutBankName: 'BCA', payoutBankAcctNo: '1234567890', payoutBankAcctName: 'CV Verified Kaltim',
      picName: 'Pak Lama', picPhone: '+628110000000',
    },
  });
  return accId;
}

d('Phase 0: field-scoped editability + soft-delete (live DB)', () => {
  beforeAll(async () => { await cleanup(); });
  afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

  it('updateCompany: contact editable on a verified carrier; legal + money locked', async () => {
    await verifiedCarrier('co', '+62899P0001');
    // contact lane is open in every status (D7)
    await expect(updateCompany(cid('co'), { picName: 'Pak Baru', picPhone: '+628110000999' })).resolves.toBeUndefined();
    const after = await prisma.carrier.findUniqueOrThrow({ where: { id: cid('co') } });
    expect(after.picName).toBe('Pak Baru');
    // money routing → bank_locked (1.12)
    await expect(updateCompany(cid('co'), { payoutBankAcctNo: '9999' })).rejects.toThrow('bank_locked');
    // legal identity → field_locked
    await expect(updateCompany(cid('co'), { companyName: 'CV Lain' })).rejects.toThrow('field_locked');
    // a mixed contact+bank payload is rejected whole (bank field must not slip through)
    await expect(updateCompany(cid('co'), { picName: 'X', payoutBankName: 'BRI' })).rejects.toThrow('bank_locked');
    // the rejected writes did NOT persist
    const unchanged = await prisma.carrier.findUniqueOrThrow({ where: { id: cid('co') } });
    expect(unchanged.payoutBankAcctNo).toBe('1234567890');
    expect(unchanged.companyName).toBe('CV Verified Kaltim');
  });

  it('updateCompany: a DRAFT carrier can still set legal + money (onboarding open)', async () => {
    await prisma.carrier.create({ data: { id: cid('draft'), companyName: 'Draft Co', status: 'draft' } });
    await expect(updateCompany(cid('draft'), { companyName: 'Draft Renamed', payoutBankAcctNo: '5555' })).resolves.toBeUndefined();
    const c = await prisma.carrier.findUniqueOrThrow({ where: { id: cid('draft') } });
    expect(c.companyName).toBe('Draft Renamed');
    expect(c.payoutBankAcctNo).toBe('5555');
  });

  it('verified carrier adds a truck → lands pending, NOT sourced until admin approves', async () => {
    const accId = await verifiedCarrier('add', '+62899P0002');
    const truckId = await addTruck(cid('add'), {
      type: 'lowbed', typeCustomName: null, maxTon: 30, bakP: null, bakL: null, bakT: null,
      kondisi: 'standar', catatan: null, plate: 'KT 1 ADD', stnkValidUntil: new Date('2027-12-31'), nomorRangka: 'R1',
      enginePhotoRef: 'stub://e/1', kirNo: 'K1', kirValidUntil: new Date('2027-12-31'),
    });
    const t = await prisma.truck.findUniqueOrThrow({ where: { id: truckId } });
    expect(t.verificationStatus).toBe('pending'); // auto-unsourced
    expect(await availableTruckIdsForCarrier(cid('add'), 'lowbed', 20, 1)).toHaveLength(0);
    expect((await findMatchingCarriers('lowbed', 20)).map((m) => m.carrier.id)).not.toContain(cid('add'));

    // admin approves (verified + made available) → now sourceable
    await prisma.truck.update({ where: { id: truckId }, data: { verificationStatus: 'verified', state: 'available' } });
    expect(await availableTruckIdsForCarrier(cid('add'), 'lowbed', 20, 1)).toEqual([truckId]);
    expect((await findMatchingCarriers('lowbed', 20)).map((m) => m.carrier.id)).toContain(cid('add'));

    // getMyCarrier (withFleet) shows it
    const cwf = await getMyCarrier(accId);
    expect(cwf?.trucks.map((x) => x.id)).toContain(truckId);
  });

  it('editing a VERIFIED truck reverts it to pending (hide-on-edit) → drops from sourcing', async () => {
    await verifiedCarrier('edit', '+62899P0003');
    const truckId = await addTruck(cid('edit'), {
      type: 'lowbed', typeCustomName: null, maxTon: 30, bakP: null, bakL: null, bakT: null,
      kondisi: null, catatan: null, plate: 'KT 2 EDIT', stnkValidUntil: new Date('2027-12-31'), nomorRangka: 'R2',
      enginePhotoRef: 'stub://e/2', kirNo: 'K2', kirValidUntil: new Date('2027-12-31'),
    });
    await prisma.truck.update({ where: { id: truckId }, data: { verificationStatus: 'verified', state: 'available' } });
    expect((await findMatchingCarriers('lowbed', 20)).map((m) => m.carrier.id)).toContain(cid('edit'));

    await updateTruck(cid('edit'), truckId, { catatan: 'ada terpal' });
    const t = await prisma.truck.findUniqueOrThrow({ where: { id: truckId } });
    expect(t.verificationStatus).toBe('pending');
    expect(t.catatan).toBe('ada terpal');
    expect((await findMatchingCarriers('lowbed', 20)).map((m) => m.carrier.id)).not.toContain(cid('edit'));
  });

  it('Phase F: a verification-bearing truck edit clears the bodong check (#7 re-run); a note-only edit keeps it', async () => {
    await verifiedCarrier('bodong', '+62899P0008');
    const mkVerifiedBodong = async (plate: string) => {
      const id = await addTruck(cid('bodong'), {
        type: 'lowbed', typeCustomName: null, maxTon: 30, bakP: null, bakL: null, bakT: null,
        kondisi: null, catatan: null, plate, stnkValidUntil: new Date('2027-12-31'), nomorRangka: 'R',
        enginePhotoRef: 'stub://e', kirNo: 'K', kirValidUntil: new Date('2027-12-31'),
      });
      await prisma.truck.update({ where: { id }, data: { verificationStatus: 'verified', bodongRangkaMatchesStnk: true, bodongCheckedBy: '+62', bodongCheckedAt: new Date() } });
      return id;
    };

    // (a) editing a doc field (nomor rangka) clears the bodong cross-check → must be re-checked
    const docTruck = await mkVerifiedBodong('KT DOC');
    await updateTruck(cid('bodong'), docTruck, { nomorRangka: 'R-NEW' });
    const a = await prisma.truck.findUniqueOrThrow({ where: { id: docTruck } });
    expect(a.verificationStatus).toBe('pending');
    expect(a.bodongRangkaMatchesStnk).toBeNull(); // cleared (#7 re-run)
    expect(a.bodongCheckedBy).toBeNull();

    // (b) a note-only edit reverts to pending but KEEPS the bodong result (no doc changed)
    const noteTruck = await mkVerifiedBodong('KT NOTE');
    await updateTruck(cid('bodong'), noteTruck, { catatan: 'ada terpal' });
    const b = await prisma.truck.findUniqueOrThrow({ where: { id: noteTruck } });
    expect(b.verificationStatus).toBe('pending');
    expect(b.bodongRangkaMatchesStnk).toBe(true); // kept
  });

  it('soft-deleting a truck removes it from sourcing (×2), the fleet view, and the gate read', async () => {
    const accId = await verifiedCarrier('del', '+62899P0004');
    const truckId = await addTruck(cid('del'), {
      type: 'lowbed', typeCustomName: null, maxTon: 30, bakP: null, bakL: null, bakT: null,
      kondisi: null, catatan: null, plate: 'KT 3 DEL', stnkValidUntil: new Date('2027-12-31'), nomorRangka: 'R3',
      enginePhotoRef: 'stub://e/3', kirNo: 'K3', kirValidUntil: new Date('2027-12-31'),
    });
    await prisma.truck.update({ where: { id: truckId }, data: { verificationStatus: 'verified', state: 'available' } });
    expect((await findMatchingCarriers('lowbed', 20)).map((m) => m.carrier.id)).toContain(cid('del'));

    await removeTruck(cid('del'), truckId);
    const t = await prisma.truck.findUniqueOrThrow({ where: { id: truckId } });
    expect(t.deletedAt).not.toBeNull(); // SOFT delete — row survives
    expect(t.state).toBe('offline');    // parked defensively
    // gone from both sourcing reads
    expect((await findMatchingCarriers('lowbed', 20)).map((m) => m.carrier.id)).not.toContain(cid('del'));
    expect(await availableTruckIdsForCarrier(cid('del'), 'lowbed', 20, 1)).toHaveLength(0);
    // gone from the fleet view
    const cwf = await getMyCarrier(accId);
    expect(cwf?.trucks.map((x) => x.id)).not.toContain(truckId);
    // gone from the gate read (mirrors confirmCarrier's deletedAt:null findMany)
    const gateTrucks = await prisma.truck.findMany({ where: { carrierId: cid('del'), deletedAt: null } });
    expect(gateTrucks.map((x) => x.id)).not.toContain(truckId);
    // remove is idempotent (no throw on a second call)
    await expect(removeTruck(cid('del'), truckId)).resolves.toBeUndefined();
  });

  it('soft-deleting a BAD truck UNBLOCKS the verification gate', async () => {
    await verifiedCarrier('gate', '+62899P0005');
    // one complete, bodong-passed truck
    const good = await addTruck(cid('gate'), {
      type: 'lowbed', typeCustomName: null, maxTon: 30, bakP: null, bakL: null, bakT: null,
      kondisi: null, catatan: null, plate: 'KT 4 GOOD', stnkValidUntil: new Date('2027-12-31'), nomorRangka: 'R4',
      enginePhotoRef: 'stub://e/4', stnkPhotoRef: 'stub://stnk/4', kirNo: 'K4', kirValidUntil: new Date('2027-12-31'),
      frontPhotoRef: 'stub://f/4', leftPhotoRef: 'stub://l/4', rightPhotoRef: 'stub://r/4', rearPhotoRef: 'stub://b/4',
    });
    await prisma.truck.update({ where: { id: good }, data: { bodongRangkaMatchesStnk: true, verificationStatus: 'verified' } });
    // one incomplete/bad truck (no rangka, no engine photo, no KIR) → blocks the gate
    const bad = await addTruck(cid('gate'), {
      type: 'lowbed', typeCustomName: null, maxTon: 20, bakP: null, bakL: null, bakT: null,
      kondisi: null, catatan: null, plate: 'KT 5 BAD', stnkValidUntil: null, nomorRangka: null,
      enginePhotoRef: null, kirNo: null, kirValidUntil: null,
    });
    const company = await prisma.carrier.findUniqueOrThrow({ where: { id: cid('gate') } });
    await prisma.driver.create({
      data: { id: `drv_${TAG}_gate`, carrierId: cid('gate'), name: 'Driver Gate', ktpNo: '6471000000009999', simType: 'B2 Umum', ktpPhotoRef: 'stub://ktp/gate', simPhotoRef: 'stub://sim/gate', penanggungJawabName: 'Pak PJ', joinCode: `GT-${TAG.slice(0, 4)}` },
    });

    // gate read over ALL non-deleted trucks → fails (bad truck blocks)
    let trucks = await prisma.truck.findMany({ where: { carrierId: cid('gate'), deletedAt: null } });
    let drivers = await prisma.driver.findMany({ where: { carrierId: cid('gate'), deletedAt: null } });
    expect(evaluateGate(company, trucks, drivers).pass).toBe(false);

    // carrier removes the bad truck → soft-deleted → gate read no longer sees it → passes
    await removeTruck(cid('gate'), bad);
    trucks = await prisma.truck.findMany({ where: { carrierId: cid('gate'), deletedAt: null } });
    drivers = await prisma.driver.findMany({ where: { carrierId: cid('gate'), deletedAt: null } });
    expect(evaluateGate(company, trucks, drivers).pass).toBe(true);
  });

  it('the in-use guard rejects removing a committed truck (#1/#5)', async () => {
    await verifiedCarrier('inuse', '+62899P0006');
    // (a) a soft-locked (pending) truck → truck_in_use
    const pendingTruck = await addTruck(cid('inuse'), {
      type: 'lowbed', typeCustomName: null, maxTon: 30, bakP: null, bakL: null, bakT: null,
      kondisi: null, catatan: null, plate: 'KT P', stnkValidUntil: new Date('2027-12-31'), nomorRangka: 'RP',
      enginePhotoRef: 'stub://e/p', kirNo: 'KP', kirValidUntil: new Date('2027-12-31'),
    });
    await prisma.truck.update({ where: { id: pendingTruck }, data: { state: 'pending' } });
    await expect(removeTruck(cid('inuse'), pendingTruck)).rejects.toThrow('truck_in_use');
    expect((await prisma.truck.findUniqueOrThrow({ where: { id: pendingTruck } })).deletedAt).toBeNull();

    // (b) an on_job truck → truck_in_use
    const jobTruck = await addTruck(cid('inuse'), {
      type: 'lowbed', typeCustomName: null, maxTon: 30, bakP: null, bakL: null, bakT: null,
      kondisi: null, catatan: null, plate: 'KT J', stnkValidUntil: new Date('2027-12-31'), nomorRangka: 'RJ',
      enginePhotoRef: 'stub://e/j', kirNo: 'KJ', kirValidUntil: new Date('2027-12-31'),
    });
    await prisma.truck.update({ where: { id: jobTruck }, data: { state: 'on_job', currentShipmentId: 'shp_x' } });
    await expect(removeTruck(cid('inuse'), jobTruck)).rejects.toThrow('truck_in_use');

    // (c) belt-and-suspenders: an 'available' truck held by a PENDING offer → truck_in_use
    const heldTruck = await addTruck(cid('inuse'), {
      type: 'lowbed', typeCustomName: null, maxTon: 30, bakP: null, bakL: null, bakT: null,
      kondisi: null, catatan: null, plate: 'KT H', stnkValidUntil: new Date('2027-12-31'), nomorRangka: 'RH',
      enginePhotoRef: 'stub://e/h', kirNo: 'KH', kirValidUntil: new Date('2027-12-31'),
    });
    await prisma.order.create({ data: { id: `ord_${TAG}_h`, customerId: `cus_${TAG}`, state: 'awaiting_acceptance' } });
    await prisma.offer.create({ data: { id: `ofr_${TAG}_h`, orderId: `ord_${TAG}_h`, carrierId: cid('inuse'), truckId: heldTruck, state: 'pending' } });
    await prisma.offerTruck.create({ data: { id: `oft_${TAG}_h`, offerId: `ofr_${TAG}_h`, truckId: heldTruck } });
    await expect(removeTruck(cid('inuse'), heldTruck)).rejects.toThrow('truck_in_use');
    await prisma.order.deleteMany({ where: { id: `ord_${TAG}_h` } });

    // (d) a free 'available' truck → soft-deletes cleanly
    const freeTruck = await addTruck(cid('inuse'), {
      type: 'lowbed', typeCustomName: null, maxTon: 30, bakP: null, bakL: null, bakT: null,
      kondisi: null, catatan: null, plate: 'KT F', stnkValidUntil: new Date('2027-12-31'), nomorRangka: 'RF',
      enginePhotoRef: 'stub://e/f', kirNo: 'KF', kirValidUntil: new Date('2027-12-31'),
    });
    await prisma.truck.update({ where: { id: freeTruck }, data: { state: 'available' } });
    await expect(removeTruck(cid('inuse'), freeTruck)).resolves.toBeUndefined();
    expect((await prisma.truck.findUniqueOrThrow({ where: { id: freeTruck } })).deletedAt).not.toBeNull();
  });

  it('driver: verified-carrier add → pending (not assignable); soft-delete + in-use guard', async () => {
    await verifiedCarrier('drv', '+62899P0007');
    const driverId = await addDriver(cid('drv'), {
      name: 'Driver Baru', phone: '+628120000000', ktpNo: '6471000000001111',
      simType: 'B2 Umum', penanggungJawabName: 'Pak PJ', defaultTruckId: null,
    });
    // lands pending → NOT in the assign dropdown
    expect((await listAssignableDrivers(cid('drv'))).map((x) => x.id)).not.toContain(driverId);
    // admin approves → assignable
    await prisma.driver.update({ where: { id: driverId }, data: { verificationStatus: 'verified' } });
    expect((await listAssignableDrivers(cid('drv'))).map((x) => x.id)).toContain(driverId);

    // editing reverts to pending (hide-on-edit) → drops from the dropdown
    await updateDriver(cid('drv'), driverId, { penanggungJawabName: 'Pak PJ Baru' });
    expect((await prisma.driver.findUniqueOrThrow({ where: { id: driverId } })).verificationStatus).toBe('pending');
    expect((await listAssignableDrivers(cid('drv'))).map((x) => x.id)).not.toContain(driverId);

    // an idle verified driver soft-deletes cleanly + drops from the dropdown
    await prisma.driver.update({ where: { id: driverId }, data: { verificationStatus: 'verified' } });
    await removeDriver(cid('drv'), driverId);
    expect((await prisma.driver.findUniqueOrThrow({ where: { id: driverId } })).deletedAt).not.toBeNull();
    expect((await listAssignableDrivers(cid('drv'))).map((x) => x.id)).not.toContain(driverId);

    // a driver on an active shipment → driver_in_use
    const busyDriver = await addDriver(cid('drv'), {
      name: 'Driver Sibuk', phone: '+628120000001', ktpNo: '6471000000002222',
      simType: 'B2 Umum', penanggungJawabName: 'Pak PJ', defaultTruckId: null,
    });
    await prisma.shipment.create({
      data: { id: `shp_${TAG}_busy`, orderId: `ord_${TAG}_busy`, carrierId: cid('drv'), truckId: `trk_${TAG}_busy`, driverId: busyDriver, state: 'in_transit' },
    });
    await expect(removeDriver(cid('drv'), busyDriver)).rejects.toThrow('driver_in_use');
    expect((await prisma.driver.findUniqueOrThrow({ where: { id: busyDriver } })).deletedAt).toBeNull();
  });

  it('onboarding path (Wave 1): DRAFT carrier edits a truck to fix missing kirValidUntil → gate passes; reverts to pending', async () => {
    // Mirrors the real broken truck trk_8rhqfvdftt9j (kirValidUntil: null on a draft carrier).
    // Proves: updateTruck (the path editTruck server-action calls) can fix the onboarding blocker
    // AND reverts the truck to pending (hide-on-edit convention, Phase 0).
    const ACC_ID = `acc_${TAG}_onbrd`;
    const DRAFT_ID = cid('onbrd');
    await prisma.account.create({ data: { id: ACC_ID, phone: '+62899P0099' } });
    await prisma.carrier.create({ data: { id: DRAFT_ID, accountId: ACC_ID, companyName: 'CV Onbrd Draft', status: 'draft' } });

    const truckId = await addTruck(DRAFT_ID, {
      type: 'fuso', typeCustomName: null, maxTon: 8,
      bakP: null, bakL: null, bakT: null, kondisi: 'standar', catatan: null,
      plate: 'DA 9999 ZZ', stnkValidUntil: new Date('2027-12-31'), nomorRangka: 'RGK-DRAFT',
      enginePhotoRef: 'stub://e/draft', stnkPhotoRef: 'stub://stnk/draft',
      frontPhotoRef: 'stub://f/draft', leftPhotoRef: 'stub://l/draft', rightPhotoRef: 'stub://r/draft', rearPhotoRef: 'stub://b/draft',
      kirNo: 'KIR-DRAFT',
      kirValidUntil: null, // ← broken: gate requires a non-expired date
    });

    // Confirm gate fails before the edit
    const t0 = await prisma.truck.findUniqueOrThrow({ where: { id: truckId } });
    expect(truckMissing(t0)).toContain('Masa berlaku KIR (masih berlaku)');

    // Edit via updateTruck — this is exactly what the gabung editTruck server-action calls
    await updateTruck(DRAFT_ID, truckId, { kirValidUntil: new Date('2027-12-31') });

    const t1 = await prisma.truck.findUniqueOrThrow({ where: { id: truckId } });
    expect(t1.kirValidUntil).toEqual(new Date('2027-12-31'));
    // hide-on-edit: item reverts to pending so admin re-approves before it becomes sourceable
    expect(t1.verificationStatus).toBe('pending');
    // gate now passes for this truck's required fields
    expect(truckMissing(t1)).toHaveLength(0);
  });
});
