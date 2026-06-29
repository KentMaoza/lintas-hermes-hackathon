'use server';

import { headers } from 'next/headers';
import { requireSession, AuthError } from '@/lib/auth';
import { type TruckClassKey } from '@lintas/classifier';
import { classifyCargoSmart } from '@/lib/cargo';
import { maps, geocode, type GeocodePlace } from '@/vendors';
import { clientIp } from '@/lib/join-throttle';
import { throttleGeocode } from '@/lib/geocode-throttle';
import { createMinIntervalQueue } from '@/lib/min-interval-queue';
import { createTtlLru, type TtlLru } from '@/lib/ttl-lru';
import { findMatchingCarriers } from '@/lib/sourcing-repo';
import { reliabilityLabel } from '@/lib/sourcing';
import { resolveQuote, bindingAllInPriceIDR } from '@/lib/quote';
import { rateItemsForCarrier, rateItemsForCarriers } from '@/lib/rate-card-repo';
import { etaForLane } from '@/lib/lane-repo';
import { createSourcedOrder, discardSourcingOrder, type CargoItemsPayload } from '@/lib/customer-repo';
import { startHinge } from '@/lib/offer-repo';
import { truckCapacity, trucksNeededFor } from '@/lib/cargo-requirements';
import { kabupatenById, laneKey } from '@/lib/wilayah';
import { logger } from '@/lib/log';
import { captureError } from '@/lib/observability';
import type { RouteType, CargoMode } from '@lintas/types';

// Internal error codes that are safe + useful to return to the client. Anything
// else (an unexpected thrown Error) is collapsed to a generic code server-side so
// we never leak DB/stack/internal-state-machine detail.
const CLIENT_SAFE_ERRORS = new Set([
  'unauthenticated', 'forbidden', 'unknown_location',
  'truck_unavailable', 'truck_not_available', 'carrier_unavailable',
  'order_in_progress', 'order_incomplete', 'order_not_found',
]);

/**
 * Customer request + sourcing server actions. Domain logic lives in lib/*; these
 * are thin auth-gated wrappers (UI transport). No money is charged; the binding
 * acceptance hinge (Offer + soft-lock + countdown + cascade) is M3.
 */

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof AuthError) return { ok: false, error: e.code };
  // Don't leak raw exception messages (DB errors, stack detail) to the client.
  captureError(e, 'kirim');
  logger('kirim').error({ err: e }, 'kirim action failed');
  return { ok: false, error: 'unknown_error' };
}

/** Classify free-text cargo → measurement mode + suggested truck class. */
export async function classify(desc: string): Promise<ActionResult<{ mode: CargoMode; suggestedClass: TruckClassKey }>> {
  try {
    await requireSession();
    const { mode, suggestedClass } = await classifyCargoSmart(desc);
    return { ok: true, data: { mode, suggestedClass } };
  } catch (e) {
    return fail(e);
  }
}

/** Distance estimate for a route (via the Maps vendor wrapper stub). */
export async function routeDistance(originId: string, destId: string): Promise<ActionResult<{ distanceKm: number }>> {
  try {
    await requireSession();
    const a = kabupatenById(originId);
    const b = kabupatenById(destId);
    if (!a || !b) return { ok: false, error: 'unknown_location' };
    const r = await maps.route({ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng }, `route:${originId}->${destId}`);
    return { ok: true, data: { distanceKm: r.distanceKm } };
  } catch (e) {
    return fail(e);
  }
}

// --- Geocode: cache → per-IP throttle → min-interval queue → seam (BUILD-PLAN-MAP-PICKER.md, Wave 1).
// All free (Nominatim/stub) — zero spend. Every degrade path returns an empty result (not an error) so
// the pin-picker falls back to a manual map pin. Module singletons = per server instance.
const SEARCH_CACHE = createTtlLru<GeocodePlace[]>(500, 10 * 60_000); // normalized query → results, 10 min
const REVERSE_CACHE = createTtlLru<GeocodePlace | null>(1000, 60 * 60_000); // ~11 m grid cell → address, 1 h
const GEO_QUEUE = createMinIntervalQueue(1100, 2500); // ≥1.1 s between provider hits; fail-fast past 2.5 s

