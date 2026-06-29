import { prisma } from '@/lib/db';
import { genId } from '@/lib/ids';
import { gps } from '@/vendors';
import { isValidMilestoneType, deadZoneActive, remainingRoadKm, etaHours, milestoneLabel, deriveDeadZone, LOCATING_MILESTONE_TYPES } from '@/lib/tracking';
import { driverShipment, carrierShipment } from '@/lib/shipment-auth';
import { logger } from '@/lib/log';
import type { MilestoneType } from '@lintas/types';

const tlog = logger('tracking');

/**
 * Tracking (M5, Slice B) — milestone ingest + the timeline read.
 *
 * A milestone is appended for any non-delivered shipment. A `gps_ping` is also
 * pushed through the GPS vendor wrapper (cost-metered). Dead-zone is derived for a
 * coordinate-less ping. Reads are bounded (review #7/#8): the timeline takes only
 * the most recent rows, last-known location is a single exact query, and the
 * dashboard's per-job latest is one indexed row per shipment.
 */

export type TrackError = 'shipment_not_found' | 'forbidden' | 'bad_state' | 'invalid_type';
type TrackResult = { ok: true } | { ok: false; error: TrackError };

const TIMELINE_LIMIT = 12; // most recent milestones shown to the customer/dispatcher

export interface MilestoneInput {
  type: string;
  lat?: number | null;
  lng?: number | null;
  isDeadZone?: boolean;
  buffered?: boolean; // captured offline, synced later
  recordedAt?: Date | null; // when it actually happened (may predate sync)
}

/* ----------------------------------------------------------------- write */

export async function recordMilestone(shipmentId: string, input: MilestoneInput): Promise<TrackResult> {
  if (!isValidMilestoneType(input.type)) return { ok: false, error: 'invalid_type' };
  const shp = await prisma.shipment.findUnique({ where: { id: shipmentId }, select: { state: true } });
  if (!shp) return { ok: false, error: 'shipment_not_found' };
  if (shp.state === 'delivered') return { ok: false, error: 'bad_state' }; // journey is over

  const lat = input.lat ?? null;
  const lng = input.lng ?? null;
  // A coordinate-less GPS ping IS a dead-zone marker (expected silence, not an alarm).
  const isDeadZone = deriveDeadZone(input.type, lat, input.isDeadZone);
  const recordedAt = input.recordedAt ?? new Date();

  if (input.type === 'gps_ping') {
    await gps.ingestPing({ shipmentId, lat, lng, recordedAt: recordedAt.toISOString() });
  }
  await prisma.milestone.create({
    data: {
      id: genId('milestone'), shipmentId, type: input.type as MilestoneType,
      lat, lng, isDeadZone, buffered: input.buffered ?? false, recordedAt,
    },
  });
  return { ok: true };
}

/* --------------------------------------------------- offline-buffered sync (Wave 4) */

/** A location ping captured offline on the driver's device, awaiting sync. */
export interface BufferedPing {
  lat?: number | null;
  lng?: number | null;
  isDeadZone?: boolean;
  recordedAt: string; // ISO — when it was actually captured (may predate the sync by hours)
}

/** Cap a single offline-buffer flush so a stale/huge queue can't ingest unboundedly. */
const MAX_BUFFERED_SYNC = 100;

/**
 * Bulk-ingest a driver's offline-buffered pings (Wave 4: tracking completeness). Each lands
 * as a `gps_ping` with `buffered=true` and its ORIGINAL `recordedAt`, so the timeline shows
 * where the truck actually was (the customer UI already renders the "tersimpan offline"
 * marker — nothing wrote `buffered=true` until now). One windowed write: a single state read
 * + one `createMany`, not a query per ping. A future `recordedAt` (a wrong device clock) is
 * clamped to server-now so it can't push the "latest locating ping" forward and silence the
 * check-in agent's overdue/silent alarm; a corrupt timestamp is skipped.
 *
 * Returns `accepted` = entries CONSUMED from the front of `pings` this call (= min(len, cap)),
 * distinct from `synced` = entries that actually landed. The caller removes exactly `accepted`
 * from its local queue and re-flushes the remainder, so the cap can NEVER silently drop overflow.
 * A delivered/missing shipment accepts the batch (so the device clears it) but records nothing.
 */
