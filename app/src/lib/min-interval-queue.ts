/**
 * Min-interval serializer — spaces successive grants ≥ minIntervalMs apart, with a fail-fast budget
 * (BUILD-PLAN-MAP-PICKER.md, the rate-limit core).
 *
 * Used to keep all OUTBOUND geocoder calls under a provider's rate policy (OSM Nominatim public = max
 * ~1 req/s per IP; funnelling every user through one server IP means we serialize cache-MISS calls
 * here). If the projected wait would exceed maxWaitMs the acquire REJECTS ('queue_busy') instead of
 * queuing unboundedly — the caller then degrades to an empty result (the same no-results UX).
 *
 * The reservation (reading + advancing the earliest-free time) is SYNCHRONOUS, before any await, so
 * concurrent acquires serialize deterministically on JS's single thread. Process-local — a shared
 * (Redis) limiter for multi-instance stays the deferred seam (same note as throttle-window.ts).
 */

/** Pure: the wait (ms) before the next grant, given the earliest-free time and now. */
export function grantWaitMs(nextFreeAtMs: number, nowMs: number): number {
  return Math.max(0, nextFreeAtMs - nowMs);
}

export interface MinIntervalQueue {
  /** Reserve a spaced slot; resolves after the wait. Rejects Error('queue_busy') if the projected
   *  wait would exceed maxWaitMs (fail-fast — no slot is reserved). */
  acquire(): Promise<void>;
  /** Reserved-but-not-yet-granted slots — for tests / ops visibility. */
  depth(): number;
}

interface QueueDeps {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

const defaultDeps: QueueDeps = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

export function createMinIntervalQueue(
  minIntervalMs: number,
  maxWaitMs: number,
  deps: QueueDeps = defaultDeps,
): MinIntervalQueue {
  let nextFreeAt = 0; // ms; 0 = available immediately
  let inFlight = 0;
  return {
    async acquire(): Promise<void> {
      const now = deps.now();
      const grantAt = Math.max(now, nextFreeAt);
      const wait = grantAt - now;
      if (wait > maxWaitMs) throw new Error('queue_busy'); // fail-fast; do NOT reserve a slot
      nextFreeAt = grantAt + minIntervalMs; // reserve synchronously (before the await) so callers serialize
      inFlight++;
      try {
        if (wait > 0) await deps.sleep(wait);
      } finally {
        inFlight--;
      }
    },
    depth: () => inFlight,
  };
}
