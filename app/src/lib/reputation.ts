/**
 * Reputation (M7) — pure domain logic (DB-free, unit-tested).
 *
 * The reputation score is the trust + discoverability flywheel (strategy §11, the
 * moat): it is COMPUTED from the append-only `ReputationEvent` log, never a
 * hardcoded number (resolves DECISIONS 2.8). It ranks carriers in sourcing (M2's
 * `rankMatches`) and is `null` — "Baru — belum ada riwayat" — until a carrier's
 * first completed load emits its first event.
 *
 * Model (DATA-MODEL §1: `reputation_score` is derived/cached from ReputationEvent;
 * each event carries a `delta` that "feeds the cached score"):
 *   score = clamp( BASELINE + min(Σ positive Δ, HEADROOM) + Σ negative Δ , 0..100 )
 * It is a 0–100 reliability percentage (what `reliabilityLabel` renders). Properties:
 *   - order-independent + fully recomputable from the log (a pure sum) → deterministic;
 *   - each event stores ITS OWN delta, so retuning DELTA_BY_TYPE never rewrites
 *     history — old loads keep the weight they earned;
 *   - positives are capped at HEADROOM so a long good record can reach 100 but can't
 *     "bank" immunity: a late load / dispute always pulls the score down from where
 *     it is (negatives are uncapped). Keeps the score responsive, not just a tally.
 *
 * `cancelled_by_carrier` has a delta defined here (the formula is complete + the
 * schema enum is honored) but NOTHING emits it yet: the built lifecycle has no
 * "carrier abandons an accepted/committed shipment" path, and inventing one is out
 * of scope for M7 (a declined PENDING offer is normal sourcing, not a reputation
 * hit — DATA-MODEL keeps decline-rate as a separate pilot metric). See the deferred
 * note in DECISIONS §2.
 */
import type { ReputationEventType } from '@lintas/types';

/* ---------- scoring constants ---------- */

/** Where a carrier sits after a clean first completed load (room to climb + to fall). */
export const SCORE_BASELINE = 80;
export const SCORE_MIN = 0;
export const SCORE_MAX = 100;
/** Max climb above BASELINE from good behavior (so a perfect record reaches 100). */
export const POSITIVE_HEADROOM = SCORE_MAX - SCORE_BASELINE; // 20

/**
 * Per-event reliability deltas. Positives are small (consistency compounds slowly);
 * negatives bite harder (one bad load is a real signal). Stamped onto each event at
 * insert time so the stored log is self-describing (an analyst can sum `delta` in SQL).
 */
export const DELTA_BY_TYPE: Record<ReputationEventType, number> = {
  on_time: 2,
  late: -6,
  milestones_complete: 1,
  data_gap: -3,
  dispute_opened: -10,
  dispute_resolved: 6, // recovers most of the dispute_opened hit (net -4 if opened→resolved)
  cancelled_by_carrier: -20, // defined; not emitted yet (no such lifecycle path) — see file header
};

/* ---------- score computation ---------- */

/**
 * The score formula, expressed over already-summed deltas. `null` when the carrier
 * has no events ("Baru — belum ada riwayat"). Positives clamped to HEADROOM,
 * negatives uncapped, result clamped + rounded to [SCORE_MIN, SCORE_MAX]. This is
 * the single source of truth for the formula: `computeScore` feeds it from an event
 * list (unit tests), and the repo feeds it from a bounded SQL `SUM` aggregate — so
 * the in-memory and the DB paths can never diverge.
 */
export function scoreFromSums(positiveSum: number, negativeSum: number, hasEvents: boolean): number | null {
  if (!hasEvents) return null;
  const raw = SCORE_BASELINE + Math.min(positiveSum, POSITIVE_HEADROOM) + negativeSum;
  return Math.max(SCORE_MIN, Math.min(SCORE_MAX, Math.round(raw)));
}

