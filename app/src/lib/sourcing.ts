/**
 * Sourcing domain logic (pure, DB-free, unit-tested).
 *
 * Maps a classifier truck-class to the concrete Truck.type enum values that can
 * carry it, produces a transparent platform price ESTIMATE (same formula for all
 * carriers — not a per-carrier quote), and ranks matching carriers.
 *
 * The actual "verified-before-visible" filter (invariant #6) lives in the DB
 * query (sourcing-repo); this module is the transport-agnostic logic the repo and
 * UI share.
 */
import type { TruckType } from '@lintas/types';
import type { TruckClassKey } from '@lintas/classifier';

/**
 * classifier class → acceptable Truck.type values. The classifier vocabulary is
 * richer than the Truck.type enum (e.g. `tronton_dump`, `pickup`, `dump_truck`),
 * so several classes fan out / fold into the enum.
 */
export const CLASS_TO_TRUCK_TYPES: Record<TruckClassKey, TruckType[]> = {
  lowbed: ['lowbed'],
  trailer_panjang: ['trailer_panjang'],
  tronton: ['tronton'],
  tronton_dump: ['dump', 'tronton'],
  dump_truck: ['dump'],
  fuso: ['fuso'],
  pickup: ['fuso'], // smallest type we model
  flatbed: ['flatbed'],
  tangki: ['tangki'],
};

export function truckTypesForClass(cls: TruckClassKey): TruckType[] {
  return CLASS_TO_TRUCK_TYPES[cls] ?? [];
}

/**
 * Indicative platform price estimate (integer rupiah). Transparent heuristic:
 * a per-class base scaled by distance — the SAME for every carrier, so it is an
 * estimate, not a carrier quote. The binding all-in price is set at acceptance
 * (M3). Real per-carrier rate cards (the onboarding pricing parser) are a later
 * milestone.
 */
const BASE_RATE_IDR: Record<TruckClassKey, number> = {
  lowbed: 12_000_000,
  trailer_panjang: 9_000_000,
  tronton: 7_000_000,
  tronton_dump: 6_500_000,
  dump_truck: 5_500_000,
  flatbed: 7_000_000,
  tangki: 8_000_000,
  fuso: 3_500_000,
  pickup: 1_500_000,
};

export function estimatePriceIDR(cls: TruckClassKey, distanceKm: number): number {
  const base = BASE_RATE_IDR[cls] ?? 5_000_000;
  const km = Math.max(0, distanceKm);
  const scaled = base * (0.7 + (km / 900) * 0.6);
  return Math.round(scaled / 1000) * 1000; // nearest Rp 1.000, integer rupiah
}

/**
 * Indicative delivery ETA range in whole days from a route distance — a transparent
 * heuristic (like the price estimate), not a carrier commitment. Kalimantan road
 * haul is slow (rough roads, loading, rest, ferry/barge legs): an optimistic
 * ~450 km/day for the floor, a conservative ~250 km/day + a 1-day buffer for the
 * ceiling, and at least one day. This is the SLA basis the reputation timeliness
 * signal judges a completed load against (M7), so every order persists it.
 */
export function estimateEtaDays(distanceKm: number): { min: number; max: number } {
  const km = Math.max(0, distanceKm);
  const min = Math.max(1, Math.ceil(km / 450));
  const max = Math.max(min + 1, Math.ceil(km / 250) + 1);
  return { min, max };
}

/* ---------- carrier matching / ranking ---------- */
export interface MatchTruck {
  id: string;
  type: TruckType;
  maxTon: number | null;
  bakP: number | null;
  bakL: number | null;
  bakT: number | null;
  plate: string | null;
}
export interface MatchCarrier {
  id: string;
  companyName: string;
  reputationScore: number | null; // null = "Baru — belum ada riwayat"
}
export interface CarrierMatch {
  carrier: MatchCarrier;
  truck: MatchTruck; // best-fit truck for the load
}

/**
 * The N smallest-capacity trucks that still carry the load (best fit), ascending by
 * spare capacity. Fewer than N if not enough qualify. M9 (1.5): one carrier supplies
 * all N trucks of a multi-truck order.
 */
export function pickBestFitTrucks(trucks: MatchTruck[], weightTon: number, n: number): MatchTruck[] {
  return trucks
    .filter((t) => t.maxTon != null && t.maxTon >= weightTon)
    .sort((a, b) => (a.maxTon! - b.maxTon!))
    .slice(0, Math.max(0, Math.floor(n)));
}

/** Smallest-capacity truck that still carries the load (best fit). */
export function bestFitTruck(trucks: MatchTruck[], weightTon: number): MatchTruck | null {
  return pickBestFitTrucks(trucks, weightTon, 1)[0] ?? null;
}

/**
 * Rank carrier matches: carriers with a reliability score first (desc), then new
 * carriers ("Baru"). Within new carriers, best-fit (smaller spare capacity) first.
 * Stable, deterministic — no faked scores (DECISIONS 2.8).
 */
export function rankMatches(matches: CarrierMatch[]): CarrierMatch[] {
  return [...matches].sort((a, b) => {
    const sa = a.carrier.reputationScore;
    const sb = b.carrier.reputationScore;
    if (sa != null && sb != null && sa !== sb) return sb - sa;
    if (sa != null && sb == null) return -1;
    if (sa == null && sb != null) return 1;
    // both new (or equal score): smaller spare capacity first (best fit)
    const ca = a.truck.maxTon ?? Number.POSITIVE_INFINITY;
    const cb = b.truck.maxTon ?? Number.POSITIVE_INFINITY;
    if (ca !== cb) return ca - cb;
    // Final deterministic tiebreak: equal score + equal capacity must not depend on the
    // (unordered) DB fetch order, so the ranked list stays stable across requests.
    return a.carrier.id < b.carrier.id ? -1 : a.carrier.id > b.carrier.id ? 1 : 0;
  });
}

export function reliabilityLabel(score: number | null): string {
  return score == null ? 'New, no history yet' : `${Math.round(score)}% reliability`;
}
