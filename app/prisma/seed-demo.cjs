/**
 * Demo seed for MANUAL end-to-end testing (customer / carrier / driver / admin).
 *
 * Run:  pnpm db:seed:demo      (= node --env-file=.env prisma/seed-demo.cjs)
 * Idempotent: it deletes its own `*_demo*` rows first, then re-creates the scenario,
 * so you can re-run it any time to reset to a clean demo state. It NEVER touches
 * non-demo data. Safe to run against your local dev DB only.
 *
 * Logins (the OTP sender is the dev STUB — it LOGS the 6-digit code to the `pnpm dev`
 * terminal). To log in: open /masuk, type the phone, click "Kirim kode", then read the
 * code from the dev-server terminal (a line: `stub OTP — dev login, type this code {code:'…'}`).
 *
 *   Customer       0812 1000 1000   (Bu Sari · PT Sawit Makmur Kaltim)
 *   Carrier A      0812 2000 2000   (Pak Dirga · CV Mitra Angkut Kaltim — VERIFIED)        → /dashboard
 *   Carrier B      0812 4000 4000   (Pak Anton · CV Khatulistiwa Logistik — VERIFIED)      → /dashboard (cascade target)
 *   New carrier    0812 3000 3000   (Pak Budi · CV Calon Ekspedisi Baru — SUBMITTED)       → /gabung waits for admin
 *   Admin          0811 0000 0001   (Ops Lintas — in ADMIN_PHONES)                         → /admin
 *
 *   Driver (no login): /supir/SUPIRJOKO  (active in-transit job) · /supir/SUPIRANDI · /supir/SUPIRBUDI
 *                      /supir/SUPIRRUDI  (Carrier B's driver)
 *
 * Seeded scenario (primary carrier = CV Mitra Angkut Kaltim):
 *   • Inbox      — an awaiting order with a PENDING offer → accept/assign in /dashboard.
 *                  DECLINE it and it CASCADES to Carrier B (CV Khatulistiwa) — log in as Carrier B to accept.
 *   • Active job — an in-transit order + shipment (driver Joko) + GPS tracking + a chat thread
 *                  with messages + a finished call (so chat/voice + the customer map have content).
 *   • Delivered  — a delivered, UNPAID order → run `pnpm sim:pay ord_demoDelivered` to simulate the
 *                  Stripe webhook → it settles + creates a payout (the one step the stub blocks).
 *   • Settled    — a delivered + paid order with a PENDING payout → admin disburses, carrier sees it.
 *   • Fleet      — trucks available / on_job / offline[for "Siap jalan"] / pending + a rate card.
 *   • Admin      — a separate SUBMITTED carrier (CV Calon) with a pending truck + driver to verify.
 *
 * To finish settlement on a delivered order (the stubbed payment step):
 *   pnpm sim:pay <orderId>      (= node --env-file=.env prisma/simulate-payment.cjs <orderId>)
 *   (requires the dev server running; it POSTs a correctly-signed Stripe webhook to it.)
 */
const { PrismaClient } = require('../src/generated/prisma');
const p = new PrismaClient();

const PH = { cus: '+6281210001000', car: '+6281220002000', car2: '+6281240004000', sub: '+6281230003000', adm: '+6281100000001' };
const DEMO_ORDER_IDS = ['ord_demoInbox', 'ord_demoTransit', 'ord_demoDelivered', 'ord_demoSettled'];

