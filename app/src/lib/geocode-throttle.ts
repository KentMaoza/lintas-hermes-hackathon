/**
 * Per-IP throttle for the geocode server actions (forward + reverse) — BUILD-PLAN-MAP-PICKER.md.
 *
 * The geocode seam funnels all users through ONE server IP, so beyond the min-interval queue (which
 * enforces the provider's 1-req/s policy) we also bound any single client so it can't monopolise the
 * queue or run up vendor cost. Mirrors join-throttle.ts: the shared `throttle-window` LRU core, this
 * module's own keyspace, a pilot-default cap (search-as-you-type is debounced client-side, so 40/min/IP
 * is generous). Returns true when a call should be REFUSED — the action then returns an empty result
 * (indistinguishable from "no results", the graceful-degrade path).
 */
import { createSlidingWindowLimiter } from '@/lib/throttle-window';

/** 1-minute sliding window. */
export const GEOCODE_WINDOW_MS = 60_000;
/** Max geocode calls per IP within the window. Pilot-tunable (DECISIONS 1.10 family). */
export const GEOCODE_MAX_PER_WINDOW = 40;
/** Cap on distinct tracked keys, so a distributed flood can't grow the map unbounded. */
export const MAX_KEYS = 20_000;

const limiter = createSlidingWindowLimiter(GEOCODE_WINDOW_MS, MAX_KEYS);

/** Tracked-key count — for the memory-bound test + ops visibility. */
export function geocodeThrottleKeyCount(): number {
  return limiter.keyCount();
}

/** Record + check one geocode call for an IP. Returns true when it should be refused (→ empty result). */
export function throttleGeocode(ip: string | null, nowMs: number = Date.now()): boolean {
  return limiter.recordAndCheck(`ip:${ip ?? 'unknown'}`, GEOCODE_MAX_PER_WINDOW, nowMs);
}
