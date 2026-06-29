import { describe, it, expect } from 'vitest';
import { blendEtaWithHistory, MIN_LANE_SAMPLES } from './eta';
import { estimateEtaDays } from './sourcing';

describe('blendEtaWithHistory', () => {
  it('falls back to the distance heuristic below MIN_LANE_SAMPLES', () => {
    const km = 300;
    const r = blendEtaWithHistory(km, Array(MIN_LANE_SAMPLES - 1).fill(2));
    expect(r.basis).toBe('estimate');
    expect(r).toMatchObject(estimateEtaDays(km));
  });

  it('uses history at/above MIN_LANE_SAMPLES: integer days, min ≥ 1, max > min', () => {
    const r = blendEtaWithHistory(300, [2, 3, 3, 4, 5]);
    expect(r.basis).toBe('history');
    expect(Number.isInteger(r.min) && Number.isInteger(r.max)).toBe(true);
    expect(r.min).toBeGreaterThanOrEqual(1);
    expect(r.max).toBeGreaterThan(r.min);
  });

  it('ignores non-positive / non-finite samples', () => {
    const clean = blendEtaWithHistory(300, [3, 3, 3]);
    const noisy = blendEtaWithHistory(300, [3, 3, 3, 0, -2, NaN]);
    expect(noisy).toEqual(clean); // junk filtered → identical to the 3 valid samples
  });

  it('unions with the heuristic so the band never gets narrower than the prior', () => {
    const km = 600;
    const h = estimateEtaDays(km);
    const r = blendEtaWithHistory(km, [1, 1, 1, 1]); // freakishly fast history
    expect(r.min).toBeLessThanOrEqual(h.min);
    expect(r.max).toBeGreaterThanOrEqual(h.max);
  });
});
