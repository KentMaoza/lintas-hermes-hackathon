import { prisma } from '@/lib/db';
import { blendEtaWithHistory, type EtaRange } from '@/lib/eta';

/**
 * Lane-history ETA (M8) — the DB side. Reads real completed-load transit times for a
 * lane and feeds them to the pure `blendEtaWithHistory`. Pure logic lives in `eta.ts`;
 * this is the bounded data fetch (mirrors the reputation.ts / reputation-repo.ts split).
 *
 * A lane is the exact origin→destination kota pair. During the pilot a lane has zero
 * completed loads, so this returns no samples and the ETA gracefully falls back to the
 * distance heuristic — the feature only sharpens the promise once real loads exist.
 */

const DAY_MS = 86_400_000;
/** Cap the history window: recent completed loads predict better + keep the read bounded. */
const MAX_LANE_SAMPLES = 20;
const MAX_LANE_ORDERS = 200;

/**
 * Observed transit times (in days, loaded→delivered) for completed loads on a lane,
 * most recent first. Bounded: a capped scan of the lane's finished orders, then their
 * delivered shipments with both a weighbridge-in and a POD timestamp.
 */
export async function completedLaneTransits(originKota: string, destKota: string): Promise<number[]> {
  if (!originKota || !destKota) return [];
  const orders = await prisma.order.findMany({
    where: { originKota, destKota, state: { in: ['delivered', 'settled'] } },
    select: { id: true },
    // Most-recent orders first, so the capped window is the latest history — not an
    // arbitrary physical-order slice once a lane has more than MAX_LANE_ORDERS loads.
    orderBy: { createdAt: 'desc' },
    take: MAX_LANE_ORDERS,
  });
  if (orders.length === 0) return [];
  const shipments = await prisma.shipment.findMany({
    where: {
      orderId: { in: orders.map((o) => o.id) },
      state: 'delivered',
      weighbridgeInAt: { not: null },
      podAt: { not: null },
    },
    select: { weighbridgeInAt: true, podAt: true },
    orderBy: { podAt: 'desc' },
    take: MAX_LANE_SAMPLES,
  });
  return shipments
    .map((s) => (s.podAt!.getTime() - s.weighbridgeInAt!.getTime()) / DAY_MS)
    .filter((d) => d > 0);
}

/**
 * The ETA range to promise for a lane: lane history when there's enough, else the
 * distance heuristic. This is what's persisted on the order (etaMin/MaxDays) and what
 * the M7 reputation timeliness signal later judges the completed load against.
 */
export async function etaForLane(originKota: string, destKota: string, distanceKm: number): Promise<EtaRange> {
  const transits = await completedLaneTransits(originKota, destKota);
  return blendEtaWithHistory(distanceKm, transits);
}