/**
 * Compute the cached reliability score (0–100) from a carrier's event log, or `null`
 * when there is no history yet. Pure sum of stored deltas → `scoreFromSums`.
 */
export function computeScore(events: readonly { delta: number }[]): number | null {
  let positive = 0;
  let negative = 0;
  for (const e of events) {
    if (e.delta >= 0) positive += e.delta;
    else negative += e.delta;
  }
  return scoreFromSums(positive, negative, events.length > 0);
}

/** Score → short headline for the UI ("83%" or "Baru"). Shared by every surface that
 *  shows a reliability score (carrier dashboard + ops) so they can't format differently. */
export function scorePercentLabel(score: number | null): string {
  return score == null ? 'Baru' : `${Math.round(score)}%`;
}

/* ---------- delivery assessments (what POD emits) ---------- */

/**
 * A few hours past the last promised day isn't "late" — judge on whole days + grace.
 * This is the at-completion (reputation) grace; the LIVE/in-flight dispatcher-alarm
 * grace is `OVERDUE_GRACE_DAYS` in `anomaly.ts` and is intentionally looser. Both judge
 * transit-days-vs-`etaMaxDays` and are pilot-tuned together (DECISIONS 1.10) — if you
 * retune one, reconsider the other so the dashboard alarm and the trust penalty stay coherent.
 */
export const LATE_GRACE_DAYS = 0.5;

/**
 * On-time vs late for a completed load. Compares actual transit time
 * (loaded → delivered) against the customer's max ETA in days. Returns `null` when
 * timeliness can't be judged (no ETA promised, or no load timestamp) — the caller
 * then emits no timeliness event rather than guessing.
 */
export function assessTimeliness(args: {
  loadedAt: Date | null;
  deliveredAt: Date;
  etaMaxDays: number | null;
}): 'on_time' | 'late' | null {
  const { loadedAt, deliveredAt, etaMaxDays } = args;
  if (etaMaxDays == null || loadedAt == null) return null;
  const transitDays = (deliveredAt.getTime() - loadedAt.getTime()) / 86_400_000;
  return transitDays <= etaMaxDays + LATE_GRACE_DAYS ? 'on_time' : 'late';
}

/** Minimum tracking signals during transit for a load to count as "tracked". */
export const MIN_TRACKING_PINGS = 1;

/**
 * Did the load flow tracking data? `milestones_complete` if the driver/dispatcher
 * produced at least one tracking ping during transit; `data_gap` only when the load
 * went entirely dark. NOTE: a dead-zone (coordinate-less) ping COUNTS as engagement —
 * dead-zone silence is expected on a Kalimantan route, not a reliability failure
 * (DECISIONS 2.6) — so only a load with zero pings of any kind is a gap.
 */
export function assessTracking(trackingPingCount: number): 'milestones_complete' | 'data_gap' {
  return trackingPingCount >= MIN_TRACKING_PINGS ? 'milestones_complete' : 'data_gap';
}

/**
 * The two mutually-exclusive delivery tracking signals — every completed order emits
 * exactly ONE (milestones_complete XOR data_gap). Their PRESENCE for an orderId is the
 * once-per-order idempotency marker: the emit guard + the Wave-2 reconcile sweep both
 * key on "does this order already have one of these?" so each load is assessed once.
 */
export const DELIVERY_TRACKING_TYPES = ['milestones_complete', 'data_gap'] as const;

/* ---------- shared UI labels (pure; imported by client components) ---------- */

const EVENT_LABEL: Record<ReputationEventType, string> = {
  on_time: 'On time',
  late: 'Late',
  milestones_complete: 'Trip tracked',
  data_gap: 'Trip data missing',
  dispute_opened: 'Dispute opened',
  dispute_resolved: 'Dispute resolved',
  cancelled_by_carrier: 'Cancelled by carrier',
};
/** English label for a reputation event (the carrier's "recent activity" list). */
export function reputationEventLabel(type: ReputationEventType): string {
  return EVENT_LABEL[type] ?? type;
}
