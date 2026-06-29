/**
 * In-app messaging (M10) — pure domain logic (DB-free, unit-tested).
 *
 * D5: order-bounded threads, name-only, in-app only. The carrier↔customer thread auto-closes
 * (read-only) when the order reaches a TERMINAL state — `settled` (paid) OR `cancelled`
 * (cascade-exhausted / customer-cancelled); a `delivered`-but-unsettled order stays OPEN.
 *
 * 1.11: NO outbound — this module (and messaging-repo) never imports the whatsapp vendor.
 * 1.7: name-only — senders are shown by name, never a phone.
 */
import type { OrderState } from '@lintas/types';
import type { Presence } from '@/lib/presence';

export type SenderRole = 'carrier' | 'driver' | 'customer' | 'system';
export const MAX_MESSAGE_LEN = 2000;

/** Display name for the pinned "Lintas" system/notification channel (a brand, not a person — 1.7-safe). */
export const SYSTEM_SENDER_NAME = 'Lintas';

/** Display name for the per-ekspedisi "Group armada" group thread (D-SUPIR-3). */
export const FLEET_GROUP_NAME = 'Fleet group';

/**
 * DTOs returned by the thread/message read paths (messaging-repo + system-channel-repo). Defined
 * here in the PURE module so both repos can reuse them with no import cycle (system-channel-repo
 * must never import messaging-repo — see BUILD-PLAN-CHAT-WHATSAPP.md). Re-exported from messaging-repo.
 */
/** `mine` is set by the per-driver read paths (group/standing): in a fleet_group multiple drivers
 *  share senderRole='driver', so bubble alignment can't use the role — the repo flags the viewer's
 *  own messages by senderDriverId. Omitted on the 1:1 carrier/customer/system views (the role aligns). */
export interface MessageView { id: string; senderRole: string; senderName: string; body: string; sentAt: string; mine?: boolean; imageRef?: string | null; imageUrl?: string | null }

/** Label for an image-only message in a preview / a bubble caption (A3). */
export const IMAGE_MESSAGE_LABEL = '📷 Photo';
/** Validate a stored image ref. Two accepted shapes, both bounded + format-checked so a tampered
 *  client can't store junk:
 *   • a STUB ref (`stub://chat/…`) — no real upload happened (storage stubbed); only ever rendered
 *     as a "📷 Foto" chip (getPhotoUrl returns null for `stub://`).
 *   • a REAL server-minted R2 ref (`chat/…`) — prefix-LOCKED to `chat/` so it can never point the
 *     chat <img> at a `ktp/`/`pod/` object (PDP); no `.` in the charset → no `..` traversal. The
 *     server presigns a GET for these at thread-load (never an <img> from a client-supplied URL). */
const STUB_IMAGE_RE = /^stub:\/\/chat\/[a-z0-9/_-]{1,80}$/i;
const REAL_IMAGE_RE = /^chat\/[A-Za-z0-9/_-]{1,120}$/;
export function cleanImageRef(raw: string | null | undefined): string | null {
  const t = (raw ?? '').trim();
  return STUB_IMAGE_RE.test(t) || REAL_IMAGE_RE.test(t) ? t : null;
}
/** `presence` is the COUNTERPART's coarse presence (Slice 3) — set on carrier↔customer views only
 *  (driver presence deferred; the system channel has no counterpart). Omitted/null = no presence shown. */
export interface ThreadView { threadId: string; kind: string; otherName: string; closed: boolean; messages: MessageView[]; unread: number; presence?: Presence | null }

/** Order states that close a carrier↔customer thread to read-only (terminal). */
export function isThreadClosed(orderState: OrderState | string): boolean {
  return orderState === 'settled' || orderState === 'cancelled';
}
// (The old `isDriverThreadLive`/per-shipment liveness was retired with the carrier_driver kind —
// the standing driver↔ekspedisi thread has no close lifecycle: D-SUPIR-2.)

/**
 * Normalize + validate a message body: trim, reject empty, cap length. Returns the cleaned text
 * or null when it's unusable (the caller rejects with `empty_message` / `message_too_long`).
 */
export function cleanBody(raw: string | null | undefined): { ok: true; body: string } | { ok: false; error: 'empty_message' | 'message_too_long' } {
  const t = (raw ?? '').trim();
  if (t.length === 0) return { ok: false, error: 'empty_message' };
  if (t.length > MAX_MESSAGE_LEN) return { ok: false, error: 'message_too_long' };
  return { ok: true, body: t };
}

/** Unread count = messages from the OTHER side, sent after my last-read cursor. Pure. */
export function unreadCount(
  messages: readonly { senderRole: string; sentAt: Date | string }[],
  myRole: SenderRole,
  myLastReadAt: Date | string | null,
): number {
  const cursor = myLastReadAt ? new Date(myLastReadAt).getTime() : 0;
  let n = 0;
  for (const m of messages) {
    if (m.senderRole === myRole) continue; // never my own
    if (new Date(m.sentAt).getTime() > cursor) n++;
  }
  return n;
}

/** Label for a senderRole (the thread header / bubble label). */
export function senderRoleLabel(role: string): string {
  return role === 'carrier' ? 'Carrier' : role === 'driver' ? 'Driver' : role === 'customer' ? 'Customer' : role === 'system' ? SYSTEM_SENDER_NAME : role;
}

/** Label for a messaging error code (client; never a raw code). */
export function messagingErrorMessage(code: string): string {
  const M: Record<string, string> = {
    empty_message: 'Message is empty.',
    message_too_long: 'Message is too long.',
    thread_closed: 'Conversation is closed.',
    forbidden: 'Access is not valid for this conversation.',
    thread_not_found: 'Conversation not found.',
    not_dispatched: 'Conversation is available after the carrier accepts the order.',
    rate_limited: 'Too fast. Wait a moment, then try again.',
  };
  return M[code] ?? 'Failed to send. Try again.';
}
