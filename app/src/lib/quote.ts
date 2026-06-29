/**
 * Per-carrier price resolution (pure, DB-free, unit-tested) — Phase P1 (BUILD-PLAN-CARRIER-SIDE §7).
 *
 * Replaces the single shared `estimatePriceIDR` (same on every offer) with a per-carrier QUOTE
 * resolved from that carrier's rate card. The SERVER is the price authority: sourcing shows each
 * carrier's own price, and `confirmSelection` re-resolves the chosen carrier's quote server-side
 * (the client `allInPriceIDR` is display-only). Falls back to the Lintas formula estimate, clearly
 * tagged, when a carrier has no matching tariff (D2 — never hide a carrier, never "hubungi untuk harga").
 *
 * Money stays integer rupiah; the BigInt rounding lives at the persistence boundary (rate-card-repo /
 * customer-repo), so this module works in plain numbers.
 */
import { estimatePriceIDR } from '@/lib/sourcing';
import { parseToItems } from '@lintas/parser';
import { TRUCK_CLASS_KEYS, type TruckClassKey } from '@lintas/classifier';
import { kabupatenByName, laneKey } from '@/lib/wilayah';

/** Pricing is a flat per-load price per (class, route) (WS2 / P-2). No per-km/per-ton/per-m³ math —
 *  weight/volume/dimension drive MATCHING only, never the price. `basis` is kept as a stable column
 *  value (always 'flat') so the schema doesn't need a migration. */
export type RateBasis = 'flat';
export const RATE_BASES: readonly RateBasis[] = ['flat'] as const;

/** One normalized rate-card row: a flat price for ONE class on ONE lane (route-specific, P-1). */
export interface NormalizedRateItem {
  cls: TruckClassKey;
  routeKey: string | null; // the lane — laneKey(originKabId, destKabId); null = legacy/unkeyed (ignored)
  amountIDR: number; // flat all-in per truck for this lane
  basis: RateBasis;
}

export interface QuoteContext {
  cls: TruckClassKey;
  routeKey: string;   // the lane being priced — laneKey(originKabId, destKabId)
  distanceKm: number; // only feeds the lintas_estimate fallback; never multiplies a carrier price (P-2)
}
export interface ResolvedQuote {
  amountIDR: number; // integer rupiah, per truck
  source: 'carrier' | 'lintas_estimate';
  basis?: RateBasis; // present when source = 'carrier'
}

/** Distance used to sanity-check a flat rate-card item at SAVE time (the lane distance isn't known then). */
export const NOMINAL_DISTANCE_KM = 300;
/** Above this, a single-truck all-in is nonsensical — hard-reject. */
export const HARD_CEILING_IDR = 5_000_000_000;

/**
 * Resolve ONE carrier's per-truck quote for a load: the flat price for the load's (class, lane).
 * Route-specific ONLY (P-1) — a tariff matches only when its `routeKey` equals the load's lane;
 * among matches takes the lowest amount (the carrier's best offer). No matching lane → the Lintas
 * formula estimate, tagged `lintas_estimate` (which `bindingAllInPriceIDR` turns into "Harga
 * menyusul"). Always returns a positive integer rupiah.
 */
export function resolveQuote(items: NormalizedRateItem[], ctx: QuoteContext): ResolvedQuote {
  // distanceKm only feeds the estimate fallback; clamp so the fallback can't be a non-finite amount
  // (Order.allInPrice = BigInt(Math.round(x)) THROWS on Infinity/NaN). Carrier prices are flat, so a
  // tampered distance can never scale a real price.
  const distanceKm = Number.isFinite(ctx.distanceKm) && ctx.distanceKm > 0 ? ctx.distanceKm : 0;
  const candidates = items.filter((i) => i.cls === ctx.cls && i.routeKey != null && i.routeKey === ctx.routeKey);

  let best: number | null = null;
  for (const i of candidates) {
    const a = i.amountIDR;
    if (!Number.isFinite(a) || a <= 0) continue;
    if (best == null || a < best) best = a;
  }
  if (best != null) return { amountIDR: Math.round(best), source: 'carrier', basis: 'flat' };
  return { amountIDR: estimatePriceIDR(ctx.cls, distanceKm), source: 'lintas_estimate' };
}

/**
 * The BINDING server price for an order (P2 / D-PRICE-2): a carrier rate-card quote × the number of
 * trucks, or **null ("Harga menyusul" / price pending)** when the only available quote is the Lintas
 * formula estimate. The estimate is an internal ops sanity reference ONLY (`classifyPriceSanity`) — it
 * is NEVER the customer-facing binding price. `confirmSelection` writes this to `Order.allInPrice`
 * (drives settlement's 8% commission); a null price leaves the order priceless until the carrier sets
 * a rate, which `settlement-repo` already tolerates (`allInPrice == null → no_amount`). The onboarding
 * Harga step (D-PRICE-3) keeps the null case rare. Distance moves the price ONLY through a carrier's
 * explicit `per_km` tariff (inside `resolveQuote`), never a platform formula (D-PRICE-4).
 */
