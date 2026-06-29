'use server';

import { headers } from 'next/headers';
import { requireSession, AuthError } from '@/lib/auth';
import { getMyCarrier } from '@/lib/carrier-repo';
import { prisma } from '@/lib/db';
import { normalizeJoinCode } from '@/lib/onboarding';
import { storage } from '@/vendors/storage';
import { clientIp } from '@/lib/join-throttle';
import { throttleMessageSend } from '@/lib/message-throttle';
import {
  getDriverThreadView, getDriverGroupView, getCarrierDriverThreadView, getCarrierGroupThreadView,
  driverSendMessage, driverGroupSend, carrierSendToDriver, carrierGroupSend,
  getCustomerThreadView, getCarrierCustomerThreadView, customerSendMessage, carrierSendToCustomer,
  markThreadRead, listCarrierThreads, type ThreadView, type ChatSummary,
} from '@/lib/messaging-repo';
import { getCarrierSystemThreadView } from '@/lib/system-channel-repo';
import type { SenderRole } from '@/lib/messaging';
import { logger } from '@/lib/log';
import { captureError } from '@/lib/observability';

/**
 * Messaging server actions (M10). Thin auth-gated transport over messaging-repo (which re-checks
 * ownership on BOTH read and send). NO outbound (1.11) — in-app only. Bodies are never logged.
 */

type Send = { ok: boolean; error?: string };

function sendFail(e: unknown): Send {
  if (e instanceof AuthError) return { ok: false, error: e.code };
  captureError(e, 'messaging');
  logger('messaging').error({ err: e }, 'messaging action failed'); // never the body
  return { ok: false, error: 'unknown_error' };
}

async function myCarrierId(): Promise<string> {
  const s = await requireSession();
  const c = await getMyCarrier(s.accountId);
  if (!c) throw new AuthError('forbidden');
  return c.id;
}

type Upload = { ok: boolean; ref?: string; presignedUrl?: string; error?: string };

/** Resolve a short-lived presigned GET URL for each REAL (non-stub) image ref so the client can
 *  render an <img> — server-trusted, never an <img> from a client-supplied string (PDP). Stub refs
 *  (storage off) stay null → the bubble falls back to the "📷 Foto" chip. Inherits the caller's
 *  thread auth (this wraps the already-auth-gated reloads). */
async function hydrateImages(view: ThreadView | null): Promise<ThreadView | null> {
  if (!view) return view;
  const messages = await Promise.all(
    view.messages.map(async (m) =>
      m.imageRef && !m.imageRef.startsWith('stub://')
        ? { ...m, imageUrl: await storage.getPhotoUrl(m.imageRef) }
        : m),
  );
  return { ...view, messages };
}

/** Mint a presigned PUT for a chat image — carrier + customer (both session-backed). The ref is
 *  SERVER-minted (the client never invents it); the client PUTs the bytes, then passes ref to send.
 *  With storage stubbed (dev) putPhoto returns a stub ref + no URL → the message stays a chip. */
export async function uploadChatImage(contentType: string): Promise<Upload> {
  try {
    await requireSession();
    const { fileRef, presignedPutUrl } = await storage.putPhoto({ kind: 'chat', contentType });
    return { ok: true, ref: fileRef, presignedUrl: presignedPutUrl };
  } catch (e) { return sendFail(e); }
}

/** Driver (no-login) chat-image upload — the same per-(ip,code) throttle + a live-driver check as
 *  the driver send path, since the join code is a bearer credential. */
export async function driverUploadChatImage(joinCode: string, contentType: string): Promise<Upload> {
  try {
    const code = normalizeJoinCode(joinCode);
    if (!code) return { ok: false, error: 'forbidden' };
    if (throttleMessageSend(clientIp(await headers()), code)) return { ok: false, error: 'rate_limited' };
    const driver = await prisma.driver.findFirst({ where: { joinCode: code, deletedAt: null }, select: { id: true } });
    if (!driver) return { ok: false, error: 'forbidden' };
    const { fileRef, presignedPutUrl } = await storage.putPhoto({ kind: 'chat', ref: driver.id, contentType });
    return { ok: true, ref: fileRef, presignedUrl: presignedPutUrl };
  } catch (e) { return sendFail(e); }
}

/* ---- carrier↔driver: driver side (no-login, join code is the bearer auth) ----
   The standing thread (D-SUPIR-2) replaces the per-shipment thread: keyed only by the join code
   (no shipmentId), it survives idle/delivered. The view marks itself read internally (it resolves
   the driver, the only one who knows the per-driver cursor's driverId). The Group armada (D-SUPIR-3)
   is the same bearer auth on the per-ekspedisi group thread. */
