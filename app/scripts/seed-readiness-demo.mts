/**
 * Dev-only: seed a verified carrier LINKED to a login account + trucks in several readiness
 * states, so /dashboard shows the Phase READINESS "Armada kamu" section for a real session.
 * Login phone: +6281200000099 (OTP code is logged by the dev stub).
 * Run: npx tsx --env-file=.env scripts/seed-readiness-demo.mts   (from app/)
 * Cleanup: npx tsx --env-file=.env scripts/seed-readiness-demo.mts --clean
 */
import { PrismaClient } from '../src/generated/prisma/index.js';
const prisma = new PrismaClient();

const PHONE = '+6281200000099';
const accId = 'acc_rdydemo';
const carrierId = 'car_rdydemo';
const ids = ['trk_rdydemo_off', 'trk_rdydemo_av', 'trk_rdydemo_rest'];

await prisma.truckReadinessEvent.deleteMany({ where: { carrierId } });
await prisma.truck.deleteMany({ where: { carrierId } });
await prisma.carrier.deleteMany({ where: { id: carrierId } });
await prisma.account.deleteMany({ where: { id: accId } });

if (process.argv.includes('--clean')) {
  console.log('readiness demo cleaned.');
  await prisma.$disconnect();
} else {
  await prisma.account.create({ data: { id: accId, phone: PHONE, role: 'carrier', name: 'Pak Readiness', companyName: 'CV Armada Kaltim' } });
  await prisma.carrier.create({ data: { id: carrierId, accountId: accId, status: 'verified', companyName: 'CV Armada Kaltim', picName: 'Pak Readiness', picPhone: PHONE } });
  await prisma.truck.create({ data: { id: ids[0], carrierId, type: 'lowbed', maxTon: 45, plate: 'KT 1 OFF', verificationStatus: 'verified', state: 'offline' } });
  await prisma.truck.create({ data: { id: ids[1], carrierId, type: 'tronton', maxTon: 25, plate: 'KT 2 AV', verificationStatus: 'verified', state: 'available' } });
  await prisma.truck.create({ data: { id: ids[2], carrierId, type: 'dump', maxTon: 20, plate: 'KT 3 REST', verificationStatus: 'verified', state: 'offline', unavailableReason: 'servis', unavailableUntil: new Date(Date.now() + 86400000) } });
  console.log(`seeded. login → /masuk with ${PHONE} (OTP code is in the dev log), then /dashboard`);
  await prisma.$disconnect();
}
