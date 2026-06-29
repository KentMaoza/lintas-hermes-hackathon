/**
 * Check-in agent (M8, Slice A) — pure anomaly logic (DB-free, unit-tested).
 *
 * The agent's whole job is "escalate anomalies ONLY" (strategy: the operational
 * edge — stay silent unless something is actually wrong). This file decides, from a
 * live shipment's signals, whether it warrants a dispatcher check. It reads the M5
 * tracking spine (locating pings + weighbridge/POD timestamps) — it never moves
 * state and never messages anyone; surfacing/escalation is the repo + worker's job.
 *
 * Three launch-default thresholds, all PILOT-TUNABLE (same calibration family as the
 * reputation weights — DECISIONS 1.10): for a low-literacy, dispatcher-driven product
 * the right numbers are an empirical call, so they live as named constants, not magic
 * numbers, and we watch them at the pilot. A dead-zone is FIRST-CLASS: silence inside
 * one is expected on a Kalimantan route (DECISIONS 2.6), so it never alarms.
 */
import type { ShipmentState } from '@lintas/types';

/* ---------- thresholds (launch defaults — pilot-tunable, DECISIONS 1.10) ---------- */

/** In transit, no locating ping (dead-zone pings count as engagement) for this long → "silent". */
export const SILENT_HOURS = 12;
/** Assigned but never loaded for this long after the job is due to start → "not_loaded". */
export const NOT_LOADED_HOURS = 24;
/**
 * Still in transit this many days past the promised max ETA → "overdue". This is the
 * LIVE/in-flight grace; the at-completion reputation grace is `LATE_GRACE_DAYS` in
 * `reputation.ts` and is intentionally tighter (a dispatcher alarm wants more buffer
 * than a trust penalty). Both are pilot-tunable together — see DECISIONS 1.10. Keep
 * them in sync in intent if you retune one.
 */
export const OVERDUE_GRACE_DAYS = 1;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/* ---------- assessment ---------- */

export type AnomalyReason = 'overdue' | 'silent' | 'not_loaded';

export interface ShipmentHealthInput {
  state: ShipmentState;
  now: Date;
  /** When the job was created/assigned (shipment.createdAt). */
  assignedAt: Date;
  /** Planned ship/pickup date (order.shipDate); null when none was set. The not-loaded
   *  clock starts here when it's in the future, so a load booked days ahead isn't flagged. */
  shipDate: Date | null;
  /** Weighbridge-in time (transit start); null until loaded. */
  loadedAt: Date | null;
  /** Most recent LOCATING ping (gps/town/crossing/ferry) — INCLUDING a coordinate-less
   *  dead-zone ping, which counts as engagement (the driver actively reported "no signal
   *  here"). Null if never pinged. The silence clock measures time since this. */
  lastLocatingPingAt: Date | null;
  /** Order's promised max ETA in days; null when none was set. */
  etaMaxDays: number | null;
}

export interface ShipmentHealth {
  /** null = healthy (the common case — the agent stays silent). */
  reason: AnomalyReason | null;
  /** Hours the triggering condition has persisted (for the message). 0 when healthy. */
  sinceHours: number;
}

const HEALTHY: ShipmentHealth = { reason: null, sinceHours: 0 };

/**
 * Assess one active shipment. Returns the single most-urgent anomaly (or healthy).
 * Priority: overdue > silent > not_loaded — an overdue load is the loudest signal
 * (it's late AND we may not know where it is), so it wins the badge. A `delivered`
 * shipment is never anomalous (the journey is over) — callers pass only active ones.
 */
export function assessShipmentHealth(input: ShipmentHealthInput): ShipmentHealth {
  const { state, now, assignedAt, shipDate, loadedAt, lastLocatingPingAt, etaMaxDays } = input;
  if (state === 'delivered') return HEALTHY;

  // overdue — loaded, has a promised ETA, and now past it (+ grace) while still moving.
  if (loadedAt && etaMaxDays != null) {
    const transitDays = (now.getTime() - loadedAt.getTime()) / DAY_MS;
    if (transitDays > etaMaxDays + OVERDUE_GRACE_DAYS) {
      return { reason: 'overdue', sinceHours: Math.floor((transitDays - etaMaxDays) * 24) };
    }
  }

  // silent — in transit and we've heard nothing for too long. The clock is time since
  // the last locating ping (dead-zone pings INCLUDED — a "no signal here" ping is the
  // driver engaging, so it resets the clock and expected silence inside a dead zone
  // doesn't alarm). But once even that goes stale past SILENT_HOURS we've genuinely lost
  // contact and should surface it — a dead-zone ping does NOT suppress the alarm forever.
  // Before the first ping, the clock runs from loadedAt (transit start).
  if (state === 'in_transit') {
    const since = lastLocatingPingAt ?? loadedAt;
    if (since) {
      const ageH = (now.getTime() - since.getTime()) / HOUR_MS;
      if (ageH >= SILENT_HOURS) return { reason: 'silent', sinceHours: Math.floor(ageH) };
    }
  }

  // not_loaded — accepted/assigned but the truck never confirmed loading in time. The
  // clock starts at the planned ship date when it's set in the future (a load booked
  // days ahead shouldn't flag right after acceptance), else at assignment time.
  if ((state === 'assigned' || state === 'loading') && !loadedAt) {
    const clockStart = shipDate && shipDate.getTime() > assignedAt.getTime() ? shipDate : assignedAt;
    const ageH = (now.getTime() - clockStart.getTime()) / HOUR_MS;
    if (ageH >= NOT_LOADED_HOURS) return { reason: 'not_loaded', sinceHours: Math.floor(ageH) };
  }

  return HEALTHY;
}

/* ---------- English surfacing (pure; imported by the board + worker logs) ---------- */

/**
 * Short English line for the dispatcher badge ("escalate anomalies only" UX — only
 * shown when there IS an anomaly). Plain, action-oriented, no jargon.
 */
export function anomalyMessage(reason: AnomalyReason, sinceHours: number): string {
  switch (reason) {
    case 'overdue':
      return `Past estimated arrival, already ${formatSince(sinceHours)} over the estimate. Contact the driver.`;
    case 'silent':
      return `Already ${formatSince(sinceHours)} with no location update. Try contacting the driver.`;
    case 'not_loaded':
      return `Not loaded after ${formatSince(sinceHours)}. Confirm the driver has departed.`;
  }
}

/** Hours → "X hours" / "N days" for the badge copy. */
function formatSince(hours: number): string {
  if (hours < 24) return `${Math.max(1, hours)} hours`;
  const days = Math.floor(hours / 24);
  return `${days} days`;
}
