import { describe, it, expect } from 'vitest';
import {
  truckTypesForClass, estimatePriceIDR, estimateEtaDays, bestFitTruck, pickBestFitTrucks, rankMatches, reliabilityLabel,
  type MatchTruck, type CarrierMatch,
} from './sourcing';

const truck = (id: string, maxTon: number | null): MatchTruck => ({
  id, type: 'lowbed', maxTon, bakP: null, bakL: null, bakT: null, plate: id,
});

describe('class → truck types', () => {
  it('maps lowbed and folds tronton_dump into dump+tronton', () => {
    expect(truckTypesForClass('lowbed')).toEqual(['lowbed']);
    expect(truckTypesForClass('tronton_dump')).toEqual(['dump', 'tronton']);
    expect(truckTypesForClass('pickup')).toEqual(['fuso']);
  });
});

describe('price estimate', () => {
  it('is always an integer rupiah, rounded to nearest 1000', () => {
    const p = estimatePriceIDR('lowbed', 610);
    expect(Number.isInteger(p)).toBe(true);
    expect(p % 1000).toBe(0);
  });
  it('increases with distance', () => {
    expect(estimatePriceIDR('lowbed', 800)).toBeGreaterThan(estimatePriceIDR('lowbed', 100));
  });
});

describe('ETA estimate (days)', () => {
  it('is at least 1 day with max strictly after min', () => {
    for (const km of [0, 50, 300, 700, 1500]) {
      const { min, max } = estimateEtaDays(km);
      expect(min).toBeGreaterThanOrEqual(1);
      expect(max).toBeGreaterThan(min);
      expect(Number.isInteger(min) && Number.isInteger(max)).toBe(true);
    }
  });
  it('grows (non-decreasing) with distance', () => {
    expect(estimateEtaDays(1200).max).toBeGreaterThanOrEqual(estimateEtaDays(200).max);
  });
});

describe('best-fit truck', () => {
  it('picks the smallest truck that still carries the load', () => {
    const trucks = [truck('big', 45), truck('mid', 25), truck('small', 8)];
    expect(bestFitTruck(trucks, 20)?.id).toBe('mid');
  });
  it('returns null when nothing has enough capacity', () => {
    expect(bestFitTruck([truck('small', 8)], 30)).toBeNull();
  });
  it('ignores trucks with unknown capacity', () => {
    expect(bestFitTruck([truck('unknown', null), truck('ok', 30)], 20)?.id).toBe('ok');
  });
});

describe('pick N best-fit trucks (M9 multi-truck)', () => {
  it('returns the N smallest-capacity trucks that fit, ascending', () => {
    const trucks = [truck('big', 45), truck('mid', 25), truck('small', 18), truck('xs', 8)];
    const picked = pickBestFitTrucks(trucks, 15, 2);
    expect(picked.map((t) => t.id)).toEqual(['small', 'mid']); // xs (8) too small for 15t
  });
  it('returns fewer than N when not enough trucks fit', () => {
    const trucks = [truck('a', 30), truck('b', 8)];
    expect(pickBestFitTrucks(trucks, 20, 3).map((t) => t.id)).toEqual(['a']);
  });
  it('N=1 matches bestFitTruck', () => {
    const trucks = [truck('big', 45), truck('mid', 25), truck('small', 8)];
    expect(pickBestFitTrucks(trucks, 20, 1).map((t) => t.id)).toEqual([bestFitTruck(trucks, 20)!.id]);
  });
  it('returns [] for n<=0 or no fit', () => {
    expect(pickBestFitTrucks([truck('a', 30)], 20, 0)).toEqual([]);
    expect(pickBestFitTrucks([truck('a', 8)], 20, 2)).toEqual([]);
  });
});

describe('ranking', () => {
  const m = (id: string, score: number | null, maxTon: number): CarrierMatch => ({
    carrier: { id, companyName: id, reputationScore: score },
    truck: truck(id + '-trk', maxTon),
  });
  it('scored carriers come before new ones, highest score first', () => {
    const ranked = rankMatches([m('new', null, 30), m('good', 98, 30), m('ok', 90, 30)]);
    expect(ranked.map((x) => x.carrier.id)).toEqual(['good', 'ok', 'new']);
  });
  it('among new carriers, best-fit (smaller capacity) first', () => {
    const ranked = rankMatches([m('big', null, 45), m('fit', null, 25)]);
    expect(ranked.map((x) => x.carrier.id)).toEqual(['fit', 'big']);
  });
  it('breaks ties deterministically by carrier id, independent of input order', () => {
    const z = m('zeta', 90, 30);
    const a = m('alpha', 90, 30); // identical score + capacity to zeta
    expect(rankMatches([z, a]).map((x) => x.carrier.id)).toEqual(['alpha', 'zeta']);
    expect(rankMatches([a, z]).map((x) => x.carrier.id)).toEqual(['alpha', 'zeta']);
  });
});

describe('reliability label', () => {
  it('shows "New" for new carriers (no faked score)', () => {
    expect(reliabilityLabel(null)).toMatch(/New/);
    expect(reliabilityLabel(97)).toMatch(/97/);
  });
});
