import { prisma } from '@/lib/db';
import { genId } from '@/lib/ids';
import { getShipmentTimeline, type TrackingView } from '@/lib/tracking-repo';
import { getSettlementForOrder, type SettlementView } from '@/lib/settlement-repo';
import type { Customer, Order, Prisma } from '@/generated/prisma';
import type { RouteType, CargoMode } from '@lintas/types';

/** Structured per-mode cargo (D5): unit rows with P/L/T, or per-mode measures. Persisted on
 *  `Order.cargoItems` (Json); `weightTon` is derived from it for sourcing. */
export type CargoItemsPayload =
  | { mode: 'unit'; items: { nama?: string; jenis: string; ukur?: 'berat' | 'dimensi'; qty: number; weightKg: number; p: number; l: number; t: number }[] }
  | { mode: 'berat' | 'volume' | 'panjang' | 'curah'; measures: Record<string, number | string> };

/** The customer (factory) for an account, creating a stub if none exists. Seeds the display
 *  fields from the Account identity captured at signup (name → picName, company → companyName)
 *  so the header "who" block and the operational surfaces show the same name. */
export async function getOrCreateCustomer(accountId: string, companyName = ''): Promise<Customer> {
  const existing = await prisma.customer.findUnique({ where: { accountId } });
  if (existing) return existing;
  const account = await prisma.account.findUnique({ where: { id: accountId }, select: { name: true, companyName: true } });
  return prisma.customer.create({
    data: { id: genId('customer'), accountId, companyName: companyName || account?.companyName || '', picName: account?.name ?? null },
  });
}

export interface NewOrderInput {
  origin: { prov: string; kab?: string | null; kota: string; kec?: string | null; lat: number; lng: number };
  dest: { prov: string; kab?: string | null; kota: string; kec?: string | null; lat: number; lng: number };
  routeType: RouteType;
  distanceKm: number;
  cargoDesc: string;
  cargoMode: CargoMode;
  truckClass: string;
  weightTon: number;
  /** structured per-mode cargo detail (D5); persisted as Json. `weightTon` is derived from it. */
  cargoItems?: CargoItemsPayload | null;
  /** M9 (DECISIONS 1.5): how many trucks this order needs — all from ONE carrier. Default 1. */
  trucksNeeded?: number;
  shipDate?: Date | null;
  /** indicative delivery ETA range in days (the SLA basis reputation judges against, M7) */
  etaMinDays?: number | null;
  etaMaxDays?: number | null;
  /** precise pickup / drop-off pins + landmark notes (so the driver reaches the exact gate) */
  pickup?: { lat?: number | null; lng?: number | null; note?: string | null } | null;
  dropoff?: { lat?: number | null; lng?: number | null; note?: string | null } | null;
  /** customer's chosen carrier (cascade rank 0). The binding all-in price (server-resolved); **null
   *  when the carrier has no rate card** — "Harga menyusul" / price pending (P2 / D-PRICE-2). */
  chosenCarrierId: string;
  allInPriceIDR: number | null;
}

/**
 * Persist a sourced order with the customer's chosen carrier. State becomes
 * `sourcing` — the binding acceptance hinge (Offer creation, soft-lock,
 * countdown, cascade) is M3 and is NOT performed here. No money is charged.
 */
export async function createSourcedOrder(accountId: string, input: NewOrderInput): Promise<Order> {
  const customer = await getOrCreateCustomer(accountId);
  return prisma.order.create({
    data: {
      id: genId('order'),
      customerId: customer.id,
      originProv: input.origin.prov,
      originKab: input.origin.kab ?? null,
      originKota: input.origin.kota,
      originKec: input.origin.kec ?? null,
      originLat: input.origin.lat,
      originLng: input.origin.lng,
      destProv: input.dest.prov,
      destKab: input.dest.kab ?? null,
      destKota: input.dest.kota,
      destKec: input.dest.kec ?? null,
      destLat: input.dest.lat,
      destLng: input.dest.lng,
      routeType: input.routeType,
      distanceKm: input.distanceKm,
      cargoDesc: input.cargoDesc,
      cargoMode: input.cargoMode,
      truckClass: input.truckClass,
      weightTon: input.weightTon,
      cargoItems: (input.cargoItems ?? undefined) as Prisma.InputJsonValue | undefined,
      trucksNeeded: Math.max(1, Math.floor(input.trucksNeeded ?? 1)),
      shipDate: input.shipDate ?? null,
      etaMinDays: input.etaMinDays ?? null,
      etaMaxDays: input.etaMaxDays ?? null,
      pickupLat: input.pickup?.lat ?? null,
      pickupLng: input.pickup?.lng ?? null,
      pickupNote: input.pickup?.note?.trim() || null,
      dropoffLat: input.dropoff?.lat ?? null,
      dropoffLng: input.dropoff?.lng ?? null,
      dropoffNote: input.dropoff?.note?.trim() || null,
      chosenCarrierId: input.chosenCarrierId,
      // null → "Harga menyusul" (price pending; the carrier has no rate card). Settlement guards null.
      allInPrice: input.allInPriceIDR != null ? BigInt(Math.round(input.allInPriceIDR)) : null,
      state: 'sourcing',
    },
  });
}

