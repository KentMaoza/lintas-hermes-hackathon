/**
 * Driver chat SEND throttle (BUILD-PLAN-SUPIR-CHAT Wave 0 / D-SUPIR-4a — the pre-pilot security
 * item deferred since M10): the join code is a no-login BEARER credential writing into shared
 * threads, so the send path must be rate-bounded before the standing/group threads (Wave 1) widen
 * the audience. Carrier/customer sends stay un-throttled (session-authed — recorded nicety).
 *
 * Two windows, two jobs:
 *   • per-(ip,code) — the RATE cap, the legit driver's limiter. Keyed WITH the IP so an attacker
 *     who learned the code can't exhaust the driver's own budget from elsewhere and lock them out
 *     (a pure per-code cap at this size would be a remote-DoS lever on the driver).
 *   • per-code — a higher FLOOD ceiling bounding TOTAL writes under that code even when the
 *     sender rotates IPs (spoofed X-Forwarded-For mints fresh pair keys; the code key still accrues).
 *
 * Mechanics ride the shared hard-LRU-bounded `throttle-window` core (the rev-33 OOM lesson) with
 * this module's OWN limiter instance/keyspace — sends ≠ lookups (separate windows/caps, and a chat
 * burst must never eat the join-code lookup budget or vice versa). Caps are launch defaults
 * (DECISIONS 1.10 family, pilot-tunable). 1.11: imports no vendor — pure in-app gating.
 */
import { windowBlocked, createSlidingWindowLimiter } from '@/lib/throttle-window';

/** 1-minute sliding window. */
export const MESSAGE_SEND_WINDOW_MS = 60_000;
/** Max sends per (ip, code) pair within the window — the plan's "20 msgs/min per code" rate cap.
 *  A rapid-fire legit driver ("ok" "siap" "ya") sits far below this. */
export const MESSAGE_SEND_MAX_PER_PAIR = 20;
/** Flood ceiling per code across ALL IPs — only reachable by IP rotation (abuse), bounds total
 *  thread writes; a single-device driver hits the pair cap long before this. */
export const MESSAGE_SEND_MAX_PER_CODE = 60;
/** Cap on distinct tracked keys, so a unique-key flood can't grow the map unbounded. */
export const MESSAGE_MAX_KEYS = 20_000;

/** Pure: are these prior send timestamps (ms) at/over the cap within the window ending at nowMs? */
export function messageSendBlocked(
  priorMs: readonly number[],
  nowMs: number,
  max: number = MESSAGE_SEND_MAX_PER_PAIR,
  windowMs: number = MESSAGE_SEND_WINDOW_MS,
): boolean {
  return windowBlocked(priorMs, nowMs, max, windowMs);
}

const limiter = createSlidingWindowLimiter(MESSAGE_SEND_WINDOW_MS, MESSAGE_MAX_KEYS);

/** Tracked-key count — for the memory-bound test + ops visibility. */
export function messageThrottleKeyCount(): number {
  return limiter.keyCount();
}

/**
 * Record + check a driver chat send. Returns true when the send should be refused
 * (`rate_limited` — the UI shows the normal send-failed state with the Bahasa cooldown copy).
 * Checked BEFORE auth/DB work, so a flood never reaches Postgres.
 */
export function throttleMessageSend(ip: string | null, code: string, nowMs: number = Date.now()): boolean {
  const pairBlocked = limiter.recordAndCheck(`pair:${ip ?? 'unknown'}:${code}`, MESSAGE_SEND_MAX_PER_PAIR, nowMs);
  if (pairBlocked) return true;
  // Only an attempt that PASSED its pair gate consumes the shared per-code ceiling: a pair-blocked
  // attempt writes nothing, so counting it would let a single-IP flood (>ceiling attempts/min) fill
  // the code window and lock the real driver out — the exact DoS the pair key exists to prevent.
  // An IP-rotating flood still accrues here (its fresh pairs all pass), which is what the ceiling is for.
  return limiter.recordAndCheck(`code:${code}`, MESSAGE_SEND_MAX_PER_CODE, nowMs);
}