/**
 * Shared geocode pipeline: cache → per-IP throttle → min-interval queue → vendor call. Returns `empty`
 * on ANY refusal/failure (graceful degrade → the UI falls back to a manual map pin). Caches ONLY a
 * result `worthCaching` (a non-empty hit), so a transient provider hiccup — which the seam ALSO surfaces
 * as `[]`/`null` — is never cached: the next attempt re-hits the provider and self-heals, instead of
 * freezing the query / grid cell to "no results" for the whole TTL.
 */
async function geocodeThrough<T>(
  empty: T,
  cacheKey: string,
  cache: TtlLru<T>,
  call: () => Promise<T>,
  worthCaching: (result: T) => boolean,
): Promise<T> {
  const cached = cache.get(cacheKey);
  if (cached !== undefined) return cached;
  if (throttleGeocode(clientIp(await headers()))) return empty;
  try {
    await GEO_QUEUE.acquire();
  } catch {
    return empty; // queue busy → empty (graceful, no provider hit)
  }
  const result = await call();
  if (worthCaching(result)) cache.set(cacheKey, result);
  return result;
}

/**
 * Forward-geocode free text for the pin-picker (Wave 1). Free (Nominatim/stub). PDP: the query is never
 * logged (the seam guarantees it). Returns [] on no-result OR any failure → "drop a pin on the map".
 */
export async function geocodeSearch(query: string): Promise<ActionResult<GeocodePlace[]>> {
  try {
    await requireSession();
    const q = query.trim();
    if (q.length < 2) return { ok: true, data: [] };
    const data = await geocodeThrough<GeocodePlace[]>(
      [], q.toLowerCase(), SEARCH_CACHE,
      () => geocode.search(q, 'geo:search'),
      (r) => r.length > 0,
    );
    return { ok: true, data };
  } catch (e) {
    return fail(e);
  }
}

/**
 * Reverse-geocode a dropped pin → its address (Wave 1). The cache key snaps to a ~11 m grid so a small
 * drag inside one cell is free. PDP: coords are never logged. Returns null on no-address OR any failure
 * → the UI offers a manual landmark note.
 */
export async function geocodeReverse(lat: number, lng: number): Promise<ActionResult<GeocodePlace | null>> {
  try {
    await requireSession();
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: true, data: null };
    const data = await geocodeThrough<GeocodePlace | null>(
      null, `${lat.toFixed(4)}:${lng.toFixed(4)}`, REVERSE_CACHE,
      () => geocode.reverse(lat, lng, 'geo:reverse'),
      (r) => r !== null,
    );
    return { ok: true, data };
  } catch (e) {
    return fail(e);
  }
}

export interface OfferRow {
  carrierId: string;
  companyName: string;
  truckId: string;
  truckType: string;
  maxTon: number | null;
  /** Truck bak dimensions in metres (nullable — not all trucks have declared dims). */
  bakP: number | null;
  bakL: number | null;
  bakT: number | null;
  reliability: string;
  /** The carrier's OWN price (DISPLAY only — the binding price is re-resolved server-side at confirm).
   *  **null = no rate card → "Harga menyusul"** (P2 / D-PRICE-2): the Lintas formula estimate is an
   *  internal ops reference only and is NOT sent to the customer as a guessed number. */
  priceIDR: number | null;
  priceSource: 'carrier' | 'lintas_estimate'; // "Harga ekspedisi" vs "Harga menyusul" (P2)
  /** Per-carrier truck count for THIS load (K5/Wave 4 bak-fit matching). May exceed the
   *  customer's requested `trucksNeeded` when volume/weight requires more on this truck type. */
  trucksNeededForLoad: number;
}

/**
 * Run sourcing: verified-before-visible matches + each carrier's OWN price (Phase P1, D1).
 * Resolves a per-carrier quote from that carrier's rate card; a carrier with no matching tariff
 * still shows a price — the Lintas formula estimate, tagged `lintas_estimate` (D2 — never hidden).
 * The price here is DISPLAY only; `confirmSelection` re-resolves the binding price server-side.
 */