async function cleanup() {
  const DEMO_CARRIER_IDS = ['car_demoMitra', 'car_demoKhatu', 'car_demoCalon'];
  // Threads the app may also have created for demo orders (random ids) → delete by orderId; PLUS the
  // standing/group/system threads for demo carriers, which are NOT order-bound (orderId null) and so
  // need a carrierId sweep, else a re-seed collides on the fixed standing-thread id (thr_demoDrv).
  const threads = await p.thread.findMany({ where: { OR: [{ orderId: { in: DEMO_ORDER_IDS } }, { carrierId: { in: DEMO_CARRIER_IDS } }] }, select: { id: true } });
  const tids = threads.map((t) => t.id);
  if (tids.length) {
    await p.callLog.deleteMany({ where: { threadId: { in: tids } } });
    await p.message.deleteMany({ where: { threadId: { in: tids } } });
    await p.threadReadCursor.deleteMany({ where: { threadId: { in: tids } } });
    await p.thread.deleteMany({ where: { id: { in: tids } } });
  }
  await p.callLog.deleteMany({ where: { id: { startsWith: 'cal_demo' } } });
  await p.message.deleteMany({ where: { id: { startsWith: 'msg_demo' } } });
  await p.milestone.deleteMany({ where: { id: { startsWith: 'mst_demo' } } });
  await p.offerTruck.deleteMany({ where: { id: { startsWith: 'oft_demo' } } });
  await p.offer.deleteMany({ where: { orderId: { in: DEMO_ORDER_IDS } } });
  await p.shipment.deleteMany({ where: { id: { startsWith: 'shp_demo' } } });
  // ALSO match by invoiceId: `pnpm sim:pay` creates a payout with a RUNTIME id (pay_<random>) for a
  // demo invoice; with soft refs (no FK), a prefix-only wipe left it orphaned, and the re-seeded
  // 'issued' invoice then paired with that stale payout — an invariant-#4-violating demo state.
  await p.payout.deleteMany({ where: { OR: [{ id: { startsWith: 'pay_demo' } }, { invoiceId: { startsWith: 'inv_demo' } }] } });
  await p.invoice.deleteMany({ where: { id: { startsWith: 'inv_demo' } } });
  await p.reputationEvent.deleteMany({ where: { id: { startsWith: 'rep_demo' } } });
  await p.order.deleteMany({ where: { id: { in: DEMO_ORDER_IDS } } });
  await p.rateItem.deleteMany({ where: { id: { startsWith: 'rit_demo' } } });
  await p.carrierRateCard.deleteMany({ where: { id: { startsWith: 'rcd_demo' } } });
  await p.truck.deleteMany({ where: { id: { startsWith: 'trk_demo' } } });
  await p.driver.deleteMany({ where: { id: { startsWith: 'drv_demo' } } });
  for (const id of ['car_demoMitra', 'car_demoKhatu', 'car_demoCalon']) await p.carrier.deleteMany({ where: { id } });
  await p.customer.deleteMany({ where: { id: { startsWith: 'cus_demo' } } });
  await p.account.deleteMany({ where: { phone: { in: Object.values(PH) } } });
  await p.otpChallenge.deleteMany({ where: { phone: { in: Object.values(PH) } } });
  // tidy a stray orphan draft carrier left by an earlier /gabung visit (its account was removed)
  await p.carrier.deleteMany({ where: { id: 'car_g2emny9yvdne' } });
}

