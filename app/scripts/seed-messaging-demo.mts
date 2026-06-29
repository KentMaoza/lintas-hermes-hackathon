/**
 * Dev-only: a verified carrier (linked + an active shipment) + driver (join code) + customer +
 * a dispatched order, so the M10 chats work end-to-end. Carrier login: +6281200000099.
 * Driver: /supir/MSGSUPIR1. Run: npx tsx --env-file=.env scripts/seed-messaging-demo.mts ( --clean )
 */
import { PrismaClient } from '../src/generated/prisma/index.js';
const prisma = new PrismaClient();

const carrierId = 'car_msgdemo', truckId = 'trk_msgdemo', driverId = 'drv_msgdemo';
const accId = 'acc_msgdemo', custId = 'cus_msgdemo', custAcc = 'acc_msgcust';
const orderId = 'ord_msgdemo', shipmentId = 'shp_msgdemo', JOIN = 'MSGSUPIR1';

async function clean() {
  const threads = await prisma.thread.findMany({ where: { orderId }, select: { id: true } });
  if (threads.length) await prisma.message.deleteMany({ where: { threadId: { in: threads.map((t) => t.id) } } });
  await prisma.thread.deleteMany({ where: { orderId } });
  await prisma.shipment.deleteMany({ where: { id: shipmentId } });
  await prisma.order.deleteMany({ where: { id: orderId } });
  await prisma.truck.deleteMany({ where: { carrierId } });
  await prisma.driver.deleteMany({ where: { carrierId } });
  await prisma.carrier.deleteMany({ where: { id: carrierId } });
  await prisma.customer.deleteMany({ where: { id: custId } });
  await prisma.account.deleteMany({ where: { id: { in: [accId, custAcc] } } });
}

await clean();
if (process.argv.includes('--clean')) { console.log('messaging demo cleaned.'); await prisma.$disconnect(); }
else {
  await prisma.account.create({ data: { id: accId, phone: '+6281200000099', role: 'carrier', name: 'Pak Dis', companyName: 'CV Pesan Kaltim' } });
  await prisma.carrier.create({ data: { id: carrierId, accountId: accId, status: 'verified', companyName: 'CV Pesan Kaltim', picName: 'Pak Dis', picPhone: '+6281100002222' } });
  await prisma.truck.create({ data: { id: truckId, carrierId, type: 'lowbed', maxTon: 45, plate: 'KT 8 MSG', verificationStatus: 'verified', state: 'on_job', currentShipmentId: shipmentId } });
  await prisma.driver.create({ data: { id: driverId, carrierId, name: 'Budi Santoso', phone: '+6281277778888', verificationStatus: 'verified', joinCode: JOIN } });
  await prisma.account.create({ data: { id: custAcc, phone: '+6281200000077', role: 'customer', name: 'Bu Sari', companyName: 'PT Pabrik Sawit' } });
  await prisma.customer.create({ data: { id: custId, accountId: custAcc, companyName: 'PT Pabrik Sawit', picName: 'Bu Sari', picPhone: '+6289912340000' } });
  await prisma.order.create({ data: { id: orderId, customerId: custId, chosenCarrierId: carrierId, originKota: 'Balikpapan', destKota: 'Samarinda', distanceKm: 115, truckClass: 'lowbed', weightTon: 20, cargoDesc: 'Excavator', state: 'dispatched' } });
  await prisma.shipment.create({ data: { id: shipmentId, orderId, carrierId, truckId, driverId, state: 'in_transit' } });
  console.log(`seeded. carrier +6281200000099 → /dashboard chats; driver → /supir/${JOIN}; customer +6281200000077 → /kirim/${orderId}`);
  await prisma.$disconnect();
}
