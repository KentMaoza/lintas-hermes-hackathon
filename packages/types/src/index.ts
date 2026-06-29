/**
 * Shared domain vocabulary for Lintas (DB-independent).
 *
 * NOTE: the enum unions below are MIRRORED by Prisma enums in
 * `app/prisma/schema.prisma`. Keep the two in sync — this package is the source
 * app code imports; Prisma is the database mirror. Both trace back to the state
 * machines in `DATA-MODEL.md`.
 */

/* ---------- IDs (prefixed per DATA-MODEL §0) ---------- */
export const ID_PREFIXES = {
  carrier: 'car',
  truck: 'trk',
  driver: 'drv',
  customer: 'cus',
  order: 'ord',
  offer: 'ofr',
  offerTruck: 'oft',
  shipment: 'shp',
  milestone: 'mst',
  shipmentException: 'exc',
  invoice: 'inv',
  payout: 'pay',
  reputationEvent: 'rep',
  account: 'acc',
  otpChallenge: 'otc',
  truckReadinessEvent: 'tre',
  rateCard: 'rcd',
  rateItem: 'rit',
  thread: 'thr',
  message: 'msg',
  callLog: 'cal',
  threadReadCursor: 'trc',
} as const;
export type EntityKey = keyof typeof ID_PREFIXES;
export type IdPrefix = (typeof ID_PREFIXES)[EntityKey];
export type Id<P extends IdPrefix = IdPrefix> = `${P}_${string}`;

/* ---------- Money: integer rupiah, no decimals (DATA-MODEL §0) ---------- */
export type Rupiah = bigint & { readonly __brand: 'Rupiah' };
export const rupiah = (n: number | bigint): Rupiah =>
  (typeof n === 'bigint' ? n : BigInt(Math.round(n))) as Rupiah;
export const formatIDR = (n: Rupiah | bigint | number): string =>
  'Rp ' + (typeof n === 'number' ? Math.round(n) : n).toLocaleString('id-ID');

/**
 * Format a money value that arrived as a string (e.g. a BigInt column serialized
 * over the wire). Returns null for null/empty/non-integer input instead of
 * throwing — `BigInt('12.5')`/`BigInt('')` throw SyntaxError, which inside a React
 * render would white-screen the page.
 */
export const formatIDRString = (s: string | null | undefined): string | null => {
  if (s == null || !/^-?\d+$/.test(s.trim())) return null;
  return formatIDR(BigInt(s.trim()));
};

/** Commission: 8% per completed order (current contract, logistic.html). */
export const COMMISSION_RATE = 0.08;

/* ---------- Enums (mirror of the DATA-MODEL.md state machines) ---------- */
export const CARRIER_STATUS = ['draft', 'submitted', 'verified', 'suspended'] as const;
export type CarrierStatus = (typeof CARRIER_STATUS)[number];

/** OPEN — DECISIONS 1.9. Modeled only; never enforced in M0. */
export const DP_STATUS = ['none', 'paid', 'refunded'] as const;
export type DpStatus = (typeof DP_STATUS)[number];

export const TRUCK_TYPE = ['lowbed', 'tronton', 'fuso', 'dump', 'flatbed', 'tangki', 'trailer_panjang'] as const;
export type TruckType = (typeof TRUCK_TYPE)[number];

export const VERIFICATION_STATUS = ['pending', 'verified', 'rejected'] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUS)[number];

export const TRUCK_STATE = ['available', 'pending', 'on_job', 'offline'] as const;
export type TruckState = (typeof TRUCK_STATE)[number];

export const ROUTE_TYPE = ['land', 'land_ferry', 'river_barge'] as const;
export type RouteType = (typeof ROUTE_TYPE)[number];

export const CARGO_MODE = ['unit', 'berat', 'volume', 'panjang', 'curah'] as const;
export type CargoMode = (typeof CARGO_MODE)[number];

export const OFFER_STATE = ['pending', 'accepted', 'declined', 'timed_out', 'superseded'] as const;
export type OfferState = (typeof OFFER_STATE)[number];

export const ORDER_STATE = [
  'draft', 'sourcing', 'awaiting_acceptance', 'dispatched',
  'in_transit', 'delivered', 'settled', 'disputed', 'cancelled',
] as const;
export type OrderState = (typeof ORDER_STATE)[number];

export const SHIPMENT_STATE = ['assigned', 'loading', 'in_transit', 'delivered'] as const;
export type ShipmentState = (typeof SHIPMENT_STATE)[number];

export const MILESTONE_TYPE = ['gps_ping', 'town_anchor', 'crossing', 'ferry_handoff', 'exception', 'photo'] as const;
export type MilestoneType = (typeof MILESTONE_TYPE)[number];

export const INVOICE_STATE = ['issued', 'customer_paid', 'void'] as const;
export type InvoiceState = (typeof INVOICE_STATE)[number];

export const PAYOUT_STATE = ['pending', 'held', 'paid'] as const;
export type PayoutState = (typeof PAYOUT_STATE)[number];

export const REPUTATION_EVENT_TYPE = [
  'on_time', 'late', 'milestones_complete', 'data_gap',
  'dispute_opened', 'dispute_resolved', 'cancelled_by_carrier',
] as const;
export type ReputationEventType = (typeof REPUTATION_EVENT_TYPE)[number];

/** Auth identity role (M0 auth layer; links to a domain entity come later). */
export const ACCOUNT_ROLE = ['carrier', 'customer'] as const;
export type AccountRole = (typeof ACCOUNT_ROLE)[number];

/** In-app messaging thread kinds (mirror of schema.prisma's ThreadKind enum). `carrier_customer` +
 *  the per-carrier "Lintas" `system` channel (M10 / chat-whatsapp), plus the supir-chat kinds: the
 *  STANDING driver↔ekspedisi thread (`driver_standing`, D-SUPIR-2) and the per-ekspedisi `fleet_group`
 *  Grup armada (D-SUPIR-3). `carrier_driver` is the RETIRED per-shipment kind — kept in the enum's
 *  history (the supir-chat fold folded its rows into the standing threads). */
export const THREAD_KIND = ['carrier_driver', 'carrier_customer', 'system', 'driver_standing', 'fleet_group'] as const;
export type ThreadKind = (typeof THREAD_KIND)[number];