export function bindingAllInPriceIDR(quote: ResolvedQuote, trucksNeeded: number): number | null {
  if (quote.source !== 'carrier') return null;
  const n = Math.max(1, Math.floor(Number.isFinite(trucksNeeded) ? trucksNeeded : 1));
  return quote.amountIDR * n;
}

/**
 * Sanity-class an all-in amount against the formula estimate (D2). `reject` for ≤0 / non-finite /
 * above the hard ceiling; `soft_warn` for >3× or <0.3× the estimate (persisted but ops-flagged);
 * else `ok`. Launch-default thresholds (1.10 family).
 */
export function classifyPriceSanity(amountIDR: number, cls: TruckClassKey, distanceKm: number): 'ok' | 'soft_warn' | 'reject' {
  if (!Number.isFinite(amountIDR) || amountIDR <= 0 || amountIDR > HARD_CEILING_IDR) return 'reject';
  const est = estimatePriceIDR(cls, distanceKm);
  if (est > 0 && (amountIDR > est * 3 || amountIDR < est * 0.3)) return 'soft_warn';
  return 'ok';
}

/** Sanity-class a flat rate-card ITEM at save time (the flat amount IS the representative all-in). */
export function classifyRateItemSanity(item: NormalizedRateItem): 'ok' | 'soft_warn' | 'reject' {
  return classifyPriceSanity(item.amountIDR, item.cls, NOMINAL_DISTANCE_KM);
}

/* ---------- free-text parser bridge (wires @lintas/parser, the built-but-unwired pricing parser) ---------- */

/** Map the parser's fleet-unit label (Lowbed/Tronton/…) to the closest TruckClassKey. */
const LABEL_TO_CLASS: Record<string, TruckClassKey> = {
  lowbed: 'lowbed', 'self-loader': 'lowbed',
  tronton: 'tronton', wingbox: 'flatbed',
  fuso: 'fuso', 'fuso long': 'fuso', cdd: 'fuso', 'cdd long': 'fuso',
  trailer: 'trailer_panjang', 'trailer 40ft': 'trailer_panjang', 'trailer 20ft': 'trailer_panjang',
};

export interface ParsedRateRow extends NormalizedRateItem {
  label: string; // the parser's human label (for the confirm UI)
  rawSource: string; // the fragment the carrier wrote
  confidence: 'high' | 'low';
  classGuessed: boolean; // true when we had to default the class (carrier should confirm)
}

/**
 * Parse a carrier's free-text price blob into normalized, class-keyed rows the carrier then
 * confirms before saving. Only `tariff` rows become quote-affecting rate items (surcharges/rules
 * are display-only for the pilot). The class is best-effort from the parser's unit label and is
 * flagged `classGuessed` when defaulted — the dashboard Harga panel shows it for confirmation.
 */
export function parseRateText(rawText: string): ParsedRateRow[] {
  const items = parseToItems(rawText);
  const rows: ParsedRateRow[] = [];
  // A class-less fragment inherits the class of the previous explicitly-classed tariff in the
  // SAME text: "tronton 7jt, per km 50rb" is one truck's flat + per-km pair, not two trucks.
  let contextCls: TruckClassKey | null = null;
  for (const it of items) {
    if (it.category !== 'tariff' || it.amount == null) continue;
    const labelKey = (it.unitLabel ?? '').toLowerCase();
    const mapped = LABEL_TO_CLASS[labelKey];
    if (mapped) contextCls = mapped;
    const cls: TruckClassKey = mapped ?? contextCls ?? TRUCK_CLASS_KEYS[0]!; // explicit ▸ context ▸ default; carrier confirms
    // Best-effort lane from the parsed route names → canonical laneKey; null when either endpoint
    // can't be resolved, so the editor flags the row "pilih rute" (P-3 — route is required to save).
    const a = it.route ? kabupatenByName(it.route.a) : undefined;
    const b = it.route ? kabupatenByName(it.route.b) : undefined;
    rows.push({
      cls,
      routeKey: a && b ? laneKey(a.id, b.id) : null,
      amountIDR: it.amount,
      basis: 'flat', // all pricing is flat per-lane now (P-2)
      label: it.label || 'Tarif',
      rawSource: it.source,
      confidence: it.confidence,
      classGuessed: !mapped,
    });
  }
  return rows;
}
