/**
 * Tiny TTL + LRU value cache (generic) — BUILD-PLAN-MAP-PICKER.md, the rate-limit core's first line.
 *
 * Bounds memory (front-evicts the oldest key past maxEntries, the same discipline as throttle-window)
 * and expires entries after ttlMs. Used to make repeated geocoder lookups free — a re-typed query, or
 * a pin nudged inside the same grid cell — so the provider's rate policy is rarely even approached.
 * A cached `null` (e.g. "this spot has no address") is a real hit, so callers should test the returned
 * value against `undefined` (miss) rather than falsiness. Process-local; a shared cache is deferred.
 */
export interface TtlLru<V> {
  /** The cached value, or `undefined` on a miss / expiry. */
  get(key: string, nowMs?: number): V | undefined;
  set(key: string, value: V, nowMs?: number): void;
  size(): number;
}

export function createTtlLru<V>(maxEntries: number, ttlMs: number): TtlLru<V> {
  const store = new Map<string, { value: V; expiresAt: number }>();
  return {
    get(key, nowMs = Date.now()) {
      const hit = store.get(key);
      if (!hit) return undefined;
      if (hit.expiresAt <= nowMs) {
        store.delete(key);
        return undefined;
      }
      store.delete(key);
      store.set(key, hit); // LRU touch → re-insert at the MRU end
      return hit.value;
    },
    set(key, value, nowMs = Date.now()) {
      store.delete(key);
      store.set(key, { value, expiresAt: nowMs + ttlMs });
      while (store.size > maxEntries) {
        const oldest = store.keys().next().value as string | undefined; // front = LRU
        if (oldest === undefined) break;
        store.delete(oldest);
      }
    },
    size: () => store.size,
  };
}
