/**
 * DB-gated integration test for M4 dispatch + driver. Proves:
 *   - the no-login driver view resolves by join code and shows ACTIVE jobs only
 *   - an unknown or revoked join code returns null (the link stops working)
 *   - the driver view exposes the dispatcher's phone, never the customer's (1.7)
 *   - the dispatcher board lists active jobs with the driver's join code
 *   - regenerate invalidates the old link; revoke disables it
 *   - carrier-scoping: a carrier can't regenerate/revoke/resend another's driver
 *   - the WhatsApp relay (stub) reports sent only with a phone + active code
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import {
  getDriverJobView, listActiveJobsForCarrier,
  regenerateDriverJoinCode, revokeDriverJoinCode,
  resendJobToDriver, notifyDriverAssigned,
} from './dispatch-repo';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_disp';

async function wipe() {
  const carrierIds = (await prisma.carrier.findMany({ where: { id: { startsWith: `car_${TAG}` } }, select: { id: true } })).map((c) => c.id);
  await prisma.shipment.deleteMany({ where: { carrierId: { in: carrierIds.length ? carrierIds : ['__none__'] } } });
  await prisma.order.deleteMany({ where: { customerId: { startsWith: `cus_${TAG}` } } });
  if (carrierIds.length) {
    await prisma.truck.deleteMany({ where: { carrierId: { in: carrierIds } } });
    await prisma.driver.deleteMany({ where: { carrierId: { in: carrierIds } } });
    await prisma.carrier.deleteMany({ where: { id: { in: carrierIds } } });
  }
  await prisma.customer.deleteMany({ where: { id: { startsWith: `cus_${TAG}` } } });
}

/** Seed a verified carrier + truck + driver (phone + join code) + one active shipment. */
async function seedActiveJob(suffix: string, opts: { joinCode?: string | null; driverPhone?: string | null } = {}) {
  const carrierId = `car_${TAG}_${suffix}`;
  const truckId = `trk_${TAG}_${suffix}`;
  const driverId = `drv_${TAG}_${suffix}`;
  const customerId = `cus_${TAG}_${suffix}`;
  const orderId = `ord_${TAG}_${suffix}`;
  const shipmentId = `shp_${TAG}_${suffix}`;
  const joinCode = opts.joinCode === undefined ? `JC-${TAG}-${suffix}` : opts.joinCode;
  const driverPhone = opts.driverPhone === undefined ? '0811-7777-8888' : opts.driverPhone;

  await prisma.carrier.create({ data: { id: carrierId, companyName: `PT ${suffix}`, status: 'verified', picPhone: '+6281100002222' } });
  await prisma.truck.create({ data: { id: truckId, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'on_job', plate: 'KT 1 AA' } });
  await prisma.driver.create({ data: { id: driverId, carrierId, name: `Driver ${suffix}`, phone: driverPhone, verificationStatus: 'verified', joinCode } });
  await prisma.customer.create({ data: { id: customerId, companyName: 'Pabrik X', picPhone: '+6289912340000' } });
  await prisma.order.create({ data: { id: orderId, customerId, originKota: 'Balikpapan', destKota: 'Samarinda', cargoDesc: 'Excavator', weightTon: 30, truckClass: 'lowbed', state: 'dispatched', allInPrice: 13_000_000n } });
  await prisma.shipment.create({ data: { id: shipmentId, orderId, carrierId, truckId, driverId, state: 'assigned' } });
  return { carrierId, truckId, driverId, customerId, orderId, shipmentId, joinCode };
}

d('M4 dispatch + driver (live DB)', () => {
  beforeEach(async () => { await wipe(); });
  afterAll(async () => { await wipe(); await prisma.$disconnect(); });

  it('driver view resolves by join code; shows the dispatcher phone, not the customer', async () => {
    const s = await seedActiveJob('a');
    const view = await getDriverJobView(s.joinCode!);
    expect(view).not.toBeNull();
    expect(view!.driverName).toBe('Driver a');
    expect(view!.carrierName).toBe('PT a');
    expect(view!.carrierPhone).toBe('+6281100002222'); // dispatcher — NOT the customer's +6289912340000
    expect(view!.jobs).toHaveLength(1);
    expect(view!.jobs[0]!.originKota).toBe('Balikpapan');
    expect(view!.jobs[0]!.truckPlate).toBe('KT 1 AA');
  });

  it('unknown or blank join code → null', async () => {
    expect(await getDriverJobView('does-not-exist')).toBeNull();
    expect(await getDriverJobView('  ')).toBeNull();
  });

  it('delivered shipments are not active — the view shows no jobs', async () => {
    const s = await seedActiveJob('a');
    await prisma.shipment.update({ where: { id: s.shipmentId }, data: { state: 'delivered' } });
    const view = await getDriverJobView(s.joinCode!);
    expect(view!.jobs).toHaveLength(0);
  });

  it('dispatcher board lists active jobs with the driver join code', async () => {
    const s = await seedActiveJob('a');
    const jobs = await listActiveJobsForCarrier(s.carrierId);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.driverName).toBe('Driver a');
    expect(jobs[0]!.driverJoinCode).toBe(s.joinCode);
  });

  it('regenerate invalidates the old link and issues a new working one', async () => {
    const s = await seedActiveJob('a');
    const newCode = await regenerateDriverJoinCode(s.carrierId, s.driverId);
    expect(newCode).not.toBe(s.joinCode);
    expect(await getDriverJobView(s.joinCode!)).toBeNull(); // old link is dead
    const reissued = await getDriverJobView(newCode);
    expect(reissued!.driverName).toBe('Driver a'); // new link works
  });

  it('revoke disables the link entirely', async () => {
    const s = await seedActiveJob('a');
    await revokeDriverJoinCode(s.carrierId, s.driverId);
    expect(await getDriverJobView(s.joinCode!)).toBeNull();
  });

  it('carrier-scoping: another carrier cannot touch my driver or shipment', async () => {
    const a = await seedActiveJob('a');
    const b = await seedActiveJob('b');
    await expect(regenerateDriverJoinCode(b.carrierId, a.driverId)).rejects.toThrow('driver_not_found');
    await expect(revokeDriverJoinCode(b.carrierId, a.driverId)).rejects.toThrow('driver_not_found');
    await expect(resendJobToDriver(b.carrierId, a.shipmentId)).rejects.toThrow('forbidden');
  });

  it('WhatsApp relay: sent with phone + code; no-op without either', async () => {
    const a = await seedActiveJob('a');
    expect((await notifyDriverAssigned(a.shipmentId)).sent).toBe(true);

    const b = await seedActiveJob('b', { driverPhone: null });
    expect((await notifyDriverAssigned(b.shipmentId)).sent).toBe(false);

    const c = await seedActiveJob('c', { joinCode: null });
    expect((await notifyDriverAssigned(c.shipmentId)).sent).toBe(false);
  });
});
