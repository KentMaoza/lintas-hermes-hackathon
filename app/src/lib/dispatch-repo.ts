import { prisma } from '@/lib/db';
import { generateJoinCode } from '@/lib/onboarding';
import { throttleJoinCodeLookup } from '@/lib/join-throttle';
import { isUniqueViolation } from '@/lib/prisma-errors';
import { ACTIVE_SHIPMENT_STATES, buildDriverJobMessage, driverJoinUrl } from '@/lib/dispatch';
import { carrierShipment } from '@/lib/shipment-auth';
import { whatsapp } from '@/vendors';
import { logger } from '@/lib/log';

const dlog = logger('dispatch');

/**
 * Dispatch + driver (M4) — DB reads + mutations + the WhatsApp relay.
 *
 * Three surfaces feed off this:
 *   • the no-login driver view (`getDriverJobView`, by join code),
 *   • the dispatcher's active-jobs board (`listActiveJobsForCarrier`),
 *   • join-code lifecycle (regenerate = revoke-and-reissue, revoke = disable).
 *
 * All carrier-scoped mutations re-check ownership against the acting carrier — a
 * dispatcher can never touch another carrier's driver. No truck/order state moves
 * here (assignment already happened in M3; execution is M5).
 */

function appBaseUrl(): string | null {
  return process.env.APP_BASE_URL || null;
}

/* ----------------------------------------------------- no-login driver view */

export interface DriverJobView {
  driverName: string | null;
  carrierName: string;
  carrierPhone: string | null; // dispatcher contact (NOT the customer's — 1.7)
  jobs: {
    shipmentId: string;
    state: string;
    originKota: string | null;
    destKota: string | null;
    cargoDesc: string | null;
    weightTon: number | null;
    truckType: string | null;
    truckPlate: string | null;
    // Precise pickup / drop-off (so the driver reaches the exact gate). A location only —
    // never the customer's contact (disintermediation, 1.7).
    pickupNote: string | null;
    pickupLat: number | null;
    pickupLng: number | null;
    dropoffNote: string | null;
    dropoffLat: number | null;
    dropoffLng: number | null;
  }[];
}

/**
 * Resolve the no-login driver view by join code. Returns null when the code is
 * unknown or revoked (joinCode set to null) — the page renders a friendly
 * "code tidak berlaku" instead. Shows only the driver's active jobs + the
 * dispatcher contact; the customer's PIC phone is never included.
 */
export async function getDriverJobView(
  joinCode: string,
  // Request-scoped callers (the /supir page + resolveJoinCode) pass the client IP to opt into the
  // P3 per-IP/per-code lookup throttle. Omitted by non-request callers (tests) → no throttling.
  throttle?: { ip: string | null } | null,
): Promise<DriverJobView | null> {
  const code = joinCode.trim();
  if (!code) return null;
  // Rate-limited → behave EXACTLY like an unknown code (no distinct signal to a brute-forcer).
  if (throttle && throttleJoinCodeLookup(throttle.ip, code)) return null;
  const driver = await prisma.driver.findUnique({ where: { joinCode: code } });
  if (!driver) return null;
  const carrier = await prisma.carrier.findUnique({ where: { id: driver.carrierId } });
  if (!carrier) return null;

  const shipments = await prisma.shipment.findMany({
    where: { driverId: driver.id, state: { in: [...ACTIVE_SHIPMENT_STATES] } },
    orderBy: { createdAt: 'desc' },
  });
  const orderIds = [...new Set(shipments.map((s) => s.orderId))];
  const truckIds = [...new Set(shipments.map((s) => s.truckId))];
  const [orders, trucks] = await Promise.all([
    orderIds.length ? prisma.order.findMany({ where: { id: { in: orderIds } } }) : Promise.resolve([]),
    truckIds.length ? prisma.truck.findMany({ where: { id: { in: truckIds } } }) : Promise.resolve([]),
  ]);
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const truckById = new Map(trucks.map((t) => [t.id, t]));

  return {
    driverName: driver.name,
    carrierName: carrier.companyName,
    carrierPhone: carrier.picPhone,
    jobs: shipments.map((s) => {
      const o = orderById.get(s.orderId);
      const t = truckById.get(s.truckId);
      return {
        shipmentId: s.id,
        state: s.state,
        originKota: o?.originKota ?? null,
        destKota: o?.destKota ?? null,
        cargoDesc: o?.cargoDesc ?? null,
        weightTon: o?.weightTon ?? null,
        truckType: t?.type ?? null,
        truckPlate: t?.plate ?? null,
        pickupNote: o?.pickupNote ?? null,
        pickupLat: o?.pickupLat ?? null,
        pickupLng: o?.pickupLng ?? null,
        dropoffNote: o?.dropoffNote ?? null,
        dropoffLat: o?.dropoffLat ?? null,
        dropoffLng: o?.dropoffLng ?? null,
      };
    }),
  };
}

