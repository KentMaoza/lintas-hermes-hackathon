/**
 * Dev-only: seed ONE verified carrier + truck + driver (with a known join code) +
 * customer + order + an active shipment, so the no-login driver view (/supir/<code>)
 * shows a real job instead of the "kode tidak berlaku" empty state.
 * Run: npx tsx --env-file=.env scripts/seed-driver-demo.mts   (from app/)
 * Join code: DEMOSUPIR1  →  http://localhost:3000/supir/DEMOSUPIR1
 */
import { PrismaClient } from '../src/generated/prisma/index.js';
const prisma = new PrismaClient();

const TAG = 'demo';
const carrierId = `car_${TAG}1`;
const truckId = `trk_${TAG}1`;
const driverId = `drv_${TAG}1`;
const customerId = `cus_${TAG}1`;
const orderId = `ord_${TAG}1`;
const shipmentId = `shp_${TAG}1`;
const JOIN = 'DEMOSUPIR1';

// clean any prior demo rows (idempotent)
await prisma.milestone.deleteMany({ where: { shipmentId } });
await prisma.shipment.deleteMany({ where: { id: shipmentId } });
await prisma.order.deleteMany({ where: { id: orderId } });
await prisma.truck.deleteMany({ where: { id: truckId } });
await prisma.driver.deleteMany({ where: { id: driverId } });
await prisma.carrier.deleteMany({ where: { id: carrierId } });
await prisma.customer.deleteMany({ where: { id: customerId } });

await prisma.carrier.create({ data: { id: carrierId, companyName: 'PT Borneo Angkut Jaya', status: 'verified', picName: 'Pak Dis', picPhone: '+6281100002222' } });
await prisma.truck.create({ data: { id: truckId, carrierId, type: 'lowbed', maxTon: 45, plate: 'KT 8123 AB', verificationStatus: 'verified', state: 'on_job', currentShipmentId: shipmentId } });
await prisma.driver.create({ data: { id: driverId, carrierId, name: 'Budi Santoso', phone: '+6281277778888', verificationStatus: 'verified', joinCode: JOIN } });
await prisma.customer.create({ data: { id: customerId, companyName: 'Pabrik Sawit Kariangau', picName: 'Bu Sari', picPhone: '+6289912340000' } });
await prisma.order.create({
  data: {
    id: orderId, customerId, originKota: 'Balikpapan', originLat: -1.27, originLng: 116.8,
    destKota: 'Samarinda', destLat: -0.5, destLng: 117.15, routeType: 'land', distanceKm: 115,
    cargoDesc: 'Excavator Komatsu PC200', cargoMode: 'unit', truckClass: 'lowbed', weightTon: 20,
    etaMinDays: 1, etaMaxDays: 2, state: 'dispatched',
    pickupLat: -1.268, pickupLng: 116.831, pickupNote: 'Gudang B, sebelah pos satpam, Kawasan Industri Kariangau',
    dropoffNote: 'Proyek jalan tol KM 13, tanya mandor Pak Anto',
  },
});
await prisma.shipment.create({ data: { id: shipmentId, orderId, carrierId, truckId, driverId, state: 'assigned' } });

console.log(`seeded. driver view → http://localhost:3000/supir/${JOIN}`);
await prisma.$disconnect();
