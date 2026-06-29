/**
 * Lane-history ETA (M8) — pure blend logic (DB-free, unit-tested).
 *
 * `estimateEtaDays` (sourcing) is a transparent distance heuristic. Once a lane has
 * actually run real loads, their observed transit times are a better predictor than
 * the heuristic. This blends the two: below MIN_LANE_SAMPLES completed loads we keep
 * the heuristic (a couple of loads is too thin to trust); at/above it we build the
 * band from the observed spread, then UNION it with the heuristic so a freak-fast or
 * freak-slow sample set can't produce an absurdly tight or wrong promise.
 *
 * The band is what the reputation timeliness signal (M7) later judges the load
 * against (etaMaxDays), so it stays honest: whole days, min ≥ 1, max strictly > min.
 *
 * MIN_LANE_SAMPLES + the percentile choice are launch defaults — PILOT-TUNABLE, same
 * calibration family as the reputation weights (DECISIONS 1.10). Lane identity is the
 * exact origin→destination kota pair for now; a distance-bucket fallback is a noted
 * refinement for when lanes are sparse.
 */
import { estimateEtaDays } from '@/lib/sourcing';

/** Completed loads on a lane before its history outweighs the distance heuristic. */
export const MIN_LANE_SAMPLES = 3;

export interface EtaRange {
  min: number;
  max: number;
  /** 'history' = refined from real completed loads; 'estimate' = distance heuristic only. */
  basis: 'history' | 'estimate';
}

/** Percentile of a sorted ascending array (nearest-rank), clamped to the ends. */
function percentile(sortedAsc: readonly number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.round(p * (sortedAsc.length - 1))));
  return sortedAsc[idx]!;
}

/**
 * Blend a route's distance heuristic with its completed-load transit history (in
 * days). Falls back to the pure heuristic until MIN_LANE_SAMPLES valid samples exist.
 * With enough history: min = floor(p25), max = ceil(p75) + 1 day of slack, then the
 * range is widened to also cover the heuristic so the promise is never narrower than
 * our prior. Always whole days, min ≥ 1, max > min.
 */
export function blendEtaWithHistory(distanceKm: number, transitDays: readonly number[]): EtaRange {
  const heuristic = estimateEtaDays(distanceKm);
  const samples = transitDays.filter((d) => Number.isFinite(d) && d > 0).sort((a, b) => a - b);
  if (samples.length < MIN_LANE_SAMPLES) {
    return { ...heuristic, basis: 'estimate' };
  }
  const lo = Math.floor(percentile(samples, 0.25));
  const hi = Math.ceil(percentile(samples, 0.75)) + 1;
  // Union with the heuristic so neither source can make an unrealistic promise.
  // heuristic.min is already ≥ 1 (estimateEtaDays), so the floor below stays ≥ 1.
  const min = Math.max(1, Math.min(lo, heuristic.min));
  const max = Math.max(min + 1, hi, heuristic.max);
  return { min, max, basis: 'history' };
}
