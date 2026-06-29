/**
 * DB-gated integration test for M3 Slice B — the server-side countdown
 * (invariant #2). Proves the durability/atomicity properties the synchronous
 * Slice A couldn't:
 *   - timeout sweep → auto-cascade to next-best (no human, no browser)
 *   - chained timeouts → eventual order cancellation
 *   - accept-vs-timeout: exactly one wins; truck on_job IFF accept won
 *   - idempotent late sweep: a sweep after an accept is a no-op (truck stays on_job)
 *   - durability: an offer expired while "no worker ran" is resolved on the next
 *     sweep (a closed tab / downed worker never strands an order)
 *
 * The sweep is invoked directly (`sweepExpiredOffers(now)`) — the worker process
 * just calls this on a cron, so testing the function tests the mechanism. Skipped
 * unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import { startHinge, acceptAndAssign, sweepExpiredOffers, sweepStalledCascades } from './offer-repo';
import { createSourcedOrder } from './customer-repo';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_to';
const ACCT = `acc_${TAG}`;
const FAR_FUTURE = new Date('2099-01-01T00:00:00Z');

async function wipe() {
  const carrierIds = (await prisma.carrier.findMany({ where: { id: { startsWith: `car_${TAG}` } }, select: { id: true } })).map((c) => c.id);
  const cust = await prisma.customer.findFirst({ where: { accountId: ACCT } });
  if (cust) {
    const orderIds = (await prisma.order.findMany({ where: { customerId: cust.id }, select: { id: true } })).map((o) => o.id);
    if (orderIds.length) {
      const offerIds = (await prisma.offer.findMany({ where: { orderId: { in: orderIds } }, select: { id: true } })).map((o) => o.id);
      if (offerIds.length) await prisma.offerTruck.deleteMany({ where: { offerId: { in: offerIds } } });
      await prisma.shipment.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.offer.deleteMany({ where: { orderId: { in: orderIds } } });
      await prisma.order.deleteMany({ where: { id: { in: orderIds } } });
    }
    await prisma.customer.deleteMany({ where: { accountId: ACCT } });
  }
  if (carrierIds.length) {
    await prisma.truck.deleteMany({ where: { carrierId: { in: carrierIds } } });
    await prisma.driver.deleteMany({ where: { carrierId: { in: carrierIds } } });
    await prisma.carrier.deleteMany({ where: { id: { in: carrierIds } } });
  }
  await prisma.account.deleteMany({ where: { id: ACCT } });
}

async function seedCarrier(suffix: string) {
  const carrierId = `car_${TAG}_${suffix}`, truckId = `trk_${TAG}_${suffix}`, driverId = `drv_${TAG}_${suffix}`;
  await prisma.carrier.create({ data: { id: carrierId, companyName: `Carrier ${suffix}`, status: 'verified' } });
  await prisma.truck.create({ data: { id: truckId, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'available' } });
  await prisma.driver.create({ data: { id: driverId, carrierId, name: `Driver ${suffix}`, verificationStatus: 'verified', joinCode: `J-${TAG}-${suffix}` } });
  return { carrierId, truckId, driverId };
}
async function seedFleet(suffix: string, trucks: number) {
  const carrierId = `car_${TAG}_${suffix}`;
  await prisma.carrier.create({ data: { id: carrierId, companyName: `Carrier ${suffix}`, status: 'verified' } });
  for (let i = 0; i < trucks; i++) {
    await prisma.truck.create({ data: { id: `trk_${TAG}_${suffix}_${i}`, carrierId, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'available' } });
  }
  return { carrierId };
}
async function makeOrder(chosenCarrierId: string, trucksNeeded = 1) {
  const order = await createSourcedOrder(ACCT, {
    origin: { prov: 'KT', kota: 'BPN', lat: -1.27, lng: 116.8 }, dest: { prov: 'KT', kota: 'SMD', lat: -0.5, lng: 117.15 },
    routeType: 'land', distanceKm: 115, cargoDesc: 'Exca', cargoMode: 'unit', truckClass: 'lowbed', weightTon: 30, trucksNeeded, shipDate: null,
    chosenCarrierId, allInPriceIDR: 13_000_000,
  });
  return order.id;
}
/** Force an offer's countdown into the past so the sweep treats it as expired. */
async function expire(offerId: string) {
  await prisma.offer.update({ where: { id: offerId }, data: { countdownExpiresAt: new Date('2000-01-01T00:00:00Z') } });
}
const idOf = (r: Awaited<ReturnType<typeof startHinge>>) => (r as { offerId: string }).offerId;