export async function source(
  cls: TruckClassKey,
  weightTon: number,
  distanceKm: number,
  trucksNeeded = 1,
  volumeM3 = 0,
  maxPieceLengthM = 0,
  originKabId = '',
  destKabId = '',
): Promise<ActionResult<{ offers: OfferRow[] }>> {
  try {
    await requireSession();
    const req = { volumeM3, maxPieceLengthM };
    // Flat per-lane pricing (WS2 / P-1): each carrier's quote is its flat price for THIS exact lane.
    const routeKey = laneKey(originKabId, destKabId);
    const matches = await findMatchingCarriers(cls, weightTon, trucksNeeded, req);
    const rateMap = await rateItemsForCarriers(matches.map((m) => m.carrier.id));
    const offers: OfferRow[] = matches.map((m) => {
      const q = resolveQuote(rateMap.get(m.carrier.id) ?? [], { cls, routeKey, distanceKm });
      // Per-carrier actual N from real bak specs (K5 / Wave 4); never less than customer's N.
      const nForLoad = Math.max(trucksNeeded, trucksNeededFor({ weightTon, volumeM3, maxPieceLengthM }, truckCapacity(m.truck)));
      return {
        carrierId: m.carrier.id,
        companyName: m.carrier.companyName,
        truckId: m.truck.id,
        truckType: m.truck.type,
        maxTon: m.truck.maxTon,
        bakP: m.truck.bakP,
        bakL: m.truck.bakL,
        bakT: m.truck.bakT,
        reliability: reliabilityLabel(m.carrier.reputationScore),
        // P2 / D-PRICE-2: only a real carrier rate-card price is shown; an un-priced carrier shows
        // "Harga menyusul" (null) — never the Lintas estimate as a guessed customer-facing number.
        priceIDR: q.source === 'carrier' ? q.amountIDR : null,
        priceSource: q.source,
        trucksNeededForLoad: nForLoad,
      };
    });
    // Un-priced carriers rank lower (D-PRICE-2): stable-sort priced offers ahead of "Harga menyusul"
    // ones, preserving the reputation order from `findMatchingCarriers` within each group.
    offers.sort((a, b) => Number(a.priceSource !== 'carrier') - Number(b.priceSource !== 'carrier'));
    return { ok: true, data: { offers } };
  } catch (e) {
    return fail(e);
  }
}

export interface ConfirmInput {
  origin: { prov: string; kab: string; kota: string; kec?: string | null; lat: number; lng: number };
  dest:   { prov: string; kab: string; kota: string; kec?: string | null; lat: number; lng: number };
  originKabId: string; // wilayah kab id — builds the canonical laneKey for the flat per-lane price (P-1)
  destKabId: string;
  routeType: RouteType;
  distanceKm: number;
  cargoDesc: string;
  cargoMode: CargoMode;
  truckClass: string;
  weightTon: number;
  cargoItems?: CargoItemsPayload | null;
  trucksNeeded?: number;
  chosenCarrierId: string;
  allInPriceIDR: number;
  shipDateISO?: string;
  pickup?: { lat?: number | null; lng?: number | null; note?: string | null } | null;
  dropoff?: { lat?: number | null; lng?: number | null; note?: string | null } | null;
}

/**
 * Persist the sourced order with the customer's pick (cascade rank 0), then START
 * THE HINGE (M3): create the rank-0 Offer + soft-lock the truck + move the order
 * to awaiting_acceptance, so the chosen dispatcher gets a real accept/decline
 * request. Still charges nothing (settlement is M6). The server-side countdown is
 * Slice B; in Slice A the offer waits for a manual dispatcher action.
 */
