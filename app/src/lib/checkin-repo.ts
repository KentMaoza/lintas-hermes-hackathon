import { prisma } from '@/lib/db';
import { ACTIVE_SHIPMENT_STATES } from '@/lib/dispatch';
import { latestLocatingByShipment } from '@/lib/tracking-repo';
import { assessShipmentHealth, anomalyMessage, type AnomalyReason } from '@/lib/anomaly';
import { safePostSystemMessage } from '@/lib/system-channel-repo';
import { noticeAnomaly } from '@/lib/system-notify';
import { logger } from '@/lib/log';
import type { ShipmentState } from '@lintas/types';

const clog = logger('checkin');

/**
 * Check-in agent (M8, Slice A) — the DB side: read the live tracking spine and run
 * each active shipment through the pure `anomaly` assessor. Derived-on-read, so there
 * is NO schema change and nothing to keep in sync — the dashboard badge and the
 * worker sweep both compute health live from milestones + timestamps.
 *
 * The OUTBOUND escalation (auto-WhatsApp the dispatcher) is deliberately NOT wired:
 * automated outbound messaging is OPEN (DECISIONS 1.11) and gated off, exactly like
 * M6's auto-disburse on 1.6. The safe escalations that ship are IN-APP: the dispatcher
 * board shows a "Needs check" badge, the worker logs a heartbeat, AND the worker posts
 * each anomaly to the carrier's in-app "Lintas" channel (`notifyAnomaliesToCarriers`,
 * BUILD-PLAN-CHAT-WHATSAPP.md) — a system-channel write, NOT the 1.11-gated WhatsApp
 * (it imports no vendor; `safePostSystemMessage` is in-app only).
 */

/** A flagged shipment (an anomaly the dispatcher should check). */
export interface ShipmentAnomaly {
  shipmentId: string;
  carrierId: string;
  reason: AnomalyReason;
  sinceHours: number;
  message: string;
}

/** The shipment columns the assessor needs — one source of truth for both DB reads below. */
const ASSESSABLE_SELECT = {
  id: true, carrierId: true, orderId: true, state: true, createdAt: true, weighbridgeInAt: true,
} as const;

interface Assessable {
  id: string;
  carrierId: string;
  orderId: string;
  state: string;
  createdAt: Date;
  weighbridgeInAt: Date | null;
}

/**
 * Cap the worker's active-shipment scan. Bounded by the active set (tiny in the pilot)
 * so the heartbeat sweep can't fan out unboundedly as volume grows (Wave 3). If the cap
 * is ever hit, the scan logs it (no silent truncation) and the next run picks up the rest.
 */
const MAX_ACTIVE_SCAN = 1000;

/**
 * One assessor input row, with the order's timing already resolved onto the shipment.
 * This IS the public shape `anomaliesForJobs` accepts — `ActiveJob` (dispatch-repo) is a
 * superset, so the dispatch board passes its jobs straight through with no remap.
 */
export interface AssessRow {
  shipmentId: string;
  carrierId: string;
  state: string;
  assignedAt: Date;
  shipDate: Date | null;
  loadedAt: Date | null;
  etaMaxDays: number | null;
}

/**
 * PURE core: run pre-resolved rows + the last-locating map through the anomaly assessor
 * → a map keyed by shipmentId of the anomalies only (healthy shipments absent). No DB —
 * both the DB-loading `assess` and the dashboard's `anomaliesForJobs` feed this, so the
 * two surfaces can't drift in how they judge health.
 */
function assessRows(rows: AssessRow[], lastLocating: Map<string, Date>, now: Date): Map<string, ShipmentAnomaly> {
  const out = new Map<string, ShipmentAnomaly>();
  for (const r of rows) {
    const health = assessShipmentHealth({
      state: r.state as ShipmentState,
      now,
      assignedAt: r.assignedAt,
      shipDate: r.shipDate,
      loadedAt: r.loadedAt,
      lastLocatingPingAt: lastLocating.get(r.shipmentId) ?? null,
      etaMaxDays: r.etaMaxDays,
    });
    if (health.reason) {
      out.set(r.shipmentId, {
        shipmentId: r.shipmentId,
        carrierId: r.carrierId,
        reason: health.reason,
        sinceHours: health.sinceHours,
        message: anomalyMessage(health.reason, health.sinceHours),
      });
    }
  }
  return out;
}

/**
 * Assess a set of already-loaded shipments → the flagged map. Loads the orders' ETA +
 * ship date and the latest locating ping per shipment (both bounded), then applies the
 * pure `assessRows`. `now` is injectable for deterministic tests.
 */