d('M3 Slice B — server-side countdown (live DB)', () => {
  beforeEach(async () => {
    await wipe();
    await prisma.account.create({ data: { id: ACCT, phone: '+6289900004444' } });
  });
  afterAll(async () => { await wipe(); await prisma.$disconnect(); });

  it('sweep ignores offers whose countdown has NOT expired', async () => {
    const a = await seedCarrier('a');
    const orderId = await makeOrder(a.carrierId);
    const offerId = idOf(await startHinge(orderId)); // expires 30 min out
    const swept = await sweepExpiredOffers(new Date()); // now < expiry
    expect(swept.find((s) => s.offerId === offerId)).toBeUndefined();
    expect((await prisma.offer.findUniqueOrThrow({ where: { id: offerId } })).state).toBe('pending');
  });

  it('expired offer → sweep times it out and cascades to next-best', async () => {
    const a = await seedCarrier('a');
    const b = await seedCarrier('b');
    const orderId = await makeOrder(a.carrierId);
    const offerA = idOf(await startHinge(orderId));
    await expire(offerA);

    const swept = await sweepExpiredOffers(FAR_FUTURE);
    expect(swept.find((s) => s.offerId === offerA)?.outcome).toBe('cascaded');

    expect((await prisma.offer.findUniqueOrThrow({ where: { id: offerA } })).state).toBe('timed_out');
    expect((await prisma.truck.findUniqueOrThrow({ where: { id: a.truckId } })).state).toBe('available');
    const pending = await prisma.offer.findFirstOrThrow({ where: { orderId, state: 'pending' } });
    expect(pending.carrierId).toBe(b.carrierId);
  });

  it('chained timeouts → order eventually cancelled (no carrier left)', async () => {
    const a = await seedCarrier('a'); // single carrier
    const orderId = await makeOrder(a.carrierId);
    const offerA = idOf(await startHinge(orderId));
    await expire(offerA);
    const swept = await sweepExpiredOffers(FAR_FUTURE);
    expect(swept.find((s) => s.offerId === offerA)?.outcome).toBe('cancelled');
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).state).toBe('cancelled');
    expect(await prisma.invoice.count({ where: { orderId } })).toBe(0);
  });

  it('accept vs timeout: accept wins → offer accepted, truck on_job, sweep is a no-op', async () => {
    const a = await seedCarrier('a');
    const orderId = await makeOrder(a.carrierId);
    const offerA = idOf(await startHinge(orderId));
    await expire(offerA); // countdown already past, but dispatcher accepts first

    const accepted = await acceptAndAssign(offerA, [{ truckId: a.truckId, driverId: a.driverId }], a.carrierId);
    expect(accepted.ok).toBe(true);

    // the sweep now runs late — it must NOT undo the acceptance
    const swept = await sweepExpiredOffers(FAR_FUTURE);
    expect(swept.find((s) => s.offerId === offerA)?.outcome ?? 'already_resolved').toBe('already_resolved');

    expect((await prisma.offer.findUniqueOrThrow({ where: { id: offerA } })).state).toBe('accepted');
    expect((await prisma.truck.findUniqueOrThrow({ where: { id: a.truckId } })).state).toBe('on_job');
    expect(await prisma.shipment.count({ where: { orderId } })).toBe(1);
  });

  it('accept vs timeout: timeout wins first → later accept is rejected, truck not on_job', async () => {
    const a = await seedCarrier('a');
    const orderId = await makeOrder(a.carrierId);
    const offerA = idOf(await startHinge(orderId));
    await expire(offerA);

    // sweep fires before the dispatcher acts (single carrier → cascade exhausts → cancelled)
    await sweepExpiredOffers(FAR_FUTURE);
    const late = await acceptAndAssign(offerA, [{ truckId: a.truckId, driverId: a.driverId }], a.carrierId);
    expect(late.ok).toBe(false);
    expect((late as { error: string }).error).toBe('offer_no_longer_pending');

    expect((await prisma.offer.findUniqueOrThrow({ where: { id: offerA } })).state).toBe('timed_out');
    expect((await prisma.truck.findUniqueOrThrow({ where: { id: a.truckId } })).state).toBe('available');
    expect(await prisma.shipment.count({ where: { orderId } })).toBe(0);
  });

  it('multi-truck timeout → ALL N trucks released, then cascades to a carrier with ≥N', async () => {
    const a = await seedFleet('mta', 3);
    const b = await seedFleet('mtb', 3);
    const orderId = await makeOrder(a.carrierId, 3);
    const offerA = idOf(await startHinge(orderId));
    await expire(offerA);

    const swept = await sweepExpiredOffers(FAR_FUTURE);
    expect(swept.find((s) => s.offerId === offerA)?.outcome).toBe('cascaded');
    // all 3 of A's trucks freed (pending → available, never on_job)
    expect(await prisma.truck.count({ where: { carrierId: a.carrierId, state: 'available' } })).toBe(3);
    const pending = await prisma.offer.findFirstOrThrow({ where: { orderId, state: 'pending' } });
    expect(pending.carrierId).toBe(b.carrierId);
    expect(await prisma.offerTruck.count({ where: { offerId: pending.id } })).toBe(3);
  });

  it('durability: an offer that expired while no worker ran is resolved on the next sweep', async () => {
    const a = await seedCarrier('a');
    const b = await seedCarrier('b');
    const orderId = await makeOrder(a.carrierId);
    const offerA = idOf(await startHinge(orderId));
    // simulate the worker being DOWN past expiry: nothing runs, offer just sits expired
    await expire(offerA);
    // ...worker comes back up and sweeps:
    const swept = await sweepExpiredOffers(FAR_FUTURE);
    expect(swept.find((s) => s.offerId === offerA)?.outcome).toBe('cascaded');
    // the order did not strand — it advanced to B
    const pending = await prisma.offer.findFirstOrThrow({ where: { orderId, state: 'pending' } });
    expect(pending.carrierId).toBe(b.carrierId);
  });

  // --- stalled-cascade reconcile: recover an order wedged when advanceCascade never ran ---
  // Simulates the gap between resolveAndCascade's two txns: the release committed (offer
  // timed_out, trucks freed) but advanceCascade threw / the process died, so the order is
  // awaiting_acceptance with NO pending offer — which sweepExpiredOffers (pending-only) can't see.

  it('reconcile: an order wedged in awaiting_acceptance with no pending offer is re-cascaded to next-best', async () => {
    const a = await seedCarrier('a');
    const b = await seedCarrier('b');
    const orderId = await makeOrder(a.carrierId);
    const offerA = idOf(await startHinge(orderId));
    // Wedge it: offer resolved long ago (past the grace), A's truck freed, no pending offer.
    await prisma.offer.update({ where: { id: offerA }, data: { state: 'timed_out', respondedAt: new Date('2000-01-01T00:00:00Z') } });
    await prisma.truck.update({ where: { id: a.truckId }, data: { state: 'available' } });
    expect((await prisma.order.findUniqueOrThrow({ where: { id: orderId } })).state).toBe('awaiting_acceptance');
    expect(await prisma.offer.count({ where: { orderId, state: 'pending' } })).toBe(0);

    const { recovered } = await sweepStalledCascades(new Date());
    expect(recovered).toBe(1);
    // It advanced to B (A was already tried, so it is not re-offered).
    const pending = await prisma.offer.findFirstOrThrow({ where: { orderId, state: 'pending' } });
    expect(pending.carrierId).toBe(b.carrierId);
  });

  it('reconcile: leaves a healthy in-flight order (still has a pending offer) untouched', async () => {
    const a = await seedCarrier('a');
    const orderId = await makeOrder(a.carrierId);
    await startHinge(orderId); // healthy: awaiting + pending offer to A
    const { recovered } = await sweepStalledCascades(new Date());
    expect(recovered).toBe(0);
    const pending = await prisma.offer.findFirstOrThrow({ where: { orderId, state: 'pending' } });
    expect(pending.carrierId).toBe(a.carrierId);
  });

  it('reconcile: respects the grace window — a just-resolved offer is not yet re-cascaded', async () => {
    const a = await seedCarrier('a');
    await seedCarrier('b');
    const orderId = await makeOrder(a.carrierId);
    const offerA = idOf(await startHinge(orderId));
    // Wedge shape, but resolved JUST now — mimics the normal sub-second release→advance hop.
    await prisma.offer.update({ where: { id: offerA }, data: { state: 'timed_out', respondedAt: new Date() } });
    await prisma.truck.update({ where: { id: a.truckId }, data: { state: 'available' } });
    const { recovered } = await sweepStalledCascades(new Date());
    expect(recovered).toBe(0); // too recent to treat as a real wedge — don't race a live cascade
    expect(await prisma.offer.count({ where: { orderId, state: 'pending' } })).toBe(0);
  });
});
