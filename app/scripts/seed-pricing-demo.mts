/**
 * Dev-only: a verified carrier (linked + an AVAILABLE verified lowbed) + a customer account,
 * so /dashboard shows the Harga panel and /kirim sourcing shows the carrier's authored price.
 * Carrier login: +6281200000099 · Customer login: +6281200000077 (OTP in the dev log).
 * Run: npx tsx --env-file=.env scripts/seed-pricing-demo.mts   ( --clean to remove )
 */
import { PrismaClient } from '../src/generated/prisma/index.js';
const prisma = new PrismaClient();

const carrierId = 'car_p1demo';
const truckId = 'trk_p1demo';
const accId = 'acc_p1demo';
const custAcc = 'acc_p1cust';

async function clean() {
  const cards = await prisma.carrierRateCard.findMany({ where: { carrierId }, select: { id: true } });
  if (cards.length) await prisma.rateItem.deleteMany({ where: { rateCardId: { in: cards.map((c) => c.id) } } });
  await prisma.carrierRateCard.deleteMany({ where: { carrierId } });
  await prisma.truck.deleteMany({ where: { carrierId } });
  await prisma.carrier.deleteMany({ where: { id: carrierId } });
  await prisma.account.deleteMany({ where: { id: { in: [accId, custAcc] } } });
}

await clean();
if (process.argv.includes('--clean')) {
  console.log('pricing demo cleaned.');
  await prisma.$disconnect();
} else {
  await prisma.account.create({ data: { id: accId, phone: '+6281200000099', role: 'carrier', name: 'Pak Harga', companyName: 'CV Tarif Kaltim' } });
  await prisma.carrier.create({ data: { id: carrierId, accountId: accId, status: 'verified', companyName: 'CV Tarif Kaltim', picName: 'Pak Harga', picPhone: '+6281200000099' } });
  await prisma.truck.create({ data: { id: truckId, carrierId, type: 'lowbed', maxTon: 45, plate: 'KT 9 TARIF', verificationStatus: 'verified', state: 'available' } });
  await prisma.account.create({ data: { id: custAcc, phone: '+6281200000077', role: 'customer', name: 'Bu Pabrik', companyName: 'PT Muatan Jaya' } });
  console.log('seeded. carrier +6281200000099 → /dashboard Harga; customer +6281200000077 → /kirim');
  await prisma.$disconnect();
}