async function assess(shipments: Assessable[], now: Date): Promise<Map<string, ShipmentAnomaly>> {
  if (shipments.length === 0) return new Map();
  const orderIds = [...new Set(shipments.map((s) => s.orderId))];
  const [orders, lastLocating] = await Promise.all([
    prisma.order.findMany({ where: { id: { in: orderIds } }, select: { id: true, etaMaxDays: true, shipDate: true } }),
    latestLocatingByShipment(shipments.map((s) => s.id)),
  ]);
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const rows: AssessRow[] = shipments.map((s) => {
    const order = orderById.get(s.orderId);
    return {
      shipmentId: s.id, carrierId: s.carrierId, state: s.state,
      assignedAt: s.createdAt, shipDate: order?.shipDate ?? null,
      loadedAt: s.weighbridgeInAt, etaMaxDays: order?.etaMaxDays ?? null,
    };
  });
  return assessRows(rows, lastLocating, now);
}

/**
 * Anomalies for the dispatch board's ALREADY-LOADED jobs (Wave 3). `listActiveJobsForCarrier`
 * now exposes each job's state + timing fields (its `ActiveJob` is a superset of `AssessRow`),
 * so this fetches ONLY the last-locating ping per shipment (one windowed query) and runs the
 * pure assessor — no shipment/order re-fetch (it dropped the redundant `findMany` the old
 * `anomaliesForShipments` did on the board path). Returns the flagged ones only.
 */
export async function anomaliesForJobs(jobs: AssessRow[], now: Date = new Date()): Promise<Map<string, ShipmentAnomaly>> {
  if (jobs.length === 0) return new Map();
  const lastLocating = await latestLocatingByShipment(jobs.map((j) => j.shipmentId));
  return assessRows(jobs, lastLocating, now);
}

/**
 * Anomalies for a given set of shipment ids — loads the shipments itself (the by-ids reader;
 * used by tests + any caller that has only ids, and the reference `anomaliesForJobs` is proven
 * equal to). The dispatch board uses `anomaliesForJobs` instead, which skips this re-fetch.
 * Returns a map of the flagged ones only.
 */
export async function anomaliesForShipments(
  shipmentIds: string[],
  now: Date = new Date(),
): Promise<Map<string, ShipmentAnomaly>> {
  if (shipmentIds.length === 0) return new Map();
  const shipments = await prisma.shipment.findMany({
    where: { id: { in: shipmentIds }, state: { in: [...ACTIVE_SHIPMENT_STATES] } },
    select: ASSESSABLE_SELECT,
  });
  return assess(shipments, now);
}

/**
 * Scan active shipments across carriers for anomalies — the worker sweep's read. Bounded
 * to MAX_ACTIVE_SCAN, oldest-first so the stalest jobs surface first (and are the ones kept
 * if the cap is hit); the locating-ping read is one windowed query, not a per-shipment fan-out
 * (Wave 3). Returns the flagged shipments as a flat list; `cappedAt` is set when the cap bit.
 */
export async function scanActiveShipmentsForAnomalies(now: Date = new Date()): Promise<ShipmentAnomaly[]> {
  // Fetch one past the cap so we can tell "exactly MAX, all scanned" from "more remain,
  // truncated" — and only warn (no silent truncation) in the latter case.
  const fetched = await prisma.shipment.findMany({
    where: { state: { in: [...ACTIVE_SHIPMENT_STATES] } },
    select: ASSESSABLE_SELECT,
    orderBy: { createdAt: 'asc' },
    take: MAX_ACTIVE_SCAN + 1,
  });
  const truncated = fetched.length > MAX_ACTIVE_SCAN;
  if (truncated) {
    clog.warn({ cap: MAX_ACTIVE_SCAN }, 'active-shipment scan hit the cap — oldest scanned, the rest follow next run');
  }
  const shipments = truncated ? fetched.slice(0, MAX_ACTIVE_SCAN) : fetched;
  const flagged = await assess(shipments, now);
  return [...flagged.values()];
}

/**
 * Worker escalation (BUILD-PLAN-CHAT-WHATSAPP.md, Slice 2): scan for anomalies and post each to the
 * flagged carrier's in-app "Lintas" channel. IN-APP only — this is NOT the 1.11-gated outbound
 * WhatsApp; `safePostSystemMessage` imports no vendor and is non-fatal. Deduped per (shipment,
 * reason), so the 15-minute re-scan can't re-notify a still-open anomaly. Returns the flagged set
 * (so the worker keeps its heartbeat log) + how many posts were attempted.
 */
export async function notifyAnomaliesToCarriers(now: Date = new Date()): Promise<{ flagged: ShipmentAnomaly[]; posted: number }> {
  const flagged = await scanActiveShipmentsForAnomalies(now);
  for (const a of flagged) {
    const n = noticeAnomaly(a.shipmentId, a.reason, a.message);
    await safePostSystemMessage(a.carrierId, n.body, n.dedupKey);
  }
  return { flagged, posted: flagged.length };
}
