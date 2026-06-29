/**
 * Per-IP + per-code lookup throttle for the no-login driver join code (P3 / D-DRIVER-3).
 *
 * The join code is the SOLE bearer credential for the driver job view, and it stays ~35-bit
 * (no length bump — D-DRIVER-3). This throttle is the mitigation: at ~10 lookups/min/IP a brute
 * force of the ~3.4×10¹⁰ code space is infeasible. Applied to BOTH the code-entry action
 * (`resolveJoinCode`) and the URL path (`getDriverJobView`), so neither is an open guessing oracle.
 *
 * The decision (`joinCodeLookupBlocked`) is a pure, unit-testable function (mirrors
 * `otp.ts:otpRequestBlocked`). The window/LRU mechanics live in the shared `throttle-window` core
 * (also used by the message send throttle); this module keeps its OWN limiter instance/keyspace.
 * Thresholds are launch defaults (DECISIONS 1.10 family).
 */
import { windowBlocked, createSlidingWindowLimiter } from '@/lib/throttle-window';

/** 1-minute sliding window. */
export const JOINCODE_LOOKUP_WINDOW_MS = 60_000;
/** Max lookups per IP (and per code) within the window. Pilot-tunable — watch the false-block rate. */
export const JOINCODE_LOOKUP_MAX = 10;
/** Cap on distinct tracked keys, so a distributed flood can't grow the map unbounded. */
export const MAX_KEYS = 20_000;

/** Pure: are these prior lookup timestamps (ms) at/over the cap within the window ending at nowMs? */
export function joinCodeLookupBlocked(
  priorMs: readonly number[],
  nowMs: number,
  max: number = JOINCODE_LOOKUP_MAX,
  windowMs: number = JOINCODE_LOOKUP_WINDOW_MS,
): boolean {
  return windowBlocked(priorMs, nowMs, max, windowMs);
}

const limiter = createSlidingWindowLimiter(JOINCODE_LOOKUP_WINDOW_MS, MAX_KEYS);

/** Tracked-key count — for the memory-bound test + ops visibility. */
export function joinThrottleKeyCount(): number {
  return limiter.keyCount();
}

/**
 * Record + check a join-code lookup. Throttles by BOTH the client IP and the code itself, so neither
 * a single IP brute-forcing many codes nor many IPs hammering one code gets an unlimited oracle.
 * Returns true when the lookup should be refused (treated as an invalid code, same UX).
 */
export function throttleJoinCodeLookup(ip: string | null, code: string, nowMs: number = Date.now()): boolean {
  // Check both keys before deciding (so a blocked attempt still touches both windows, keeping a
  // sustained flood blocked). `||` short-circuits but both recordAndCheck calls run first by binding.
  const ipBlocked = limiter.recordAndCheck(`ip:${ip ?? 'unknown'}`, JOINCODE_LOOKUP_MAX, nowMs);
  const codeBlocked = limiter.recordAndCheck(`code:${code}`, JOINCODE_LOOKUP_MAX, nowMs);
  return ipBlocked || codeBlocked;
}

/** Best-effort client IP from the proxy headers (x-forwarded-for wins; first hop). */
export function clientIp(h: Headers): string | null {
  const xff = h.get('x-forwarded-for');
  if (xff) return xff.split(',')[0]!.trim() || null;
  return h.get('x-real-ip');
}