export async function recordBufferedPings(shipmentId: string, pings: BufferedPing[]): Promise<{ synced: number; accepted: number }> {
  const batch = pings.slice(0, MAX_BUFFERED_SYNC);
  if (batch.length === 0) return { synced: 0, accepted: 0 };
  // Read state ONCE (not per ping). A delivered shipment's journey is over — consume the
  // batch (so the client stops retrying) but record nothing.
  const shp = await prisma.shipment.findUnique({ where: { id: shipmentId }, select: { state: true } });
  if (!shp || shp.state === 'delivered') return { synced: 0, accepted: batch.length };

  const now = new Date();
  const rows = batch.flatMap((p) => {
    const recordedAt = new Date(p.recordedAt);
    if (Number.isNaN(recordedAt.getTime())) return []; // skip a corrupt buffer entry
    const lat = p.lat ?? null, lng = p.lng ?? null;
    return [{
      id: genId('milestone'), shipmentId, type: 'gps_ping' as MilestoneType, lat, lng,
      isDeadZone: deriveDeadZone('gps_ping', lat, p.isDeadZone), buffered: true,
      recordedAt: recordedAt > now ? now : recordedAt, // clamp a future client clock to server-now
    }];
  });
  if (rows.length > 0) {
    await prisma.milestone.createMany({ data: rows });
    // Forward the located pings to the GPS vendor (cost-metered), same as a live ping — but
    // BEST-EFFORT and AFTER the commit. The Milestone rows are the source of truth; throwing
    // here would make the client keep its buffer and re-flush the SAME pings, duplicating rows
    // (Milestone has no unique key). So a vendor failure is logged, never propagated. (The live
    // `recordMilestone` forwards BEFORE its single write, so it has no such re-flush window.)
    try {
      await Promise.all(rows.map((r) => gps.ingestPing({ shipmentId, lat: r.lat, lng: r.lng, recordedAt: r.recordedAt.toISOString() })));
    } catch (e) {
      tlog.error({ err: e, shipmentId, count: rows.length }, 'buffered ping vendor ingest failed (rows already persisted)');
    }
  }
  return { synced: rows.length, accepted: batch.length };
}

/* ----------------------------------------------------------------- read */

export interface TimelineEntry {
  type: string;
  label: string;
  lat: number | null;
  lng: number | null;
  isDeadZone: boolean;
  buffered: boolean;
  recordedAt: string;
}
export interface TrackingView {
  shipmentState: string;
  lastKnown: { lat: number; lng: number; recordedAt: string } | null;
  deadZone: boolean;
  etaHours: number | null;
  milestones: TimelineEntry[];
}

/**
 * Build a shipment's tracking timeline. Bounded: the most recent TIMELINE_LIMIT
 * rows for display + dead-zone, and a single exact query for the last real fix (so
 * a long dead-zone gap can't hide where the truck actually is). `knownState` lets
 * a caller that already loaded the shipment skip the re-fetch (review #7).
 */
export async function getShipmentTimeline(
  shipmentId: string,
  dest?: { lat: number | null; lng: number | null } | null,
  knownState?: string,
): Promise<TrackingView | null> {
  let state = knownState;
  if (state == null) {
    const shp = await prisma.shipment.findUnique({ where: { id: shipmentId }, select: { state: true } });
    if (!shp) return null;
    state = shp.state;
  }
  const [recent, lastFix] = await Promise.all([
    prisma.milestone.findMany({ where: { shipmentId }, orderBy: { recordedAt: 'desc' }, take: TIMELINE_LIMIT }),
    prisma.milestone.findFirst({ where: { shipmentId, lat: { not: null } }, orderBy: { recordedAt: 'desc' } }),
  ]);
  const milestones: TimelineEntry[] = recent.map((m) => ({
    type: m.type, label: milestoneLabel(m.type), lat: m.lat, lng: m.lng,
    isDeadZone: m.isDeadZone, buffered: m.buffered, recordedAt: m.recordedAt.toISOString(),
  }));
  const lastKnown = lastFix && lastFix.lat != null && lastFix.lng != null
    ? { lat: lastFix.lat, lng: lastFix.lng, recordedAt: lastFix.recordedAt.toISOString() }
    : null;
  const etaH = lastKnown && dest?.lat != null && dest?.lng != null
    ? etaHours(remainingRoadKm({ lat: lastKnown.lat, lng: lastKnown.lng }, { lat: dest.lat, lng: dest.lng }))
    : null;
  return { shipmentState: state, lastKnown, deadZone: deadZoneActive(milestones), etaHours: etaH, milestones };
}