/* ------------------------------------------------------ dispatcher job board */

export interface ActiveJob {
  shipmentId: string;
  state: string;
  driverId: string;
  driverName: string;
  driverJoinCode: string | null;
  driverPhone: string | null;
  truckType: string | null;
  truckPlate: string | null;
  originKota: string | null;
  destKota: string | null;
  cargoDesc: string | null;
  weightTon: number | null;
  // Timing fields the M8 check-in agent needs to assess health — exposed here so the
  // dashboard can flag anomalies WITHOUT re-fetching the shipments + orders this read
  // already loaded (Wave 3: fold the dashboard's redundant re-fetch). Server-only.
  carrierId: string;
  orderId: string;
  assignedAt: Date; // shipment.createdAt (the not-loaded clock's fallback start)
  loadedAt: Date | null; // shipment.weighbridgeInAt (transit start)
  shipDate: Date | null; // order.shipDate (the not-loaded clock's start when future-dated)
  etaMaxDays: number | null; // order.etaMaxDays (the overdue threshold)
}

/** A carrier's active jobs (assigned/loading/in_transit) — the dispatch board. */
export async function listActiveJobsForCarrier(carrierId: string): Promise<ActiveJob[]> {
  const shipments = await prisma.shipment.findMany({
    where: { carrierId, state: { in: [...ACTIVE_SHIPMENT_STATES] } },
    orderBy: { createdAt: 'desc' },
  });
  if (shipments.length === 0) return [];
  const driverIds = [...new Set(shipments.map((s) => s.driverId))];
  const truckIds = [...new Set(shipments.map((s) => s.truckId))];
  const orderIds = [...new Set(shipments.map((s) => s.orderId))];
  const [drivers, trucks, orders] = await Promise.all([
    prisma.driver.findMany({ where: { id: { in: driverIds } } }),
    prisma.truck.findMany({ where: { id: { in: truckIds } } }),
    prisma.order.findMany({ where: { id: { in: orderIds } } }),
  ]);
  const dById = new Map(drivers.map((d) => [d.id, d]));
  const tById = new Map(trucks.map((t) => [t.id, t]));
  const oById = new Map(orders.map((o) => [o.id, o]));
  return shipments.map((s) => {
    const d = dById.get(s.driverId);
    const t = tById.get(s.truckId);
    const o = oById.get(s.orderId);
    return {
      shipmentId: s.id,
      state: s.state,
      driverId: s.driverId,
      driverName: d?.name ?? '—',
      driverJoinCode: d?.joinCode ?? null,
      driverPhone: d?.phone ?? null,
      truckType: t?.type ?? null,
      truckPlate: t?.plate ?? null,
      originKota: o?.originKota ?? null,
      destKota: o?.destKota ?? null,
      cargoDesc: o?.cargoDesc ?? null,
      weightTon: o?.weightTon ?? null,
      carrierId: s.carrierId,
      orderId: s.orderId,
      assignedAt: s.createdAt,
      loadedAt: s.weighbridgeInAt,
      shipDate: o?.shipDate ?? null,
      etaMaxDays: o?.etaMaxDays ?? null,
    };
  });
}

/* --------------------------------------------------- join-code lifecycle */

/**
 * Regenerate a driver's join code: invalidates the old link and issues a new one
 * ("revocable" — DATA-MODEL). Auth-scoped: the driver must belong to `carrierId`.
 * Retries on the rare unique collision. Returns the new code.
 */