export async function listMyOrders(accountId: string): Promise<Order[]> {
  const customer = await prisma.customer.findUnique({ where: { accountId } });
  if (!customer) return [];
  return prisma.order.findMany({ where: { customerId: customer.id }, orderBy: { createdAt: 'desc' } });
}

/** True if the order belongs to this account's customer — shared order-auth scoping
 *  (review #9; mirrors shipment-auth on the carrier/driver side). */
export async function customerOwnsOrder(accountId: string, orderId: string): Promise<boolean> {
  const customer = await prisma.customer.findUnique({ where: { accountId }, select: { id: true } });
  if (!customer) return false;
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { customerId: true } });
  return Boolean(order && order.customerId === customer.id);
}

/**
 * Delete a still-`sourcing` order that never advanced (e.g. the hinge failed
 * because the truck got taken). Guarded: only deletes if it's the caller's order
 * AND still `sourcing` with no offers/shipments — so it can never remove a live
 * order. Prevents orphaned sourcing rows from piling up on truck-race retries.
 */
export async function discardSourcingOrder(accountId: string, orderId: string): Promise<void> {
  const customer = await prisma.customer.findUnique({ where: { accountId } });
  if (!customer) return;
  const offers = await prisma.offer.count({ where: { orderId } });
  if (offers > 0) return; // it advanced — never touch a live order
  await prisma.order.deleteMany({ where: { id: orderId, customerId: customer.id, state: 'sourcing' } });
}

export interface OrderStatusView {
  orderId: string;
  state: string;
  originKota: string | null;
  originKab: string | null;
  originKec: string | null;
  destKota: string | null;
  destKab: string | null;
  destKec: string | null;
  cargoDesc: string | null;
  weightTon: number | null;
  distanceKm: number | null;
  allInPrice: string | null;
  /** Coarse origin/dest coordinates — the endpoints for the live-tracking map (M10 follow-up). */
  origin: { lat: number; lng: number } | null;
  dest: { lat: number; lng: number } | null;
  /** How many trucks this order needs — all from one carrier (M9, DECISIONS 1.5). */
  trucksNeeded: number;
  /** Requested ship date (ISO YYYY-MM-DD) — collected at booking, shown on status + dispatcher inbox. */
  shipDate: string | null;
  /** Indicative ETA range in days (M7/M8 timeliness basis). */
  etaMinDays: number | null;
  etaMaxDays: number | null;
  /** The current pending offer (whom we're waiting on), if any. */
  current: { carrierName: string; rank: number; countdownExpiresAt: string | null } | null;
  /** The representative shipment once accepted (the first truck) — drives the M5
   *  single-truck cards + the detailed tracking timeline. */
  shipment: { state: string; carrierName: string; driverName: string | null; truckPlate: string | null } | null;
  /** All N shipments under this order (M9) — for the per-truck progress list when N>1. */
  shipments: { state: string; driverName: string | null; truckPlate: string | null }[];
  /** Live tracking timeline for the representative shipment (M5 Slice B). */
  tracking: TrackingView | null;
  /** Settlement (M6) once the order is delivered/settled — invoice state + amounts. */
  settlement: SettlementView | null;
}

/**
 * Read the live status of one of the account's orders — for the customer waiting
 * view. Renders SERVER state (offer/cascade/outcome); the countdown is shown from
 * `countdownExpiresAt`, never driven by a client timer. Auth-scoped: returns null
 * if the order isn't the caller's. No mutation.
 */