async function main() {
  await cleanup();
  const now = Date.now();
  const ago = (min) => new Date(now - min * 60000);
  const inMin = (min) => new Date(now + min * 60000);

  /* ---------- accounts (role + name set → login skips the "siapa kamu" step) ---------- */
  await p.account.createMany({
    data: [
      { id: 'acc_demoCus', phone: PH.cus, role: 'customer', name: 'Bu Sari', companyName: 'PT Sawit Makmur Kaltim' },
      { id: 'acc_demoCar', phone: PH.car, role: 'carrier', name: 'Pak Dirga', companyName: 'CV Mitra Angkut Kaltim' },
      { id: 'acc_demoCar2', phone: PH.car2, role: 'carrier', name: 'Pak Anton', companyName: 'CV Khatulistiwa Logistik' },
      { id: 'acc_demoSub', phone: PH.sub, role: 'carrier', name: 'Pak Budi', companyName: 'CV Calon Ekspedisi Baru' },
      { id: 'acc_demoAdm', phone: PH.adm, name: 'Ops Lintas' },
    ],
  });

  /* ---------- customer ---------- */
  await p.customer.create({ data: { id: 'cus_demoSawit', accountId: 'acc_demoCus', companyName: 'PT Sawit Makmur Kaltim', picName: 'Bu Sari', picPhone: PH.cus } });

  /* ---------- verified carrier A (CV Mitra) + fleet ---------- */
  const vTruck = (id, carrierId, type, maxTon, plate, state, currentShipmentId) => ({
    id, carrierId, type, maxTon, bakP: 9, bakL: 2.4, bakT: 2.5, kondisi: 'standar',
    plate, stnkNo: `STNK-${plate.replace(/\s/g, '')}`, stnkValidUntil: inMin(60 * 24 * 365), nomorRangka: `RANGKA${id}`,
    enginePhotoRef: `stub://engine/${id}`, stnkPhotoRef: `stub://stnk/${id}`,
    frontPhotoRef: `stub://front/${id}`, leftPhotoRef: `stub://left/${id}`, rightPhotoRef: `stub://right/${id}`, rearPhotoRef: `stub://rear/${id}`,
    kirNo: `KIR-${id}`, kirValidUntil: inMin(60 * 24 * 200), bodongRangkaMatchesStnk: true, bodongCheckedBy: 'acc_demoAdm', bodongCheckedAt: ago(60 * 24 * 19),
    verificationStatus: 'verified', state, currentShipmentId: currentShipmentId ?? null,
  });
  await p.carrier.create({
    data: {
      id: 'car_demoMitra', accountId: 'acc_demoCar', companyName: 'CV Mitra Angkut Kaltim', status: 'verified',
      npwp: '01.555.666.7-888.000', nib: '5556667778889', payoutBankName: 'BCA', payoutBankAcctNo: '1122334455',
      payoutBankAcctName: 'CV Mitra Angkut Kaltim', picName: 'Pak Dirga', picPhone: PH.car, reputationScore: 88, verifiedAt: ago(60 * 24 * 20),
    },
  });
  await p.truck.createMany({
    data: [
      vTruck('trk_demoM1', 'car_demoMitra', 'lowbed', 30, 'KT 8801 BA', 'available'),
      vTruck('trk_demoM2', 'car_demoMitra', 'tronton', 25, 'KT 8802 BA', 'available'),
      vTruck('trk_demoM3', 'car_demoMitra', 'lowbed', 30, 'KT 8803 BA', 'on_job', 'shp_demoTransit'),
      vTruck('trk_demoM4', 'car_demoMitra', 'fuso', 15, 'KT 8804 BA', 'offline'), // tap "Siap jalan" to bring online
      vTruck('trk_demoM5', 'car_demoMitra', 'dump', 20, 'KT 8805 BA', 'pending'), // held by the pending inbox offer
    ],
  });
  await p.driver.createMany({
    data: [
      { id: 'drv_demoJ', carrierId: 'car_demoMitra', name: 'Supir Joko', phone: '+628120009001', ktpNo: '6471010101010001', simType: 'B2 Umum', penanggungJawabName: 'Pak Dirga', defaultTruckId: 'trk_demoM3', joinCode: 'SUPIRJOKO', verificationStatus: 'verified' },
      { id: 'drv_demoA', carrierId: 'car_demoMitra', name: 'Supir Andi', phone: '+628120009002', ktpNo: '6471010101010002', simType: 'B2 Umum', penanggungJawabName: 'Pak Dirga', defaultTruckId: 'trk_demoM2', joinCode: 'SUPIRANDI', verificationStatus: 'verified' },
      { id: 'drv_demoB', carrierId: 'car_demoMitra', name: 'Supir Budi', phone: '+628120009003', ktpNo: '6471010101010003', simType: 'B2 Umum', penanggungJawabName: 'Pak Dirga', joinCode: 'SUPIRBUDI', verificationStatus: 'verified' },
    ],
  });
  // Flat price per (class, lane) — routeKey = laneKey(originKabId, destKabId) = "<origin>__<dest>"
  // (kab ids are already lowercase). The demo default lane is Balikpapan → Samarinda.
  const BPN_SMD = 'kaltim-balikpapan__kaltim-samarinda';
  await p.carrierRateCard.create({ data: { id: 'rcd_demoMitra', carrierId: 'car_demoMitra' } });
  await p.rateItem.createMany({
    data: [
      { id: 'rit_demoM1', rateCardId: 'rcd_demoMitra', cls: 'lowbed', routeKey: BPN_SMD, amountIDR: 6500000n, basis: 'flat', rawSource: 'Lowbed Balikpapan–Samarinda 6,5 juta' },
      { id: 'rit_demoM2', rateCardId: 'rcd_demoMitra', cls: 'tronton', routeKey: BPN_SMD, amountIDR: 4500000n, basis: 'flat', rawSource: 'Tronton Balikpapan–Samarinda 4,5 juta' },
    ],
  });

  /* ---------- verified carrier B (CV Khatulistiwa) — the CASCADE target ---------- */
  await p.carrier.create({
    data: {
      id: 'car_demoKhatu', accountId: 'acc_demoCar2', companyName: 'CV Khatulistiwa Logistik', status: 'verified',
      npwp: '03.777.888.9-000.000', nib: '7778889990001', payoutBankName: 'BNI', payoutBankAcctNo: '6677889900',
      payoutBankAcctName: 'CV Khatulistiwa Logistik', picName: 'Pak Anton', picPhone: PH.car2, reputationScore: 81, verifiedAt: ago(60 * 24 * 12),
    },
  });
  await p.truck.createMany({
    data: [
      vTruck('trk_demoK1', 'car_demoKhatu', 'lowbed', 30, 'KT 7701 KH', 'available'), // matches the inbox order → catches the cascade
      vTruck('trk_demoK2', 'car_demoKhatu', 'tronton', 25, 'KT 7702 KH', 'available'),
    ],
  });
  await p.driver.create({ data: { id: 'drv_demoK', carrierId: 'car_demoKhatu', name: 'Supir Rudi', phone: '+628120009004', ktpNo: '6471010101010004', simType: 'B2 Umum', penanggungJawabName: 'Pak Anton', joinCode: 'SUPIRRUDI', verificationStatus: 'verified' } });
  await p.carrierRateCard.create({ data: { id: 'rcd_demoKhatu', carrierId: 'car_demoKhatu' } });
  await p.rateItem.create({ data: { id: 'rit_demoK1', rateCardId: 'rcd_demoKhatu', cls: 'lowbed', routeKey: BPN_SMD, amountIDR: 6000000n, basis: 'flat', rawSource: 'Lowbed Balikpapan–Samarinda 6 juta' } });

  /* ---------- ORDER 1: awaiting acceptance + a pending offer (carrier inbox hinge; cascades on decline) ---------- */
  await p.order.create({
    data: {
      id: 'ord_demoInbox', customerId: 'cus_demoSawit', state: 'awaiting_acceptance',
      originKota: 'Balikpapan', originLat: -1.265, originLng: 116.831, destKota: 'Bontang', destLat: 0.132, destLng: 117.479,
      pickupLat: -1.27, pickupLng: 116.83, pickupNote: 'Gudang pelabuhan, pos 2', dropoffLat: 0.13, dropoffLng: 117.48, dropoffNote: 'Pabrik PKT gerbang utama',
      distanceKm: 95, cargoDesc: 'Pipa baja 12m', cargoMode: 'unit', truckClass: 'lowbed', weightTon: 18, trucksNeeded: 1,
      cargoItems: { mode: 'unit', items: [{ jenis: 'Pipa baja', qty: 6, weightKg: 3000, p: 1200, l: 60, t: 60 }] },
      etaMinDays: 1, etaMaxDays: 2, shipDate: new Date(now), allInPrice: 5500000n,
    },
  });
  await p.offer.create({ data: { id: 'ofr_demoInbox', orderId: 'ord_demoInbox', carrierId: 'car_demoMitra', rank: 0, truckId: 'trk_demoM5', state: 'pending', countdownStartedAt: new Date(now), countdownExpiresAt: inMin(30) } });
  await p.offerTruck.create({ data: { id: 'oft_demoInbox', offerId: 'ofr_demoInbox', truckId: 'trk_demoM5' } });

  /* ---------- ORDER 2: in transit (active job + tracking + chat/voice) ---------- */
  await p.order.create({
    data: {
      id: 'ord_demoTransit', customerId: 'cus_demoSawit', chosenCarrierId: 'car_demoMitra', state: 'in_transit',
      originKota: 'Balikpapan', originLat: -1.265, originLng: 116.831, destKota: 'Samarinda', destLat: -0.502, destLng: 117.153,
      pickupLat: -1.27, pickupLng: 116.83, pickupNote: 'Yard alat berat, dekat pos timbang', dropoffLat: -0.5, dropoffLng: 117.15, dropoffNote: 'Site tambang KM 12',
      distanceKm: 120, cargoDesc: 'Excavator PC200', cargoMode: 'unit', truckClass: 'lowbed', weightTon: 20, trucksNeeded: 1,
      cargoItems: { mode: 'unit', items: [{ jenis: 'Excavator', qty: 1, weightKg: 20000, p: 600, l: 280, t: 300 }] },
      etaMinDays: 1, etaMaxDays: 2, shipDate: ago(60 * 6), allInPrice: 6500000n,
    },
  });
  await p.shipment.create({ data: { id: 'shp_demoTransit', orderId: 'ord_demoTransit', carrierId: 'car_demoMitra', truckId: 'trk_demoM3', driverId: 'drv_demoJ', state: 'in_transit', weighbridgeInTonnage: 20.4, weighbridgeInAt: ago(60 * 5) } });
  await p.milestone.createMany({
    data: [
      { id: 'mst_demoT1', shipmentId: 'shp_demoTransit', type: 'gps_ping', lat: -1.10, lng: 116.95, recordedAt: ago(180) },
      { id: 'mst_demoT2', shipmentId: 'shp_demoTransit', type: 'town_anchor', lat: -0.95, lng: 117.0, recordedAt: ago(90) },
      { id: 'mst_demoT3', shipmentId: 'shp_demoTransit', type: 'gps_ping', lat: -0.70, lng: 117.1, recordedAt: ago(25) },
    ],
  });
  // STANDING driver↔ekspedisi thread (D-SUPIR-2) — keyed by (carrierId, driverId), NOT the shipment;
  // it survives idle/delivered. (The per-shipment carrier_driver kind is retired by the supir-chat fold.)
  await p.thread.create({ data: { id: 'thr_demoDrv', kind: 'driver_standing', carrierId: 'car_demoMitra', driverId: 'drv_demoJ' } });
  await p.message.createMany({
    data: [
      { id: 'msg_demo1', threadId: 'thr_demoDrv', senderRole: 'driver', senderName: 'Supir Joko', senderDriverId: 'drv_demoJ', body: 'Pak, sudah di gerbang pos 2.', sentAt: ago(120) },
      { id: 'msg_demo2', threadId: 'thr_demoDrv', senderRole: 'carrier', senderName: 'CV Mitra Angkut Kaltim', body: 'Oke, masuk lewat kanan ya.', sentAt: ago(118) },
    ],
  });
  await p.callLog.create({ data: { id: 'cal_demo1', threadId: 'thr_demoDrv', kind: 'driver_standing', channel: 'thr_demoDrv', state: 'ended', callerRole: 'carrier', callerName: 'CV Mitra Angkut Kaltim', calleeRole: 'driver', calleeName: 'Supir Joko', answeredAt: ago(115), endedAt: ago(113), durationSec: 132 } });

  /* ---------- ORDER 3: delivered + UNPAID → run `pnpm sim:pay ord_demoDelivered` to settle ---------- */
  await p.order.create({
    data: {
      id: 'ord_demoDelivered', customerId: 'cus_demoSawit', chosenCarrierId: 'car_demoMitra', state: 'delivered',
      originKota: 'Balikpapan', originLat: -1.265, originLng: 116.831, destKota: 'Tarakan', destLat: 3.316, destLng: 117.591,
      distanceKm: 520, cargoDesc: 'Pipa HDPE', cargoMode: 'unit', truckClass: 'tronton', weightTon: 14, trucksNeeded: 1,
      etaMinDays: 2, etaMaxDays: 3, shipDate: ago(60 * 24 * 2), allInPrice: 8000000n,
    },
  });
  await p.shipment.create({ data: { id: 'shp_demoDelivered', orderId: 'ord_demoDelivered', carrierId: 'car_demoMitra', truckId: 'trk_demoM1', driverId: 'drv_demoB', state: 'delivered', podAt: ago(60 * 3), podPhotoRef: 'stub://pod/demo-delivered' } });
  await p.invoice.create({ data: { id: 'inv_demoDelivered', orderId: 'ord_demoDelivered', customerId: 'cus_demoSawit', amount: 8000000n, commissionAmount: 640000n, carrierPayoutAmount: 7360000n, state: 'issued', paymentProviderRef: 'stripe_stub_deliv', collectPaymentRef: 'stripe_test_deliv' } });

  /* ---------- ORDER 4: delivered + PAID → a PENDING payout (admin disburse + carrier payout view) ---------- */
  await p.order.create({
    data: {
      id: 'ord_demoSettled', customerId: 'cus_demoSawit', chosenCarrierId: 'car_demoMitra', state: 'settled',
      originKota: 'Balikpapan', originLat: -1.265, originLng: 116.831, destKota: 'Banjarmasin', destLat: -3.317, destLng: 114.59,
      distanceKm: 380, cargoDesc: 'Genset 500 kVA', cargoMode: 'unit', truckClass: 'tronton', weightTon: 12, trucksNeeded: 1,
      etaMinDays: 2, etaMaxDays: 3, shipDate: ago(60 * 24 * 4), allInPrice: 12000000n,
    },
  });
  await p.shipment.create({ data: { id: 'shp_demoSettled', orderId: 'ord_demoSettled', carrierId: 'car_demoMitra', truckId: 'trk_demoM2', driverId: 'drv_demoA', state: 'delivered', podAt: ago(60 * 24 * 2), podPhotoRef: 'stub://pod/demo' } });
  await p.invoice.create({ data: { id: 'inv_demoSettled', orderId: 'ord_demoSettled', customerId: 'cus_demoSawit', amount: 12000000n, commissionAmount: 960000n, carrierPayoutAmount: 11040000n, state: 'customer_paid', paymentProviderRef: 'stripe_stub_demo', collectPaymentRef: 'stripe_test_demo', paidAt: ago(60 * 24 * 2) } });
  await p.payout.create({ data: { id: 'pay_demoSettled', invoiceId: 'inv_demoSettled', carrierId: 'car_demoMitra', amount: 11040000n, state: 'pending' } });
  await p.reputationEvent.createMany({
    data: [
      { id: 'rep_demoR1', carrierId: 'car_demoMitra', orderId: 'ord_demoSettled', type: 'on_time', delta: 2, createdAt: ago(60 * 24 * 2) },
      { id: 'rep_demoR2', carrierId: 'car_demoMitra', orderId: 'ord_demoSettled', type: 'milestones_complete', delta: 1, createdAt: ago(60 * 24 * 2) },
    ],
  });

  /* ---------- SUBMITTED carrier for the admin verification queue (loginable as the "new carrier") ---------- */
  await p.carrier.create({
    data: {
      id: 'car_demoCalon', accountId: 'acc_demoSub', companyName: 'CV Calon Ekspedisi Baru', status: 'submitted',
      npwp: '02.111.222.3-444.000', nib: '1112223334445', payoutBankName: 'Mandiri', payoutBankAcctNo: '9988776655',
      payoutBankAcctName: 'CV Calon Ekspedisi Baru', picName: 'Pak Budi', picPhone: PH.sub, submittedAt: ago(60 * 2),
    },
  });
  await p.truck.create({ data: { id: 'trk_demoC1', carrierId: 'car_demoCalon', type: 'tronton', maxTon: 25, plate: 'KT 1234 CB', stnkNo: 'STNK-KT1234CB', stnkValidUntil: inMin(60 * 24 * 365), nomorRangka: 'RANGKACALON1', enginePhotoRef: 'stub://engine/demo', stnkPhotoRef: 'stub://stnk/demo', frontPhotoRef: 'stub://front/demo', leftPhotoRef: 'stub://left/demo', rightPhotoRef: 'stub://right/demo', rearPhotoRef: 'stub://rear/demo', kirNo: 'KIR-CALON1', kirValidUntil: inMin(60 * 24 * 180), verificationStatus: 'pending' } });
  await p.driver.create({ data: { id: 'drv_demoC', carrierId: 'car_demoCalon', name: 'Supir Calon', phone: '+628120009100', ktpNo: '6471010101019999', simType: 'B2 Umum', ktpPhotoRef: 'stub://ktp/demo', simPhotoRef: 'stub://sim/demo', penanggungJawabName: 'Pak Budi', joinCode: 'SUPIRCALON', verificationStatus: 'pending' } });

  console.log('✓ Demo seed complete.\n');
  console.log('Logins (read the 6-digit code from your `pnpm dev` terminal after "Kirim kode"):');
  console.log('  Customer     0812 1000 1000   → books / tracks / pays / chats / calls');
  console.log('  Carrier A    0812 2000 2000   → /dashboard (inbox, fleet, active job, payout, chat+call)  [VERIFIED]');
  console.log('  Carrier B    0812 4000 4000   → /dashboard — CASCADE target if Carrier A declines        [VERIFIED]');
  console.log('  New carrier  0812 3000 3000   → /gabung (waiting for admin to verify)                     [SUBMITTED]');
  console.log('  Admin        0811 0000 0001   → /admin (verify CV Calon, disburse the payout)');
  console.log('  Driver (no login):  /supir/SUPIRJOKO (active) · SUPIRANDI · SUPIRBUDI · SUPIRRUDI (Carrier B)');
  console.log('\nFinish settlement on a delivered order (the stubbed payment step):');
  console.log('  pnpm sim:pay ord_demoDelivered      → simulates the Stripe webhook → settles + creates a payout');
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => { await p.$disconnect(); });
