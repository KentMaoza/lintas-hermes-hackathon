'use server';

import { revalidatePath } from 'next/cache';
import { storage } from '@/vendors';
import { driverJoinPath } from '@/lib/dispatch';
import { driverConfirmLoaded, driverConfirmPod, driverReportException } from '@/lib/execution-repo';
import { driverRecordMilestone, driverRecordBufferedPings, type BufferedPing } from '@/lib/tracking-repo';
import { driverShipment } from '@/lib/shipment-auth';

/**
 * Driver field actions for the no-login job view. Auth is the join code itself
 * (the bearer credential in the URL): every action re-verifies, via the repo, that
 * this code's driver owns the shipment before any state change.
 *
 * Photos: the client signals "a photo was attached" and the action mints a
 * `file_ref` through the storage wrapper (stubbed in dev). The raw bytes are not
 * shipped through the action — the real presigned-upload path is a deploy-time
 * wiring behind the same wrapper.
 */

export type DriverActionResult = { ok: true } | { ok: false; error: string };

export async function confirmLoaded(
  joinCode: string,
  shipmentId: string,
  tonnage: number | null,
  photoAttached: boolean,
): Promise<DriverActionResult> {
  // Authorize + check state BEFORE minting a photo, so a forbidden / wrong-state /
  // already-loaded confirm never orphans a storage object (review #1).
  const shp = await driverShipment(joinCode, shipmentId);
  if (!shp) return { ok: false, error: 'forbidden' };
  if (shp.state === 'in_transit' || shp.state === 'delivered') return { ok: true }; // already loaded — idempotent, no upload
  if (shp.state !== 'assigned' && shp.state !== 'loading') return { ok: false, error: 'bad_state' };

  let photoRef: string | null = null;
  if (photoAttached) {
    const { fileRef } = await storage.putPhoto({ kind: 'weighbridge', ref: shipmentId });
    photoRef = fileRef;
  }
  const r = await driverConfirmLoaded(joinCode, shipmentId, { tonnage, photoRef });
  if (!r.ok) return { ok: false, error: r.error };
  revalidatePath(driverJoinPath(joinCode));
  return { ok: true };
}

export async function confirmPod(
  joinCode: string,
  shipmentId: string,
  photoAttached: boolean,
): Promise<DriverActionResult> {
  const shp = await driverShipment(joinCode, shipmentId);
  if (!shp) return { ok: false, error: 'forbidden' };
  if (shp.state === 'delivered') return { ok: true }; // already delivered — idempotent, no upload
  if (shp.state !== 'in_transit') return { ok: false, error: 'bad_state' };

  let photoRef: string | null = null;
  if (photoAttached) {
    const { fileRef } = await storage.putPhoto({ kind: 'pod', ref: shipmentId });
    photoRef = fileRef;
  }
  const r = await driverConfirmPod(joinCode, shipmentId, { photoRef });
  if (!r.ok) return { ok: false, error: r.error };
  revalidatePath(driverJoinPath(joinCode));
  return { ok: true };
}

export async function reportException(
  joinCode: string,
  shipmentId: string,
  type: string,
  note: string,
): Promise<DriverActionResult> {
  const r = await driverReportException(joinCode, shipmentId, { type, note: note.trim() || null });
  if (!r.ok) return { ok: false, error: r.error };
  revalidatePath(driverJoinPath(joinCode));
  return { ok: true };
}

/* ----------------------------- tracking milestones (Slice B) ------------------- */

/** Driver sends their current GPS location (from the browser geolocation). */
export async function sendLocation(joinCode: string, shipmentId: string, lat: number, lng: number): Promise<DriverActionResult> {
  const r = await driverRecordMilestone(joinCode, shipmentId, { type: 'gps_ping', lat, lng });
  if (!r.ok) return { ok: false, error: r.error };
  revalidatePath(driverJoinPath(joinCode));
  return { ok: true };
}

/**
 * Sync the driver's offline-buffered location pings (Wave 4). Called from the client when
 * connectivity returns; records each with its original capture time + `buffered=true`.
 * Returns the synced count so the device knows it can clear its local queue.
 */
export async function syncBufferedPings(
  joinCode: string,
  shipmentId: string,
  pings: BufferedPing[],
): Promise<{ ok: true; synced: number; accepted: number } | { ok: false; error: string }> {
  const r = await driverRecordBufferedPings(joinCode, shipmentId, pings);
  if (!r.ok) return { ok: false, error: r.error };
  if (r.synced > 0) revalidatePath(driverJoinPath(joinCode));
  return { ok: true, synced: r.synced, accepted: r.accepted };
}

/** Driver marks they are in a no-signal area (a coordinate-less ping = dead zone). */
export async function markDeadZone(joinCode: string, shipmentId: string): Promise<DriverActionResult> {
  const r = await driverRecordMilestone(joinCode, shipmentId, { type: 'gps_ping', lat: null, lng: null, isDeadZone: true });
  if (!r.ok) return { ok: false, error: r.error };
  revalidatePath(driverJoinPath(joinCode));
  return { ok: true };
}

/** Driver logs a hand milestone (town anchor / crossing / ferry-barge handoff). */
export async function markMilestone(joinCode: string, shipmentId: string, type: string): Promise<DriverActionResult> {
  const r = await driverRecordMilestone(joinCode, shipmentId, { type });
  if (!r.ok) return { ok: false, error: r.error };
  revalidatePath(driverJoinPath(joinCode));
  return { ok: true };
}
