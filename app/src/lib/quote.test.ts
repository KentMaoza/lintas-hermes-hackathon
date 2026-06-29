import { describe, it, expect } from 'vitest';
import {
  resolveQuote, bindingAllInPriceIDR, classifyPriceSanity, classifyRateItemSanity, parseRateText,
  HARD_CEILING_IDR, type NormalizedRateItem,
} from './quote';
import { estimatePriceIDR } from './sourcing';
import { laneKey } from './wilayah';

const LANE = laneKey('kalsel-banjarmasin', 'kalsel-banjarbaru');
const LANE2 = laneKey('kalsel-banjarmasin', 'kalsel-tanah-bumbu'); // a different lane (Batulicin ≈ Tanah Bumbu)

const flat = (cls: NormalizedRateItem['cls'], amountIDR: number, routeKey: string | null = LANE): NormalizedRateItem =>
  ({ cls, routeKey, amountIDR, basis: 'flat' });

describe('resolveQuote (flat price per class + lane)', () => {
  it('uses the carrier flat tariff for the load class on the SAME lane', () => {
    const r = resolveQuote([flat('lowbed', 15_000_000)], { cls: 'lowbed', routeKey: LANE, distanceKm: 115 });
    expect(r).toEqual({ amountIDR: 15_000_000, source: 'carrier', basis: 'flat' });
  });

  it('falls back to the Lintas estimate (tagged) when no tariff matches the class', () => {
    const r = resolveQuote([flat('tronton', 7_000_000)], { cls: 'lowbed', routeKey: LANE, distanceKm: 115 });
    expect(r.source).toBe('lintas_estimate');
    expect(r.amountIDR).toBe(estimatePriceIDR('lowbed', 115));
  });

  it('route-specific ONLY (P-1): a tariff for another lane does NOT apply → estimate fallback', () => {
    const r = resolveQuote([flat('lowbed', 13_000_000, LANE)], { cls: 'lowbed', routeKey: LANE2, distanceKm: 200 });
    expect(r.source).toBe('lintas_estimate');
  });

  it('resolves the right price per lane (Banjarbaru vs Batulicin) for the same class', () => {
    const items = [flat('tronton', 3_000_000, LANE), flat('tronton', 5_000_000, LANE2)];
    expect(resolveQuote(items, { cls: 'tronton', routeKey: LANE, distanceKm: 30 }).amountIDR).toBe(3_000_000);
    expect(resolveQuote(items, { cls: 'tronton', routeKey: LANE2, distanceKm: 250 }).amountIDR).toBe(5_000_000);
  });

  it('among tariffs for the same (class, lane) picks the lowest amount', () => {
    const r = resolveQuote([flat('lowbed', 18_000_000), flat('lowbed', 14_000_000)], { cls: 'lowbed', routeKey: LANE, distanceKm: 115 });
    expect(r.amountIDR).toBe(14_000_000);
  });

  it('ignores a null-route (legacy) tariff — route-specific only', () => {
    const r = resolveQuote([flat('lowbed', 9_000_000, null)], { cls: 'lowbed', routeKey: LANE, distanceKm: 115 });
    expect(r.source).toBe('lintas_estimate');
  });

  it('ignores a non-positive tariff and falls back', () => {
    const r = resolveQuote([flat('lowbed', 0), flat('lowbed', -5)], { cls: 'lowbed', routeKey: LANE, distanceKm: 115 });
    expect(r.source).toBe('lintas_estimate');
  });

  it('estimate fallback stays finite + integer for a tampered Infinity/NaN/negative distance (money-path guard)', () => {
    for (const km of [Number.POSITIVE_INFINITY, Number.NaN, -1]) {
      const r = resolveQuote([], { cls: 'lowbed', routeKey: LANE, distanceKm: km });
      expect(Number.isFinite(r.amountIDR)).toBe(true);
      expect(r.amountIDR).toBeGreaterThan(0);
      expect(Number.isInteger(r.amountIDR)).toBe(true);
    }
  });
});