export async function regenerateDriverJoinCode(carrierId: string, driverId: string): Promise<string> {
  const driver = await prisma.driver.findUnique({ where: { id: driverId } });
  if (!driver || driver.carrierId !== carrierId) throw new Error('driver_not_found');
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateJoinCode();
    try {
      await prisma.driver.update({ where: { id: driverId }, data: { joinCode: code } });
      return code;
    } catch (e) {
      if (isUniqueViolation(e) && attempt < 4) continue;
      throw e;
    }
  }
  throw new Error('join_code_generation_failed');
}

/** Revoke a driver's join code entirely — the no-login link stops working. Auth-scoped. */
export async function revokeDriverJoinCode(carrierId: string, driverId: string): Promise<void> {
  const driver = await prisma.driver.findUnique({ where: { id: driverId } });
  if (!driver || driver.carrierId !== carrierId) throw new Error('driver_not_found');
  await prisma.driver.update({ where: { id: driverId }, data: { joinCode: null } });
}

/* ----------------------------------------------------------- WhatsApp relay */

/**
 * Relay a job to the driver over WhatsApp (the M4 "relay"). RESILIENT: any lookup
 * or vendor failure is swallowed + logged, so it can never break the accept path
 * that fires it. Returns whether a message went out. Uses the stubbed WhatsApp
 * wrapper in dev (logs instead of sending). No-op if the driver has no phone or no
 * active join code.
 *
 * P4 / D-DRIVER-1: this relay is now an OPTIONAL convenience (the safety net for a driver not on the
 * Play app), NOT a go-live blocker. The primary driver reach is code-entry (PULL): the driver opens
 * the app and types the dispatcher-issued join code at /supir. Kept (not deleted) — the dispatcher
 * "Send to WhatsApp" control + the inline copy/link still use it for drivers without the app.
 */
export async function notifyDriverAssigned(shipmentId: string): Promise<{ sent: boolean }> {
  try {
    const shipment = await prisma.shipment.findUnique({ where: { id: shipmentId } });
    if (!shipment) return { sent: false };
    const [driver, carrier, order, truck] = await Promise.all([
      prisma.driver.findUnique({ where: { id: shipment.driverId } }),
      prisma.carrier.findUnique({ where: { id: shipment.carrierId } }),
      prisma.order.findUnique({ where: { id: shipment.orderId } }),
      prisma.truck.findUnique({ where: { id: shipment.truckId } }),
    ]);
    if (!driver?.phone || !driver.joinCode || !carrier) return { sent: false };
    const base = appBaseUrl();
    if (!base) {
      // A relative link is unclickable in WhatsApp. A missing APP_BASE_URL in prod
      // is a deploy misconfig, not a silent degrade — fail loud + skip (review #2).
      dlog.error({ shipmentId }, 'APP_BASE_URL not set — skipping driver relay (would send an unclickable link)');
      return { sent: false };
    }
    const message = buildDriverJobMessage({
      driverName: driver.name,
      carrierName: carrier.companyName,
      job: {
        originKota: order?.originKota ?? null,
        destKota: order?.destKota ?? null,
        cargoDesc: order?.cargoDesc ?? null,
        weightTon: order?.weightTon ?? null,
        truckType: truck?.type ?? null,
        truckPlate: truck?.plate ?? null,
      },
      joinUrl: driverJoinUrl(driver.joinCode, base),
    });
    await whatsapp.sendText(driver.phone, message, shipmentId);
    return { sent: true };
  } catch (e) {
    dlog.error({ err: e, shipmentId }, 'notifyDriverAssigned failed');
    return { sent: false };
  }
}

/**
 * Re-send the job to the driver from the dispatch board ("Ship ulang ke WhatsApp
 * supir"). Auth-scoped: the shipment must belong to the acting carrier.
 */
export async function resendJobToDriver(carrierId: string, shipmentId: string): Promise<{ sent: boolean }> {
  if (!(await carrierShipment(carrierId, shipmentId))) throw new Error('forbidden');
  return notifyDriverAssigned(shipmentId);
}
