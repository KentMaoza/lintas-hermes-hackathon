import { prisma } from '@/lib/db';
import { genId } from '@/lib/ids';
import { isUniqueViolation } from '@/lib/prisma-errors';
import { logger } from '@/lib/log';
import { cleanBody, SYSTEM_SENDER_NAME, type MessageView, type ThreadView } from '@/lib/messaging';
import type { Thread } from '@/generated/prisma';

/**
 * The pinned "Lintas" system/notification channel (BUILD-PLAN-CHAT-WHATSAPP.md). One thread per
 * carrier (ThreadKind 'system', no order); Lintas POSTS, the carrier READS — one-directional, the
 * carrier never replies. Reuses the M10 Thread/Message tables; the carrier is the sole reader so
 * the existing `carrierLastReadAt` cursor drives unread.
 *
 * STRUCTURAL 1.11 GATE: this module is the system-message WRITER that domain repos/actions call,
 * so it MUST stay outbound-incapable. It imports ONLY leaf utilities (db / ids / prisma-errors /
 * log) + the PURE @/lib/messaging — never @/vendors (no whatsapp/push), and never @/lib/messaging-repo
 * or @/lib/customer-repo (that would form the messaging-repo→customer-repo→settlement-repo cycle when
 * settlement-repo calls postSystemMessage). Enforced by a static import-guard test. In-app delivery
 * only; unread is derived-on-read; NO cron here. Any future "you have a Lintas message" push is a
 * SEPARATE, explicitly-1.11-gated function (the §4 closed-app-ring OPEN).
 *
 * PDP: message bodies are NEVER logged (ids/dedupKey/counts only — dedupKey is an event ref like
 * "paid:inv_…", not PII). Copy is name/ids-only (no counterparty phone, no commission split) — the
 * caller's responsibility, asserted by the emit tests.
 */
const slog = logger('system-channel');

const toView = (m: { id: string; senderRole: string; senderName: string; body: string; sentAt: Date }): MessageView =>
  ({ id: m.id, senderRole: m.senderRole, senderName: m.senderName, body: m.body, sentAt: m.sentAt.toISOString() });

/** Resolve (create if missing) the carrier's single system thread. Idempotent under a concurrent
 *  first-open: the loser gets P2002 on `thread_system_carrier_unique` and re-finds the winner. */
export async function getOrCreateSystemThread(carrierId: string): Promise<Thread> {
  const existing = await prisma.thread.findFirst({ where: { kind: 'system', carrierId } });
  if (existing) return existing;
  try {
    return await prisma.thread.create({ data: { id: genId('thread'), kind: 'system', carrierId, orderId: null } });
  } catch (e) {
    if (isUniqueViolation(e)) {
      const t = await prisma.thread.findFirst({ where: { kind: 'system', carrierId } });
      if (t) return t;
    }
    throw e;
  }
}

/**
 * Post a Lintas system message to a carrier's pinned channel. Idempotent on `dedupKey` (a stable
 * per-event ref like "offer:ofr_…" / "paid:inv_…" / "anomaly:shp_…:silent") so an event that fires
 * from both an in-request path AND a retrying webhook/sweep posts at most once. In-app only — no
 * vendor. Returns `deduped` when the post was a no-op. Callers should still wrap this non-fatally:
 * a system post must NEVER undo the business transition that triggered it.
 */
export async function postSystemMessage(carrierId: string, body: string, dedupKey?: string): Promise<{ ok: boolean; deduped?: boolean }> {
  const cleaned = cleanBody(body);
  if (!cleaned.ok) return { ok: false };
  // Common-case dedup (sweeps/retries re-fire the same event): skip the insert — and its
  // unique-violation error log — if this event already posted. The unique index on dedupKey is the
  // race-safe authority; this pre-check just avoids the noisy P2002 in the overwhelmingly common case.
  // No key (a state-machine-guarded once-only event, e.g. an admin verify) → always posts (null is distinct).
  if (dedupKey) {
    const already = await prisma.message.findFirst({ where: { dedupKey }, select: { id: true } });
    if (already) return { ok: true, deduped: true };
  }
  const thread = await getOrCreateSystemThread(carrierId);
  try {
    await prisma.message.create({
      data: { id: genId('message'), threadId: thread.id, senderRole: 'system', senderName: SYSTEM_SENDER_NAME, body: cleaned.body, dedupKey: dedupKey ?? null },
    });
    slog.info({ carrierId, threadId: thread.id, dedupKey }, 'system message posted'); // ids/keys only — NEVER the body (PDP)
    return { ok: true };
  } catch (e) {
    // Race backstop: a concurrent post inserted the same key between the pre-check and here.
    if (dedupKey && isUniqueViolation(e)) { slog.info({ carrierId, dedupKey }, 'system message deduped'); return { ok: true, deduped: true }; }
    throw e;
  }
}

/**
 * Non-fatal wrapper for the domain emit sites (offer / settlement / admin / anomaly): a
 * system-notification failure must NEVER undo the business transition that triggered it (mirrors
 * the lifecycle-events non-fatal contract). Always call THIS from a domain repo/action, after the
 * state-transition commits.
 */
export async function safePostSystemMessage(carrierId: string, body: string, dedupKey?: string): Promise<void> {
  try { await postSystemMessage(carrierId, body, dedupKey); }
  catch (e) { slog.error({ err: e, carrierId, dedupKey }, 'system message post failed (non-fatal)'); }
}

/** Carrier's read-only view of its Lintas channel (session carrier). Always `closed:true` — the
 *  carrier never replies (one-directional), so the composer is hidden. NAME-only ("Lintas"). */
export async function getCarrierSystemThreadView(carrierId: string): Promise<ThreadView> {
  const thread = await getOrCreateSystemThread(carrierId);
  const rows = await prisma.message.findMany({ where: { threadId: thread.id }, orderBy: { sentAt: 'asc' } });
  const cursor = thread.carrierLastReadAt ? thread.carrierLastReadAt.getTime() : 0;
  // The carrier is the sole reader; everything not authored by the carrier (i.e. the 'system' posts) counts.
  const unread = rows.reduce((n, m) => (m.senderRole !== 'carrier' && m.sentAt.getTime() > cursor ? n + 1 : n), 0);
  return { threadId: thread.id, kind: thread.kind, otherName: SYSTEM_SENDER_NAME, closed: true, messages: rows.map(toView), unread };
}