export async function getMyOrderStatus(accountId: string, orderId: string): Promise<OrderStatusView | null> {
  const customer = await prisma.customer.findUnique({ where: { accountId } });
  if (!customer) return null;
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order || order.customerId !== customer.id) return null;

  // Newest pending offer = the live one. (At most one pending per order by
  // invariant; createdAt:desc is unambiguous and consistent with the cascade.)
  const pending = await prisma.offer.findFirst({ where: { orderId, state: 'pending' }, orderBy: { createdAt: 'desc' } });
  let current: OrderStatusView['current'] = null;
  if (pending) {
    const carrier = await prisma.carrier.findUnique({ where: { id: pending.carrierId }, select: { companyName: true } });
    current = { carrierName: carrier?.companyName ?? '—', rank: pending.rank, countdownExpiresAt: pending.countdownExpiresAt?.toISOString() ?? null };
  }

  // All shipments under the order (M9: N trucks, one carrier). The representative is
  // the FIRST truck — it drives the existing single-truck cards + the detailed tracking
  // timeline; the full list powers the per-truck progress view. Sort by (createdAt, id)
  // so the representative + list order are STABLE across the status-page polls even when
  // sibling shipments share a createdAt (they're created in one accept txn).
  const shps = await prisma.shipment.findMany({ where: { orderId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  let shipment: OrderStatusView['shipment'] = null;
  let shipmentList: OrderStatusView['shipments'] = [];
  let tracking: TrackingView | null = null;
  if (shps.length > 0) {
    const rep = shps[0]!;
    const driverIds = [...new Set(shps.map((s) => s.driverId))];
    const truckIds = [...new Set(shps.map((s) => s.truckId))];
    // One parallel batch: parties for all N trucks + the representative's timeline.
    // Passing rep.state lets getShipmentTimeline skip re-fetching the shipment, and
    // running it alongside the party reads keeps the 5s poll cheap (review #7).
    const [carrier, drivers, trucks, tl] = await Promise.all([
      prisma.carrier.findUnique({ where: { id: rep.carrierId }, select: { companyName: true } }),
      prisma.driver.findMany({ where: { id: { in: driverIds } }, select: { id: true, name: true } }),
      prisma.truck.findMany({ where: { id: { in: truckIds } }, select: { id: true, plate: true } }),
      getShipmentTimeline(rep.id, { lat: order.destLat, lng: order.destLng }, rep.state),
    ]);
    const dById = new Map(drivers.map((dr) => [dr.id, dr.name]));
    const tById = new Map(trucks.map((t) => [t.id, t.plate]));
    const carrierName = carrier?.companyName ?? '—';
    shipmentList = shps.map((s) => ({ state: s.state, driverName: dById.get(s.driverId) ?? null, truckPlate: tById.get(s.truckId) ?? null }));
    shipment = { state: rep.state, carrierName, driverName: dById.get(rep.driverId) ?? null, truckPlate: tById.get(rep.truckId) ?? null };
    tracking = tl;
  }

  // Settlement summary once delivered (idempotently issues the invoice on first read).
  // Pass the already-loaded order so it isn't re-fetched (review #7).
  const settlement = order.state === 'delivered' || order.state === 'settled'
    ? await getSettlementForOrder(orderId, order)
    : null;

  return {
    orderId: order.id, state: order.state,
    originKota: order.originKota, originKab: order.originKab, originKec: order.originKec,
    destKota: order.destKota, destKab: order.destKab, destKec: order.destKec,
    cargoDesc: order.cargoDesc,
    weightTon: order.weightTon, distanceKm: order.distanceKm, allInPrice: order.allInPrice?.toString() ?? null,
    origin: order.originLat != null && order.originLng != null ? { lat: order.originLat, lng: order.originLng } : null,
    dest: order.destLat != null && order.destLng != null ? { lat: order.destLat, lng: order.destLng } : null,
    trucksNeeded: order.trucksNeeded,
    shipDate: order.shipDate?.toISOString().slice(0, 10) ?? null,
    etaMinDays: order.etaMinDays,
    etaMaxDays: order.etaMaxDays,
    current, shipment, shipments: shipmentList, tracking, settlement,
  };
}