/* ------------------------------------------------------------- auth wrappers */

/** Driver (join code) logs a milestone on their own shipment. */
export async function driverRecordMilestone(joinCode: string, shipmentId: string, input: MilestoneInput): Promise<TrackResult> {
  if (!(await driverShipment(joinCode, shipmentId))) return { ok: false, error: 'forbidden' };
  return recordMilestone(shipmentId, input);
}

/** Driver (join code) flushes their offline-buffered pings on their own shipment (Wave 4). */
export async function driverRecordBufferedPings(joinCode: string, shipmentId: string, pings: BufferedPing[]): Promise<{ ok: true; synced: number; accepted: number } | { ok: false; error: TrackError }> {
  if (!(await driverShipment(joinCode, shipmentId))) return { ok: false, error: 'forbidden' };
  const { synced, accepted } = await recordBufferedPings(shipmentId, pings);
  return { ok: true, synced, accepted };
}

/** Dispatcher tracking read for one of their shipments. */
export async function getCarrierShipmentTracking(carrierId: string, shipmentId: string): Promise<TrackingView | null> {
  const shp = await carrierShipment(carrierId, shipmentId);
  if (!shp) return null;
  const order = await prisma.order.findUnique({ where: { id: shp.orderId }, select: { destLat: true, destLng: true } });
  return getShipmentTimeline(shipmentId, order ? { lat: order.destLat, lng: order.destLng } : null, shp.state);
}

/**
 * Latest milestone per shipment (for the dispatcher board "Last update: …"). ONE windowed
 * query — `DISTINCT ON ("shipmentId")` over the (shipmentId, recordedAt) index emits the
 * newest row per shipment — instead of N parallel findFirst round-trips (Wave 3: bounded
 * reads before scale). Empty input short-circuits (no query).
 */
export async function latestMilestoneByShipment(shipmentIds: string[]): Promise<Map<string, { label: string; recordedAt: string; deadZone: boolean }>> {
  const out = new Map<string, { label: string; recordedAt: string; deadZone: boolean }>();
  if (shipmentIds.length === 0) return out;
  // Bind the id list as a plain array via `= ANY($1)`, NOT `IN (${Prisma.join(...)})`: under
  // Next's bundler the src-local generated client can be duplicated across chunks, so an
  // externally-built Prisma.Sql (from Prisma.join) fails $queryRaw's instanceof check and gets
  // bound as jsonb → "operator does not exist: text = jsonb". A bare array param avoids that.
  const rows = await prisma.$queryRaw<{ shipmentId: string; type: string; recordedAt: Date; isDeadZone: boolean }[]>`
    SELECT DISTINCT ON ("shipmentId") "shipmentId", "type"::text AS "type", "recordedAt", "isDeadZone"
    FROM "milestones"
    WHERE "shipmentId" = ANY(${shipmentIds})
    ORDER BY "shipmentId", "recordedAt" DESC
  `;
  for (const m of rows) {
    out.set(m.shipmentId, { label: milestoneLabel(m.type), recordedAt: m.recordedAt.toISOString(), deadZone: m.isDeadZone });
  }
  return out;
}

/**
 * Timestamp of the latest LOCATING ping per shipment (gps/town/crossing/ferry — the
 * driver reporting a position/leg, excluding exception/photo). A coordinate-less
 * dead-zone ping still counts here as engagement (the driver said "no signal here"),
 * so it resets the M8 check-in agent's "silence" clock. ONE windowed query — same
 * `DISTINCT ON ("shipmentId")` over the (shipmentId, recordedAt) index, filtered to the
 * locating types — instead of N findFirst round-trips (Wave 3). Empty input short-circuits.
 */
export async function latestLocatingByShipment(shipmentIds: string[]): Promise<Map<string, Date>> {
  const out = new Map<string, Date>();
  if (shipmentIds.length === 0) return out;
  const rows = await prisma.$queryRaw<{ shipmentId: string; recordedAt: Date }[]>`
    SELECT DISTINCT ON ("shipmentId") "shipmentId", "recordedAt"
    FROM "milestones"
    WHERE "shipmentId" = ANY(${shipmentIds})
      AND "type"::text = ANY(${[...LOCATING_MILESTONE_TYPES]})
    ORDER BY "shipmentId", "recordedAt" DESC
  `;
  for (const m of rows) out.set(m.shipmentId, m.recordedAt);
  return out;
}
