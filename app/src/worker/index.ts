/**
 * Lintas background worker. Runs the durable, server-side machinery that must not
 * depend on any browser being open — currently the offer-countdown sweep (M3
 * Slice B, invariant #2). Later milestones add the WhatsApp check-in agent (M8)
 * etc. as more queues.
 *
 * Run alongside the app:  pnpm worker   (loads app/.env via --env-file)
 *
 * The sweep is scheduled with pg-boss `schedule` (cron) so exactly one instance
 * fires per interval even across multiple worker processes, and a restarted
 * worker simply resumes — the expiry state lives in the DB, not in memory.
 */
import { getBoss, QUEUES } from '../lib/queue';
import { sweepExpiredOffers, sweepStalledCascades } from '../lib/offer-repo';
import { sweepDeliveredForInvoicing, sweepPaidForPayout } from '../lib/settlement-repo';
import { notifyAnomaliesToCarriers } from '../lib/checkin-repo';
import { sweepDeliveredForReputation, sweepRecomputeCarrierScores } from '../lib/reputation-repo';
import { sweepReadinessReturns } from '../lib/readiness-repo';
import { recordSweepHeartbeat, MONITORED_QUEUE } from '../lib/health-repo';
import { logger } from '../lib/log';
import * as Sentry from '@sentry/node';
import { sentryBeforeSend } from '../lib/sentry-scrub';

const log = logger('worker');

// Sentry for the worker process (separate from the Next app's server instrumentation). NO-OP
// unless SENTRY_DSN is set. PII is scrubbed in beforeSend (the same contract as the app + pino).
if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
    tracesSampleRate: 0.1,
    sendDefaultPii: false,
    beforeSend: sentryBeforeSend,
  });
}

const SWEEP_CRON = '* * * * *'; // every minute (offer countdown — time-critical)
const INVOICE_CRON = '*/2 * * * *'; // every 2 minutes (invoicing — not time-critical)
const CHECKIN_CRON = '*/15 * * * *'; // every 15 minutes (anomaly watch — not time-critical)
const REPUTATION_CRON = '*/5 * * * *'; // every 5 minutes (reputation catch-up — not time-critical)
const RECOMPUTE_CRON = '0 * * * *'; // hourly (reputation cache self-heal — drift is rare)
const READINESS_CRON = '*/15 * * * *'; // every 15 minutes (auto-return resting trucks — not time-critical)

async function main(): Promise<void> {
  const boss = await getBoss();

  await boss.work(QUEUES.offerSweep, async () => {
    const results = await sweepExpiredOffers();
    if (results.length) {
      log.info({ count: results.length, results: results.map((r) => ({ offerId: r.offerId, outcome: r.outcome })) }, 'swept expired offers');
    }
    // Reconcile any order wedged mid-cascade (release committed but advanceCascade never
    // completed → awaiting_acceptance with no pending offer, which the expiry sweep can't see).
    const { recovered } = await sweepStalledCascades();
    if (recovered) log.warn({ recovered }, 'reconciled stalled cascades');
    // Worker health (monitoring Item 3): refresh the heartbeat AFTER the critical sweep ran. If the
    // sweep throws before this, the heartbeat goes stale → GET /api/health 503 → the uptime alert.
    await recordSweepHeartbeat(MONITORED_QUEUE);
  });

  await boss.work(QUEUES.invoiceSweep, async () => {
    const { issued } = await sweepDeliveredForInvoicing();
    if (issued) log.info({ issued }, 'issued invoices for delivered orders');
  });

  await boss.work(QUEUES.payoutSweep, async () => {
    const { created } = await sweepPaidForPayout();
    if (created) log.info({ created }, 'created payouts for paid invoices');
  });

  await boss.work(QUEUES.checkinSweep, async () => {
    // Escalate anomalies: detect, log the heartbeat, AND post each to the carrier's in-app
    // "Lintas" channel (deduped per shipment+reason). This is IN-APP only — NOT the 1.11-gated
    // outbound WhatsApp (notifyAnomaliesToCarriers imports no vendor). The board still surfaces them live.
    const { flagged } = await notifyAnomaliesToCarriers();
    if (flagged.length) {
      log.warn({ count: flagged.length, flagged: flagged.map((f) => ({ shipmentId: f.shipmentId, carrierId: f.carrierId, reason: f.reason })) }, 'check-in: shipments need a check');
    }
  });

  await boss.work(QUEUES.reputationSweep, async () => {
    // Durable catch-up: emit delivery reputation for any delivered/settled order whose
    // inline POD emit was lost. Idempotent + bounded; the score/board then self-heal.
    const { emitted } = await sweepDeliveredForReputation();
    if (emitted) log.info({ emitted }, 'reputation: emitted delivery signals');
  });

  await boss.work(QUEUES.reputationRecompute, async () => {
    // Self-heal cached-score drift from concurrent emits; also the post-retune restate.
    const { recomputed } = await sweepRecomputeCarrierScores();
    if (recomputed) log.info({ recomputed }, 'reputation: recomputed carrier scores');
  });

  await boss.work(QUEUES.fleetReadinessSweep, async () => {
    // Auto-return resting trucks whose down-window elapsed (offline→available). Outbound-incapable:
    // sweepReadinessReturns imports no vendor (1.11). A null unavailableUntil is never returned (P0 guard).
    const { returned } = await sweepReadinessReturns();
    if (returned) log.info({ returned }, 'readiness: auto-returned resting trucks');
  });

  // Recurring schedules (idempotent: re-scheduling the same key just updates it).
  await boss.schedule(QUEUES.offerSweep, SWEEP_CRON);
  await boss.schedule(QUEUES.invoiceSweep, INVOICE_CRON);
  await boss.schedule(QUEUES.payoutSweep, INVOICE_CRON);
  await boss.schedule(QUEUES.checkinSweep, CHECKIN_CRON);
  await boss.schedule(QUEUES.reputationSweep, REPUTATION_CRON);
  await boss.schedule(QUEUES.reputationRecompute, RECOMPUTE_CRON);
  await boss.schedule(QUEUES.fleetReadinessSweep, READINESS_CRON);
  log.info({ offerSweep: SWEEP_CRON, invoicePayout: INVOICE_CRON, checkin: CHECKIN_CRON, reputation: REPUTATION_CRON, recompute: RECOMPUTE_CRON, readiness: READINESS_CRON }, 'worker up — schedules registered');
}

main().catch(async (err) => {
  log.fatal({ err }, 'worker fatal');
  Sentry.captureException(err);
  await Sentry.flush(2000);
  process.exit(1);
});
