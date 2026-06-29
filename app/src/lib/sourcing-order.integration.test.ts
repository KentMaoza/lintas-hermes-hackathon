/**
 * DB-gated integration test for the M2 sourcing → order-persist path (the data
 * path behind the /kirim server actions). Proves: sourcing returns a
 * verified-before-visible match, and the chosen order persists with
 * state='sourcing', the chosen carrier, an exact integer-rupiah BigInt price,
 * and crucially NO Offer/Invoice (the hinge is M3, settlement is M6).
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL are set.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import { findMatchingCarriers } from './sourcing-repo';
import { estimatePriceIDR, estimateEtaDays } from './sourcing';
import { createSourcedOrder, discardSourcingOrder } from './customer-repo';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_ord';
const ACCT = `acc_${TAG}`;

async function cleanup() {
  const cust = await prisma.customer.findFirst({ where: { accountId: ACCT } });
  if (cust) await prisma.order.deleteMany({ where: { customerId: cust.id } });
  await prisma.customer.deleteMany({ where: { accountId: ACCT } });
  await prisma.account.deleteMany({ where: { id: ACCT } });
  await prisma.truck.deleteMany({ where: { carrierId: `car_${TAG}` } });
  await prisma.carrier.deleteMany({ where: { id: `car_${TAG}` } });
}

d('M2 sourcing → order persist (live DB)', () => {
  beforeAll(async () => {
    await cleanup();
    await prisma.account.create({ data: { id: ACCT, phone: '+6289900002222' } });
    await prisma.carrier.create({ data: { id: `car_${TAG}`, companyName: 'PT M2 Order Trans', status: 'verified' } });
    await prisma.truck.create({ data: { id: `trk_${TAG}`, carrierId: `car_${TAG}`, type: 'lowbed', maxTon: 45, verificationStatus: 'verified', state: 'available' } });
  });
  afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

  it('sources a verified carrier and persists the order without an Offer/charge', async () => {
    const matches = await findMatchingCarriers('lowbed', 30);
    const chosen = matches.find((m) => m.carrier.id === `car_${TAG}`);
    expect(chosen).toBeDefined();

    const price = estimatePriceIDR('lowbed', 610);
    expect(Number.isInteger(price)).toBe(true);

    const eta = estimateEtaDays(115);
    const order = await createSourcedOrder(ACCT, {
      origin: { prov: 'Kalimantan Timur', kota: 'Balikpapan', lat: -1.27, lng: 116.8 },
      dest: { prov: 'Kalimantan Timur', kota: 'Samarinda', lat: -0.5, lng: 117.15 },
      routeType: 'land', distanceKm: 115, cargoDesc: 'Excavator PC300', cargoMode: 'unit',
      truckClass: 'lowbed', weightTon: 30, shipDate: null,
      etaMinDays: eta.min, etaMaxDays: eta.max,
      pickup: { lat: -1.181, lng: 116.792, note: '  Gudang B, sebelah SPBU Kariangau  ' },
      dropoff: { lat: null, lng: null, note: '' },
      chosenCarrierId: chosen!.carrier.id, allInPriceIDR: price,
    });

    expect(order.state).toBe('sourcing');
    expect(order.chosenCarrierId).toBe(`car_${TAG}`);
    expect(order.allInPrice).not.toBeNull();
    expect(Number(order.allInPrice)).toBe(price); // exact integer rupiah (compare as numbers)
    // ETA persists so the reputation timeliness signal has an SLA to judge against (M7).
    expect(order.etaMaxDays).toBe(eta.max);
    expect(order.etaMaxDays).toBeGreaterThan(0);
    // Precise pickup point persists (pin + trimmed note); empty drop-off note → null.
    expect(order.pickupLat).toBeCloseTo(-1.181, 3);
    expect(order.pickupNote).toBe('Gudang B, sebelah SPBU Kariangau');
    expect(order.dropoffNote).toBeNull();

    // the hinge (M3) and settlement (M6) have NOT run
    expect(await prisma.offer.count({ where: { orderId: order.id } })).toBe(0);
    expect(await prisma.invoice.count({ where: { orderId: order.id } })).toBe(0);
  });

  it('discardSourcingOrder removes a stranded sourcing order but never a live one (#2)', async () => {
    // A stranded sourcing order (hinge failed → no offer) is discarded.
    const stranded = await createSourcedOrder(ACCT, {
      origin: { prov: 'KT', kota: 'BPN', lat: -1.27, lng: 116.8 }, dest: { prov: 'KT', kota: 'SMD', lat: -0.5, lng: 117.15 },
      routeType: 'land', distanceKm: 115, cargoDesc: 'X', cargoMode: 'unit', truckClass: 'lowbed', weightTon: 30, shipDate: null,
      chosenCarrierId: `car_${TAG}`, allInPriceIDR: 1_000_000,
    });
    await discardSourcingOrder(ACCT, stranded.id);
    expect(await prisma.order.findUnique({ where: { id: stranded.id } })).toBeNull();

    // A live order (has an offer) is NOT discarded, even if asked.
    const live = await createSourcedOrder(ACCT, {
      origin: { prov: 'KT', kota: 'BPN', lat: -1.27, lng: 116.8 }, dest: { prov: 'KT', kota: 'SMD', lat: -0.5, lng: 117.15 },
      routeType: 'land', distanceKm: 115, cargoDesc: 'Y', cargoMode: 'unit', truckClass: 'lowbed', weightTon: 30, shipDate: null,
      chosenCarrierId: `car_${TAG}`, allInPriceIDR: 1_000_000,
    });
    await prisma.offer.create({ data: { id: 'ofr_' + TAG + '_live', orderId: live.id, carrierId: `car_${TAG}`, rank: 0, state: 'pending' } });
    await discardSourcingOrder(ACCT, live.id);
    expect(await prisma.order.findUnique({ where: { id: live.id } })).not.toBeNull();

    // And it can't delete another account's order.
    const otherCust = await prisma.customer.create({ data: { id: `cus_${TAG}_other`, companyName: 'Other', accountId: `acc_${TAG}_other` } });
    const foreign = await prisma.order.create({ data: { id: `ord_${TAG}_foreign`, customerId: otherCust.id, state: 'sourcing' } });
    await discardSourcingOrder(ACCT, foreign.id); // wrong account → no-op
    expect(await prisma.order.findUnique({ where: { id: foreign.id } })).not.toBeNull();
    // cleanup the extra rows this test made
    await prisma.offer.deleteMany({ where: { orderId: live.id } });
    await prisma.order.deleteMany({ where: { id: { in: [live.id, foreign.id] } } });
    await prisma.customer.deleteMany({ where: { id: otherCust.id } });
  });
});