export async function confirmSelection(input: ConfirmInput): Promise<ActionResult<{ orderId: string; awaiting: boolean }>> {
  try {
    const s = await requireSession();
    // Server-side validation: kota must be non-empty; numerics must be finite and non-negative.
    // (The numerics drive the server-resolved PRICE → Order.allInPrice → settlement.)
    if (!input.origin.kota || !input.dest.kota) return { ok: false, error: 'unknown_location' };
    if (!Number.isFinite(input.distanceKm) || input.distanceKm < 0 ||
        !Number.isFinite(input.origin.lat) || !Number.isFinite(input.origin.lng) ||
        !Number.isFinite(input.dest.lat)   || !Number.isFinite(input.dest.lng)) {
      return { ok: false, error: 'order_incomplete' };
    }
    if (!Number.isFinite(input.weightTon) || input.weightTon < 0) {
      return { ok: false, error: 'order_incomplete' };
    }
    const trucksNeededVal = input.trucksNeeded ?? 1;
    if (!Number.isFinite(trucksNeededVal) || trucksNeededVal < 1 || trucksNeededVal > 1000) {
      return { ok: false, error: 'order_incomplete' };
    }
    // Lane-history ETA (M8): real completed-load transit times on this lane when there
    // are enough, else the distance heuristic. SLA basis the reputation timeliness
    // signal judges against (M7).
    const eta = await etaForLane(input.origin.kota, input.dest.kota, input.distanceKm);
    // SERVER PRICE AUTHORITY (Phase P1): re-resolve the chosen carrier's quote here — the client
    // `input.allInPriceIDR` is DISPLAY-only and is NOT trusted (closes the rev-26 client-trust gap).
    // This is what drives settlement (8% commission + carrier payout), so it must be server-derived.
    // The lane is rebuilt server-side from the kab ids (WS2 / P-1) so the binding flat price is the
    // carrier's price for the actual route, never a client-chosen one.
    const quote = resolveQuote(await rateItemsForCarrier(input.chosenCarrierId), {
      cls: input.truckClass as TruckClassKey, routeKey: laneKey(input.originKabId, input.destKabId), distanceKm: input.distanceKm,
    });
    // P2 / D-PRICE-2: a carrier rate-card quote × trucks becomes the binding price; an un-priced
    // carrier (Lintas-estimate-only) books at null ("Harga menyusul") — the estimate is NEVER the
    // binding number. The onboarding Harga step (D-PRICE-3) keeps this rare; settlement guards null.
    const serverAllInPriceIDR = bindingAllInPriceIDR(quote, input.trucksNeeded ?? 1);
    const order = await createSourcedOrder(s.accountId, {
      origin: { prov: input.origin.prov, kab: input.origin.kab, kota: input.origin.kota, kec: input.origin.kec, lat: input.origin.lat, lng: input.origin.lng },
      dest:   { prov: input.dest.prov,   kab: input.dest.kab,   kota: input.dest.kota,   kec: input.dest.kec,   lat: input.dest.lat,   lng: input.dest.lng   },
      routeType: input.routeType,
      distanceKm: input.distanceKm,
      cargoDesc: input.cargoDesc,
      cargoMode: input.cargoMode,
      truckClass: input.truckClass,
      weightTon: input.weightTon,
      cargoItems: input.cargoItems ?? null,
      trucksNeeded: input.trucksNeeded ?? 1,
      shipDate: input.shipDateISO ? new Date(input.shipDateISO) : null,
      etaMinDays: eta.min,
      etaMaxDays: eta.max,
      pickup: input.pickup ?? null,
      dropoff: input.dropoff ?? null,
      chosenCarrierId: input.chosenCarrierId,
      allInPriceIDR: serverAllInPriceIDR, // server-resolved, not the client value
    });
    const hinge = await startHinge(order.id);
    if (!hinge.ok) {
      // Truck taken between sourcing and confirm (or carrier gone). The order is
      // still at `sourcing` with no offer — discard it so retries don't leak dead
      // orders, then ask the customer to re-pick.
      await discardSourcingOrder(s.accountId, order.id);
      const error = CLIENT_SAFE_ERRORS.has(hinge.error) ? hinge.error : 'unknown_error';
      return { ok: false, error };
    }
    return { ok: true, data: { orderId: order.id, awaiting: true } };
  } catch (e) {
    return fail(e);
  }
}