describe('bindingAllInPriceIDR (P2 / D-PRICE-2: the formula is NEVER the binding price)', () => {
  it('a carrier flat quote becomes the binding price × trucks', () => {
    const q = resolveQuote([flat('lowbed', 13_000_000)], { cls: 'lowbed', routeKey: LANE, distanceKm: 115 });
    expect(bindingAllInPriceIDR(q, 1)).toBe(13_000_000);
    expect(bindingAllInPriceIDR(q, 3)).toBe(39_000_000);
  });

  it('a Lintas-estimate (no-rate-card / unpriced-lane) quote yields NULL — price pending', () => {
    const q = resolveQuote([], { cls: 'lowbed', routeKey: LANE, distanceKm: 115 });
    expect(q.source).toBe('lintas_estimate');
    expect(q.amountIDR).toBeGreaterThan(0); // the estimate exists (internal ops reference)…
    expect(bindingAllInPriceIDR(q, 1)).toBeNull(); // …but it is NEVER the binding customer price
    expect(bindingAllInPriceIDR(q, 5)).toBeNull();
  });

  it('trucksNeeded is clamped to ≥ 1 and non-finite values default to 1', () => {
    const q = resolveQuote([flat('lowbed', 10_000_000)], { cls: 'lowbed', routeKey: LANE, distanceKm: 100 });
    expect(bindingAllInPriceIDR(q, 0)).toBe(10_000_000);
    expect(bindingAllInPriceIDR(q, Number.NaN)).toBe(10_000_000);
    expect(bindingAllInPriceIDR(q, 2.9)).toBe(20_000_000); // floored
  });

  it('distance does NOT move a flat lane price (P-2: no per-km math)', () => {
    const items = [flat('tronton', 7_000_000)];
    const a = bindingAllInPriceIDR(resolveQuote(items, { cls: 'tronton', routeKey: LANE, distanceKm: 100 }), 1);
    const b = bindingAllInPriceIDR(resolveQuote(items, { cls: 'tronton', routeKey: LANE, distanceKm: 400 }), 1);
    expect(a).toBe(b);
    expect(a).toBe(7_000_000);
  });
});

describe('classifyPriceSanity (D2 thresholds)', () => {
  const cls = 'lowbed';
  const km = 300;
  const est = estimatePriceIDR(cls, km);
  it('ok within 0.3×–3× the estimate', () => {
    expect(classifyPriceSanity(est, cls, km)).toBe('ok');
    expect(classifyPriceSanity(est * 2, cls, km)).toBe('ok');
  });
  it('soft_warn beyond 3× or below 0.3×', () => {
    expect(classifyPriceSanity(est * 4, cls, km)).toBe('soft_warn');
    expect(classifyPriceSanity(Math.round(est * 0.2), cls, km)).toBe('soft_warn');
  });
  it('reject for ≤0 / non-finite / over the hard ceiling', () => {
    expect(classifyPriceSanity(0, cls, km)).toBe('reject');
    expect(classifyPriceSanity(-1, cls, km)).toBe('reject');
    expect(classifyPriceSanity(Number.NaN, cls, km)).toBe('reject');
    expect(classifyPriceSanity(Number.POSITIVE_INFINITY, cls, km)).toBe('reject');
    expect(classifyPriceSanity(HARD_CEILING_IDR + 1, cls, km)).toBe('reject');
  });
  it('classifyRateItemSanity (flat): ok for a sane amount, reject ≤0 / over ceiling', () => {
    expect(classifyRateItemSanity({ cls: 'lowbed', routeKey: LANE, amountIDR: 13_000_000, basis: 'flat' })).toBe('ok');
    expect(classifyRateItemSanity({ cls: 'lowbed', routeKey: LANE, amountIDR: -1, basis: 'flat' })).toBe('reject');
    expect(classifyRateItemSanity({ cls: 'lowbed', routeKey: LANE, amountIDR: HARD_CEILING_IDR + 1, basis: 'flat' })).toBe('reject');
  });
});

describe('parseRateText (wires @lintas/parser; flat-only, P-2/P-3)', () => {
  it('parses a flat per-class tariff into a normalized rate row (route left for the carrier to pick)', () => {
    const rows = parseRateText('Lowbed 13 juta');
    const lb = rows.find((r) => r.cls === 'lowbed');
    expect(lb).toBeTruthy();
    expect(lb!.amountIDR).toBe(13_000_000);
    expect(lb!.basis).toBe('flat');
    expect(lb!.classGuessed).toBe(false);
  });
  it('every parsed row is flat (no per-km/per-ton basis survives)', () => {
    const rows = parseRateText('Tronton 50 ribu per km, Lowbed 13 juta, Fuso per ton 200rb');
    expect(rows.every((r) => r.basis === 'flat')).toBe(true);
  });
  it('flags a guessed class when the unit label is unknown', () => {
    const rows = parseRateText('15 juta'); // no recognizable unit
    expect(rows.every((r) => r.classGuessed)).toBe(true);
  });
  it('a class-less fragment inherits the previous explicit class in the same text', () => {
    const rows = parseRateText('tronton 7jt, lowbed 13 juta');
    expect(rows.map((r) => r.cls)).toEqual(['tronton', 'lowbed']);
    expect(rows.every((r) => r.basis === 'flat')).toBe(true);
  });
});