export async function driverChatReload(joinCode: string): Promise<ThreadView | null> {
  try { return await hydrateImages(await getDriverThreadView(joinCode)); }
  catch (e) { logger('messaging').error({ err: e }, 'driver reload failed'); return null; }
}
export async function driverChatSend(joinCode: string, body: string, imageRef?: string | null): Promise<Send> {
  try {
    // Send throttle FIRST (Wave 0 / D-SUPIR-4a): the join code is a no-login bearer credential, so
    // the write path is rate-bounded before any auth/DB work.
    if (throttleMessageSend(clientIp(await headers()), joinCode)) return { ok: false, error: 'rate_limited' };
    return await driverSendMessage(joinCode, body, imageRef);
  } catch (e) { return sendFail(e); }
}
export async function driverGroupReload(joinCode: string): Promise<ThreadView | null> {
  try { return await hydrateImages(await getDriverGroupView(joinCode)); }
  catch (e) { logger('messaging').error({ err: e }, 'driver group reload failed'); return null; }
}
export async function driverGroupChatSend(joinCode: string, body: string, imageRef?: string | null): Promise<Send> {
  try {
    if (throttleMessageSend(clientIp(await headers()), joinCode)) return { ok: false, error: 'rate_limited' };
    return await driverGroupSend(joinCode, body, imageRef);
  } catch (e) { return sendFail(e); }
}

/* ---- carrier↔driver: carrier side (session) — keyed by driverId (the standing relationship) ---- */
export async function carrierDriverReload(driverId: string): Promise<ThreadView | null> {
  try { const id = await myCarrierId(); const v = await getCarrierDriverThreadView(id, driverId); if (v) await markThreadRead(v.threadId, 'carrier'); return await hydrateImages(v); }
  catch (e) { logger('messaging').error({ err: e }, 'carrier-driver reload failed'); return null; }
}
export async function carrierDriverSend(driverId: string, body: string, imageRef?: string | null): Promise<Send> {
  try { return await carrierSendToDriver(await myCarrierId(), driverId, body, imageRef); } catch (e) { return sendFail(e); }
}

/* ---- Group armada: carrier side (session) ---- */
export async function carrierGroupReload(): Promise<ThreadView | null> {
  try { const id = await myCarrierId(); const v = await getCarrierGroupThreadView(id); if (v) await markThreadRead(v.threadId, 'carrier'); return await hydrateImages(v); }
  catch (e) { logger('messaging').error({ err: e }, 'carrier group reload failed'); return null; }
}
export async function carrierGroupChatSend(body: string, imageRef?: string | null): Promise<Send> {
  try { return await carrierGroupSend(await myCarrierId(), body, imageRef); } catch (e) { return sendFail(e); }
}

/** All the carrier's conversations (the dashboard "Pesan" center list). */
export async function carrierThreadList(): Promise<ChatSummary[]> {
  try { return await listCarrierThreads(await myCarrierId()); }
  catch (e) { logger('messaging').error({ err: e }, 'carrier thread list failed'); return []; }
}

/* ---- "Lintas" system channel: carrier side (READ-ONLY, session) ---- */
/** The carrier's pinned Lintas notification channel. One-directional — Lintas posts, the carrier
 *  reads (no send action). Opening it marks it read. */
export async function carrierSystemReload(): Promise<ThreadView | null> {
  try { const id = await myCarrierId(); const v = await getCarrierSystemThreadView(id); await markThreadRead(v.threadId, 'carrier'); return v; }
  catch (e) { logger('messaging').error({ err: e }, 'carrier-system reload failed'); return null; }
}

/* ---- carrier↔customer: carrier side (session) ---- */
export async function carrierCustomerReload(orderId: string): Promise<ThreadView | null> {
  try { const id = await myCarrierId(); const v = await getCarrierCustomerThreadView(id, orderId); if (v) await markThreadRead(v.threadId, 'carrier'); return await hydrateImages(v); }
  catch (e) { logger('messaging').error({ err: e }, 'carrier-customer reload failed'); return null; }
}
export async function carrierCustomerSend(orderId: string, body: string, imageRef?: string | null): Promise<Send> {
  try { return await carrierSendToCustomer(await myCarrierId(), orderId, body, imageRef); } catch (e) { return sendFail(e); }
}

/* ---- carrier↔customer: customer side (session) ---- */
export async function customerChatReload(orderId: string): Promise<ThreadView | null> {
  try { const s = await requireSession(); const v = await getCustomerThreadView(s.accountId, orderId); if (v) await markThreadRead(v.threadId, 'customer'); return await hydrateImages(v); }
  catch (e) { logger('messaging').error({ err: e }, 'customer reload failed'); return null; }
}
export async function customerChatSend(orderId: string, body: string, imageRef?: string | null): Promise<Send> {
  try { const s = await requireSession(); return await customerSendMessage(s.accountId, orderId, body, imageRef); } catch (e) { return sendFail(e); }
}

export type { ThreadView, ChatSummary };
export type { SenderRole };
