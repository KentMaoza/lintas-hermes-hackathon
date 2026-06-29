/**
 * Dev-only: covers the 3 design-parity follow-ups in one scenario.
 *   - Order A: in_transit shipment + a GPS ping → chat center (driver convo) + tracking MAP (customer).
 *   - Order B: awaiting_acceptance + a pending offer (25-min window) → dispatcher COUNTDOWN on the inbox.
 * Carrier login +6281200000099 (/dashboard) · Customer login +6281200000077 (/kirim/ord_dpA) · driver /supir/DPSUPIR1.
 * Run: npx tsx --env-file=.env scripts/seed-parity-demo.mts   ( --clean )
 */
import { PrismaClient } from '../src/generated/prisma/index.js';
const prisma = new PrismaClient();

const cId = 'car_dp', accC = 'acc_dpc', accU = 'acc_dpu', cusId = 'cus_dp';
const t1 = 'trk_dp1', t2 = 'trk_dp2', d1 = 'drv_dp1', d2 = 'drv_dp2';
const oA = 'ord_dpA', oB = 'ord_dpB', shp = 'shp_dpA', ofr = 'ofr_dpB';

async function clean() {
  for (const o of [oA, oB]) {
    const ths = await prisma.thread.findMany({ where: { orderId: o }, select: { id: true } });
    if (ths.length) await prisma.message.deleteMany({ where: { threadId: { in: ths.map((t) => t.id) } } });
    await prisma.thread.deleteMany({ where: { orderId: o } });
  }
  await prisma.milestone.deleteMany({ where: { shipmentId: shp } });
  await prisma.offerTruck.deleteMany({ where: { offerId: ofr } });
  await prisma.offer.deleteMany({ where: { id: ofr } });
  await prisma.shipment.deleteMany({ where: { id: shp } });
  await prisma.order.deleteMany({ where: { id: { in: [oA, oB] } } });
  await prisma.truck.deleteMany({ where: { carrierId: cId } });
  await prisma.driver.deleteMany({ where: { carrierId: cId } });
  await prisma.carrier.deleteMany({ where: { id: cId } });
  await prisma.customer.deleteMany({ where: { id: cusId } });
  await prisma.account.deleteMany({ where: { id: { in: [accC, accU] } } });
}

await clean();
if (process.argv.includes('--clean')) { console.log('parity demo cleaned.'); await prisma.$disconnect(); }
else {
  await prisma.account.create({ data: { id: accC, phone: '+6281200000099', role: 'carrier', name: 'Pak Dis', companyName: 'CV Parity Kaltim' } });
  await prisma.carrier.create({ data: { id: cId, accountId: accC, status: 'verified', companyName: 'CV Parity Kaltim', picName: 'Pak Dis', picPhone: '+6281100002222' } });
  await prisma.account.create({ data: { id: accU, phone: '+6281200000077', role: 'customer', name: 'Bu Sari', companyName: 'PT Pabrik Sawit' } });
  await prisma.customer.create({ data: { id: cusId, accountId: accU, companyName: 'PT Pabrik Sawit', picName: 'Bu Sari', picPhone: '+6289912340000' } });
  await prisma.truck.create({ data: { id: t1, carrierId: cId, type: 'lowbed', maxTon: 45, plate: 'KT 1 DP', verificationStatus: 'verified', state: 'on_job', currentShipmentId: shp } });
  await prisma.truck.create({ data: { id: t2, carrierId: cId, type: 'tronton', maxTon: 25, plate: 'KT 2 DP', verificationStatus: 'verified', state: 'pending' } });
  await prisma.driver.create({ data: { id: d1, carrierId: cId, name: 'Budi Santoso', phone: '+6281277778888', verificationStatus: 'verified', joinCode: 'DPSUPIR1' } });
  await prisma.driver.create({ data: { id: d2, carrierId: cId, name: 'Joko Idle', phone: '+6281299990000', verificationStatus: 'verified', joinCode: 'DPSUPIR2' } });

  // Order A — in transit, with a GPS ping (between Balikpapan and Samarinda)
  await prisma.order.create({ data: { id: oA, customerId: cusId, chosenCarrierId: cId, originKota: 'Balikpapan', originLat: -1.27, originLng: 116.83, destKota: 'Samarinda', destLat: -0.50, destLng: 117.15, distanceKm: 115, truckClass: 'lowbed', weightTon: 20, cargoDesc: 'Excavator', etaMinDays: 1, etaMaxDays: 2, state: 'in_transit' } });
  await prisma.shipment.create({ data: { id: shp, orderId: oA, carrierId: cId, truckId: t1, driverId: d1, state: 'in_transit', weighbridgeInAt: new Date(Date.now() - 7200000) } });
  await prisma.milestone.create({ data: { id: 'mst_dp1', shipmentId: shp, type: 'gps_ping', lat: -0.88, lng: 117.02, recordedAt: new Date(Date.now() - 1800000) } });

  // Order B — awaiting acceptance, pending offer with a ~25-min window → dispatcher countdown
  await prisma.order.create({ data: { id: oB, customerId: cusId, chosenCarrierId: cId, originKota: 'Banjarmasin', destKota: 'Batu Licin', distanceKm: 210, truckClass: 'tronton', weightTon: 18, cargoDesc: 'Semen', allInPrice: BigInt(8_500_000), state: 'awaiting_acceptance' } });
  const now = new Date();
  await prisma.offer.create({ data: { id: ofr, orderId: oB, carrierId: cId, rank: 0, truckId: t2, state: 'pending', countdownStartedAt: now, countdownExpiresAt: new Date(now.getTime() + 1500 * 1000) } });
  await prisma.offerTruck.create({ data: { id: 'oft_dpB', offerId: ofr, truckId: t2 } });

  console.log('seeded. carrier +6281200000099 → /dashboard (countdown + chat); customer +6281200000077 → /kirim/ord_dpA (map)');
  await prisma.$disconnect();
}
