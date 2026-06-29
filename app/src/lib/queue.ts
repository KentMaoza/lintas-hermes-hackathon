import PgBoss from 'pg-boss';
import { logger } from '@/lib/log';

/**
 * Queue-name registry — the single place job queues are declared. M0 has no jobs
 * yet; later milestones register e.g. the offer countdown + cascade timeout (M3)
 * and the WhatsApp check-in agent (M8) here.
 */
export const QUEUES = {
  /**
   * M3 Slice B — the server-side countdown. A recurring sweep resolves offers
   * whose `countdownExpiresAt` has passed (timeout → cascade), reusing the same
   * `resolveAndCascade` core as a manual decline. Durable by construction: the
   * expiry lives in the DB, so a restarted worker simply re-sweeps. This is what
   * makes invariant #2 real — a closed browser tab can never strand an order.
   */
  offerSweep: 'offer.sweep',
  /**
   * M6 — settlement. Issues invoices for delivered orders that don't have one yet,
   * so the carrier's payout surfaces even if the customer never opens the app.
   * Idempotent (one invoice per order, DB-enforced); a restarted worker just re-sweeps.
   */
  invoiceSweep: 'settlement.invoice_sweep',
  /** M6 slice B — create payouts (pending) for customer_paid invoices lacking one. */
  payoutSweep: 'settlement.payout_sweep',
  /**
   * M8 — the check-in agent. A recurring sweep scans active shipments and flags
   * anomalies ("escalate anomalies only"). Durable like the other sweeps: health is
   * derived from the DB each run, so a restarted worker just re-scans. The OUTBOUND
   * escalation (auto-WhatsApp the dispatcher) is gated on OPEN 1.11 — the sweep logs
   * a heartbeat for now; the in-app dispatcher badge is the live escalation surface.
   */
  checkinSweep: 'checkin.sweep',
  /**
   * Post-M9 Wave 2 — reputation reconcile. A recurring catch-up sweep that emits the
   * delivery reputation for any delivered/settled order missing it (the inline POD emit
   * is the primary; this covers a crash/failure right after the POD commit). Idempotent
   * + bounded; durable like the other sweeps (the state lives in the DB).
   */
  reputationSweep: 'reputation.sweep',
  /**
   * Post-M9 Wave 2 — reputation recompute. A slow recurring sweep that recomputes every
   * carrier's cached score from the append-only log: self-heals best-effort-cache drift
   * (concurrent emits) and restates scores after a DELTA_BY_TYPE retune. Run after any retune.
   */
  reputationRecompute: 'reputation.recompute',
  /**
   * Phase READINESS — auto-return resting trucks. A recurring sweep flips a truck back to
   * `available` once its down-window (`unavailableUntil`) has elapsed. The worker handler
   * (`sweepReadinessReturns`) imports NO vendor — this sweep is OUTBOUND-INCAPABLE by
   * construction (1.11 structural gate; any "your truck is back" nudge is a separate,
   * explicitly-1.11-gated function later). Durable like the other sweeps (the state lives
   * in the DB). A null `unavailableUntil` is never returned (the P0 back-door guard).
   */
  fleetReadinessSweep: 'fleet.readiness_sweep',
} as const;

let bossPromise: Promise<PgBoss> | null = null;

/**
 * Lazily create + start the pg-boss singleton.
 *
 * NEVER call this at import/build time: `start()` connects to Postgres and
 * migrates a `pgboss` schema, so it must only run at runtime (inside a request,
 * a worker process, or an explicit script).
 */
export async function getBoss(): Promise<PgBoss> {
  if (!bossPromise) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL is required to start the job queue');
    }
    bossPromise = (async () => {
      const boss = new PgBoss({ connectionString });
      boss.on('error', (err) => logger('pg-boss').error({ err }, 'pg-boss error'));
      await boss.start();
      await ensureQueues(boss);
      return boss;
    })();
  }
  return bossPromise;
}

async function ensureQueues(boss: PgBoss): Promise<void> {
  for (const name of Object.values(QUEUES)) {
    await boss.createQueue(name);
  }
}
