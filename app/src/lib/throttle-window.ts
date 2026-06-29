/**
 * Shared in-memory sliding-window rate-limit core (the rev-21 "shared rateLimit() seam", extracted
 * when the send throttle became its third consumer — after the OTP DB throttle and the join-code
 * lookup throttle).
 *
 * Mechanics (the rev-33 OOM lesson, verbatim from join-throttle):
 *   • Decide on the PRIOR window, so exactly `max` events are allowed and the max+1-th is blocked;
 *     blocked attempts are NOT appended, so the steady-state rate is max/window.
 *   • delete+re-set on touch makes Map insertion order an LRU order; `evictToBound` front-evicts
 *     until under `maxKeys`, so a flood of UNIQUE keys (e.g. a spoofed X-Forwarded-For minting
 *     endless `ip:` keys) cannot grow the map unbounded — an actively-hammered key is re-touched
 *     each hit → stays MRU → never evicted, so its cap still bites.
 *
 * The store is process-local — fine at pilot scale; a shared/atomic store (Redis) for
 * multi-instance stays the deferred seam.
 */

/** Pure: are these prior event timestamps (ms) at/over `max` within the window ending at nowMs? */
export function windowBlocked(priorMs: readonly number[], nowMs: number, max: number, windowMs: number): boolean {
  let recent = 0;
  for (const t of priorMs) if (nowMs - t < windowMs) recent++;
  return recent >= max;
}

export interface SlidingWindowLimiter {
  /** Decide on the prior window for `key` (cap `max`), then record this attempt when allowed.
   *  Always touches the key (LRU re-insert), so a sustained flood keeps its key MRU. */
  recordAndCheck(key: string, max: number, nowMs: number): boolean;
  /** Tracked-key count — for the memory-bound tests + ops visibility. */
  keyCount(): number;
}

/** A hard-LRU-bounded sliding-window limiter over its own private keyspace. */
export function createSlidingWindowLimiter(windowMs: number, maxKeys: number): SlidingWindowLimiter {
  const hits = new Map<string, number[]>();

  function evictToBound(): void {
    while (hits.size > maxKeys) {
      const oldest = hits.keys().next().value as string | undefined; // LRU = the oldest key at the front
      if (oldest === undefined) break;
      hits.delete(oldest);
    }
  }

  return {
    recordAndCheck(key: string, max: number, nowMs: number): boolean {
      const prior = (hits.get(key) ?? []).filter((t) => nowMs - t < windowMs);
      const blocked = windowBlocked(prior, nowMs, max, windowMs);
      if (!blocked) prior.push(nowMs); // count this allowed attempt; once at the cap we stop growing
      hits.delete(key);
      hits.set(key, prior); // re-insert at the MRU end (Map keeps insertion order → front = LRU)
      if (hits.size > maxKeys) evictToBound();
      return blocked;
    },
    keyCount: () => hits.size,
  };
}
