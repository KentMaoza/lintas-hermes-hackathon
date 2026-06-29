import { prisma } from '@/lib/db';
import type { Shipment } from '@/generated/prisma';

/**
 * One place that answers "may this actor act on this shipment?" — the no-login
 * driver (bearer join code) and the dispatcher (session carrier). Previously this
 * check was copy-pasted across execution-repo, tracking-repo, and dispatch-repo
 * (review #9); centralizing it means a future tightening (join-code expiry /
 * revocation, carrier suspension) changes one place, not four.
 *
 * Each returns the Shipment row (so the caller can also read its state without a
 * second query) or null when the actor doesn't own it.
 */

/** The shipment if this join code's driver owns it, else null. */
export async function driverShipment(joinCode: string, shipmentId: string): Promise<Shipment | null> {
  const code = joinCode.trim();
  if (!code) return null;
  const driver = await prisma.driver.findUnique({ where: { joinCode: code }, select: { id: true } });
  if (!driver) return null;
  const shp = await prisma.shipment.findUnique({ where: { id: shipmentId } });
  return shp && shp.driverId === driver.id ? shp : null;
}

/** The shipment if it belongs to this carrier, else null. */
export async function carrierShipment(carrierId: string, shipmentId: string): Promise<Shipment | null> {
  const shp = await prisma.shipment.findUnique({ where: { id: shipmentId } });
  return shp && shp.carrierId === carrierId ? shp : null;
}

export async function driverOwnsShipment(joinCode: string, shipmentId: string): Promise<boolean> {
  return Boolean(await driverShipment(joinCode, shipmentId));
}
export async function carrierOwnsShipment(carrierId: string, shipmentId: string): Promise<boolean> {
  return Boolean(await carrierShipment(carrierId, shipmentId));
}
