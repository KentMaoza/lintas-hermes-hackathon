import { NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { heartbeatAgeMs, MONITORED_QUEUE } from '@/lib/health-repo';

/**
 * Public, unauthenticated health probe for an external uptime monitor (monitoring Item 3). Returns
 * 200 when the app can reach Postgres AND the worker's offer sweep ran recently; 503 otherwise —
 * DB unreachable OR a stalled worker (a dead worker silently stops the offer countdown, invariant
 * #2). Returns only status + an age, never any PII.
 */
export const dynamic = 'force-dynamic';

// The offer sweep runs every 1 min; flag stale after 3 min (a couple of missed ticks).
const STALE_MS = 3 * 60 * 1000;

export async function GET(): Promise<NextResponse> {
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    return NextResponse.json({ status: 'db_unreachable', appUp: false }, { status: 503 });
  }

  let ageMs: number | null = null;
  let readFailed = false;
  try {
    ageMs = await heartbeatAgeMs(MONITORED_QUEUE);
  } catch {
    readFailed = true;
  }

  // No heartbeat yet (and the read worked) = the worker hasn't run its first sweep — a cold start /
  // fresh deploy, NOT "down". Report 200 so a routine deploy doesn't false-page; a worker that ran
  // then DIED still trips 503 below (its heartbeat exists and then goes stale).
  if (ageMs === null && !readFailed) {
    return NextResponse.json(
      { status: 'worker_starting', appUp: true, worker: { queue: MONITORED_QUEUE, lastRunAgeMs: null, staleThresholdMs: STALE_MS }, ts: new Date().toISOString() },
      { status: 200 },
    );
  }
  const workerStale = ageMs === null || ageMs > STALE_MS;

  return NextResponse.json(
    {
      status: workerStale ? 'worker_stale' : 'ok',
      appUp: true,
      worker: { queue: MONITORED_QUEUE, lastRunAgeMs: ageMs, staleThresholdMs: STALE_MS },
      ts: new Date().toISOString(),
    },
    { status: workerStale ? 503 : 200 },
  );
}
