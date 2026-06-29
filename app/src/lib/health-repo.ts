import { prisma } from '@/lib/db';

/**
 * Worker health heartbeat (monitoring, BUILD-PLAN-MONITORING Item 3). The worker refreshes
 * `lastRunAt` for the monitored sweep after each successful run; GET /api/health reads it to detect
 * a stalled worker (a dead worker silently stops the offer countdown — invariant #2). Ops-only: no
 * domain data, no PII. The key is a plain label so the read path stays free of pg-boss.
 */

/** The sweep we monitor for liveness: the time-critical offer countdown (the worker runs it every 1 min). */
export const MONITORED_QUEUE = 'offer.sweep';

/** Refresh the heartbeat for a sweep queue (called at the end of the sweep handler). */
export async function recordSweepHeartbeat(queue: string): Promise<void> {
  const now = new Date();
  await prisma.workerHeartbeat.upsert({
    where: { queue },
    update: { lastRunAt: now },
    create: { queue, lastRunAt: now },
  });
}

/** Age of a queue's last heartbeat in ms, or null if it has never run. */
export async function heartbeatAgeMs(queue: string): Promise<number | null> {
  const hb = await prisma.workerHeartbeat.findUnique({ where: { queue } });
  return hb ? Date.now() - hb.lastRunAt.getTime() : null;
}
