/**
 * Coarse presence (BUILD-PLAN-CHAT-WHATSAPP.md, Slice 3) — pure, DB-free, vendor-free, unit-tested.
 *
 * Owner decision (2026-06-06): COARSE buckets only — "Active just now" / "Active today" / "Offline"
 * — no precise last-seen timestamp surfaced (smallest PDP footprint), carrier<->customer scope. There
 * is no logout/disconnect signal, so presence means "surface-open recency", framed honestly as a bucket.
 *
 * The day boundary is WITA (Asia/Makassar, fixed UTC+8, no DST) to match the chat's display zone —
 * computed by a fixed offset so this stays pure + deterministic (no Intl/timezone dependency).
 */

/** "Active just now" window — pilot-tunable, same calibration family as the 1.10 anomaly thresholds. */
export const PRESENCE_ONLINE_WINDOW_MS = 3 * 60 * 1000; // 3 minutes (tolerates ~45 missed 4s ticks)
const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;

export interface Presence { online: boolean; label: string | null }

/** WITA calendar-day key (yyyy-m-d at UTC+8), for the "today" comparison. */
function witaDayKey(d: Date): string {
  const w = new Date(d.getTime() + WITA_OFFSET_MS);
  return `${w.getUTCFullYear()}-${w.getUTCMonth()}-${w.getUTCDate()}`;
}

/**
 * Derive coarse presence from a lastSeenAt heartbeat. `null`/missing → no presence shown (we never
 * claim "offline" for someone who has never been active in-app). Within the online window → "Active
 * just now"; same WITA day → "Active today"; older → "Offline". A future lastSeenAt (device-clock
 * skew) clamps to online rather than going negative.
 */
export function presenceFrom(lastSeenAt: Date | string | null | undefined, now: Date = new Date()): Presence {
  if (lastSeenAt == null) return { online: false, label: null };
  const seen = new Date(lastSeenAt);
  if (Number.isNaN(seen.getTime())) return { online: false, label: null };
  const ms = now.getTime() - seen.getTime();
  if (ms <= PRESENCE_ONLINE_WINDOW_MS) return { online: true, label: 'Active just now' }; // incl. future-skew (ms<0)
  if (witaDayKey(seen) === witaDayKey(now)) return { online: false, label: 'Active today' };
  return { online: false, label: 'Offline' };
}
