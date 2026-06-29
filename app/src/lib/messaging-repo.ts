import { prisma } from '@/lib/db';
import { genId } from '@/lib/ids';
import { isUniqueViolation } from '@/lib/prisma-errors';
import { customerOwnsOrder } from '@/lib/customer-repo';
import { cleanBody, cleanImageRef, IMAGE_MESSAGE_LABEL, isThreadClosed, FLEET_GROUP_NAME, SYSTEM_SENDER_NAME, type SenderRole, type MessageView, type ThreadView } from '@/lib/messaging';
import { presenceFrom, type Presence } from '@/lib/presence';
import { logger } from '@/lib/log';
import type { Thread } from '@/generated/prisma';

/**
 * In-app messaging repo (M10). Order-bounded, no-login, NAME-ONLY (1.7). Two kinds:
 *   • carrier↔driver — per active shipment, the driver authed by the no-login join code; live while
 *     the shipment is active, read-only once delivered.
 *   • carrier↔customer — per order, only after the order is dispatched (a real carrier exists);
 *     auto-closes read-only at a TERMINAL order state (settled OR cancelled).
 *
 * 1.11 (structural gate): this module imports NO outbound vendor — delivery is in-app only; the
 * unread signal is derived-on-read; any future "you have a message" push is a SEPARATE, explicitly
 * 1.11-gated function. PDP: message bodies are never logged (`mlog` logs ids/counts only).
 */
const mlog = logger('messaging');

// The MessageView/ThreadView DTOs live in the PURE @/lib/messaging module (so system-channel-repo
// can reuse them without importing this repo — avoiding the messaging-repo→customer-repo→
// settlement-repo cycle). Re-exported here for the existing import sites (messaging/actions.ts).
export type { MessageView, ThreadView } from '@/lib/messaging';
type SendResult = { ok: true } | { ok: false; error: string };

const toView = (m: { id: string; senderRole: string; senderName: string; body: string; sentAt: Date; imageRef?: string | null }): MessageView =>
  ({ id: m.id, senderRole: m.senderRole, senderName: m.senderName, body: m.body, sentAt: m.sentAt.toISOString(), imageRef: m.imageRef ?? null });

async function listAndUnread(threadId: string, myRole: SenderRole, myLastReadAt: Date | null): Promise<{ messages: MessageView[]; unread: number }> {
  const rows = await prisma.message.findMany({ where: { threadId }, orderBy: { sentAt: 'asc' } });
  const cursor = myLastReadAt ? myLastReadAt.getTime() : 0;
  const unread = rows.reduce((n, m) => (m.senderRole !== myRole && m.sentAt.getTime() > cursor ? n + 1 : n), 0);
  return { messages: rows.map(toView), unread };
}

/** Append a message (shared core). Body is pre-cleaned by the caller. `senderDriverId` is the
 *  sending driver's id (driver senders only; null for carrier/customer/system) — used to exclude a
 *  driver's OWN messages from their unread by id, not by the collision-prone denormalized name. */
async function appendMessage(threadId: string, senderRole: SenderRole, senderName: string, body: string, senderDriverId: string | null = null, imageRef: string | null = null): Promise<void> {
  await prisma.message.create({ data: { id: genId('message'), threadId, senderRole, senderName, body, senderDriverId, imageRef } });
  mlog.info({ threadId, senderRole, hasImage: !!imageRef }, 'message sent'); // ids/counts only — NEVER the body/ref (PDP)
}

/** Resolve a send's (body, imageRef): an EMPTY body is allowed only when an image is attached (A3);
 *  a too-long body is still rejected. The image ref is format-validated (`cleanImageRef`). */
function resolveContent(raw: string, rawImage: string | null | undefined): { ok: true; body: string; imageRef: string | null } | { ok: false; error: string } {
  const imageRef = cleanImageRef(rawImage);
  const cleaned = cleanBody(raw);
  if (!cleaned.ok) {
    if (cleaned.error === 'empty_message' && imageRef) return { ok: true, body: '', imageRef };
    return cleaned;
  }
  return { ok: true, body: cleaned.body, imageRef };
}

type ReadCursorField = 'carrierLastReadAt' | 'driverLastReadAt' | 'customerLastReadAt';
const readCursorField = (role: SenderRole): ReadCursorField =>
  role === 'carrier' ? 'carrierLastReadAt' : role === 'driver' ? 'driverLastReadAt' : 'customerLastReadAt';

/* ===================================================================================
 * carrier↔driver — STANDING thread (D-SUPIR-2) + Group armada (D-SUPIR-3)
 *
 * The per-shipment `carrier_driver` kind is RETIRED (folded into the standing thread by migration
 * 20260619020000). The standing thread is keyed by the RELATIONSHIP (carrierId, driverId): it
 * survives idle periods and delivered jobs, and has NO closedAt lifecycle — sendable while the
 * sender is valid. A revoked join code or soft-deleted driver makes it unreachable (re-checked per
 * action — the M10 closed-thread-race lesson generalized to bearer liveness). The Group armada is one
 * thread per ekspedisi; membership is DERIVED-ON-READ (the carrier's non-deleted drivers), no member
 * table beyond the per-driver read cursors.
 * =================================================================================== */

/** Resolve a driver from their no-login join code → { id, carrierId }, or null if the code is
 *  unknown/revoked or the driver is soft-deleted. The code IS the bearer auth (re-validated here). */
async function driverFromCode(joinCode: string): Promise<{ id: string; carrierId: string } | null> {
  const code = joinCode.trim();
  if (!code) return null;
  const d = await prisma.driver.findUnique({ where: { joinCode: code }, select: { id: true, carrierId: true, deletedAt: true } });
  return d && !d.deletedAt ? { id: d.id, carrierId: d.carrierId } : null;
}

/** A non-deleted driver belongs to this carrier (carrier-side relationship check). */
async function carrierOwnsDriver(carrierId: string, driverId: string): Promise<boolean> {
  return Boolean(await prisma.driver.findFirst({ where: { id: driverId, carrierId, deletedAt: null }, select: { id: true } }));
}

/** Resolve (create if missing) the standing carrier↔driver thread. Exported so the call path
 *  (call-repo) binds a voice call to the SAME thread the chat uses (channel = thread id). The caller
 *  validates the relationship (driverFromCode / carrierOwnsDriver). P2002 re-find under concurrency. */
export async function getOrCreateStandingThread(carrierId: string, driverId: string): Promise<Thread> {
  const existing = await prisma.thread.findFirst({ where: { kind: 'driver_standing', carrierId, driverId } });
  if (existing) return existing;
  try {
    return await prisma.thread.create({ data: { id: genId('thread'), kind: 'driver_standing', carrierId, driverId } });
  } catch (e) {
    if (isUniqueViolation(e)) { // thread_driver_standing_unique — concurrent first-open → re-find winner
      const t = await prisma.thread.findFirst({ where: { kind: 'driver_standing', carrierId, driverId } });
      if (t) return t;
    }
    throw e;
  }
}

/** Resolve (create if missing) the per-ekspedisi Group armada. P2002 re-find under concurrency. */
export async function getOrCreateFleetGroupThread(carrierId: string): Promise<Thread> {
  const existing = await prisma.thread.findFirst({ where: { kind: 'fleet_group', carrierId } });
  if (existing) return existing;
  try {
    return await prisma.thread.create({ data: { id: genId('thread'), kind: 'fleet_group', carrierId } });
  } catch (e) {
    if (isUniqueViolation(e)) { // thread_fleet_group_unique — concurrent first-open → re-find winner
      const t = await prisma.thread.findFirst({ where: { kind: 'fleet_group', carrierId } });
      if (t) return t;
    }
    throw e;
  }
}

/* ---- per-driver read cursor (the Thread row's single driverLastReadAt can't serve N group drivers) ---- */
async function driverReadCursor(threadId: string, driverId: string): Promise<Date | null> {
  const c = await prisma.threadReadCursor.findUnique({ where: { threadId_driverId: { threadId, driverId } }, select: { lastReadAt: true } });
  return c?.lastReadAt ?? null;
}
async function markDriverRead(threadId: string, driverId: string): Promise<void> {
  const now = new Date();
  await prisma.threadReadCursor.upsert({
    where: { threadId_driverId: { threadId, driverId } },
    create: { id: genId('threadReadCursor'), threadId, driverId, lastReadAt: now },
    update: { lastReadAt: now },
  });
}

/** Messages + the driver's unread (cursor-based, OWN messages excluded by senderDriverId — uniform
 *  for the 1:1 standing thread and the N-driver group). */
async function listAndUnreadForDriver(threadId: string, driverId: string, cursor: Date | null): Promise<{ messages: MessageView[]; unread: number }> {
  const rows = await prisma.message.findMany({ where: { threadId }, orderBy: { sentAt: 'asc' } });
  const c = cursor ? cursor.getTime() : 0;
  const unread = rows.reduce((n, m) => (m.senderDriverId !== driverId && m.sentAt.getTime() > c ? n + 1 : n), 0);
  // `mine` by senderDriverId (not role): in the group, other drivers share senderRole='driver'.
  return { messages: rows.map((m) => ({ ...toView(m), mine: m.senderDriverId === driverId })), unread };
}

/* ---- driver side (no-login, the join code is the bearer auth, re-validated per action) ---- */

/** Driver view of the standing ekspedisi thread; marks it read (the driver is looking at it). */
export async function getDriverThreadView(joinCode: string): Promise<ThreadView | null> {
  const d = await driverFromCode(joinCode);
  if (!d) return null;
  const thread = await getOrCreateStandingThread(d.carrierId, d.id);
  const carrier = await prisma.carrier.findUnique({ where: { id: d.carrierId }, select: { companyName: true } });
  const { messages, unread } = await listAndUnreadForDriver(thread.id, d.id, await driverReadCursor(thread.id, d.id));
  await markDriverRead(thread.id, d.id);
  return { threadId: thread.id, kind: thread.kind, otherName: carrier?.companyName ?? 'Carrier', closed: false, messages, unread };
}

/** Driver view of the Group armada; marks it read. */
export async function getDriverGroupView(joinCode: string): Promise<ThreadView | null> {
  const d = await driverFromCode(joinCode);
  if (!d) return null;
  const thread = await getOrCreateFleetGroupThread(d.carrierId);
  const { messages, unread } = await listAndUnreadForDriver(thread.id, d.id, await driverReadCursor(thread.id, d.id));
  await markDriverRead(thread.id, d.id);
  return { threadId: thread.id, kind: thread.kind, otherName: FLEET_GROUP_NAME, closed: false, messages, unread };
}

export async function driverSendMessage(joinCode: string, raw: string, rawImage?: string | null): Promise<SendResult> {
  const d = await driverFromCode(joinCode);
  if (!d) return { ok: false, error: 'forbidden' };
  const c = resolveContent(raw, rawImage);
  if (!c.ok) return c;
  // Re-validate the bearer right before any write (a code revoked / driver soft-deleted mid-compose
  // fails) — and resolve/create the thread only AFTER it passes, so a rejected send leaves no orphan.
  if (!(await driverFromCode(joinCode))) return { ok: false, error: 'forbidden' };
  const thread = await getOrCreateStandingThread(d.carrierId, d.id);
  const drv = await prisma.driver.findUnique({ where: { id: d.id }, select: { name: true } });
  await appendMessage(thread.id, 'driver', drv?.name ?? 'Driver', c.body, d.id, c.imageRef);
  return { ok: true };
}

export async function driverGroupSend(joinCode: string, raw: string, rawImage?: string | null): Promise<SendResult> {
  const d = await driverFromCode(joinCode);
  if (!d) return { ok: false, error: 'forbidden' };
  const c = resolveContent(raw, rawImage);
  if (!c.ok) return c;
  if (!(await driverFromCode(joinCode))) return { ok: false, error: 'forbidden' }; // re-validate before any write
  const thread = await getOrCreateFleetGroupThread(d.carrierId);
  const drv = await prisma.driver.findUnique({ where: { id: d.id }, select: { name: true } });
  await appendMessage(thread.id, 'driver', drv?.name ?? 'Driver', c.body, d.id, c.imageRef);
  return { ok: true };
}

/** A driver's unread for one thread as a cheap indexed COUNT (not a full materialization). Mirrors
 *  `listAndUnreadForDriver`'s rule — messages after the cursor that are NOT the driver's own (NULL
 *  senderDriverId = carrier/system, counted; another driver's id, counted; the driver's own id,
 *  excluded). Uses the `(threadId, sentAt)` index; the 4s poll never re-downloads message bodies. */
async function driverUnreadFor(threadId: string, driverId: string): Promise<number> {
  const cursor = await driverReadCursor(threadId, driverId);
  return prisma.message.count({
    where: {
      threadId,
      ...(cursor ? { sentAt: { gt: cursor } } : {}),
      // "not mine" = senderDriverId IS DISTINCT FROM driverId (Prisma `not` excludes NULL, so OR the null case in).
      OR: [{ senderDriverId: null }, { senderDriverId: { not: driverId } }],
    },
  });
}

/** Unread counts for the driver's standing + group threads WITHOUT marking read — the 4s poll
 *  surface (feeds the Pesan tab badge). Resolves the driver once; returns zeros for an invalid code
 *  so the poll degrades quietly. Counts via the index — no per-poll message-body download. */
export async function driverUnreadCounts(joinCode: string): Promise<{ standing: number; group: number }> {
  const d = await driverFromCode(joinCode);
  if (!d) return { standing: 0, group: 0 };
  const [standing, group] = await Promise.all([
    prisma.thread.findFirst({ where: { kind: 'driver_standing', carrierId: d.carrierId, driverId: d.id }, select: { id: true } }),
    prisma.thread.findFirst({ where: { kind: 'fleet_group', carrierId: d.carrierId }, select: { id: true } }),
  ]);
  const [s, g] = await Promise.all([
    standing ? driverUnreadFor(standing.id, d.id) : Promise.resolve(0),
    group ? driverUnreadFor(group.id, d.id) : Promise.resolve(0),
  ]);
  return { standing: s, group: g };
}

/* ---- carrier side (session carrier) ---- */

/** Carrier view of a driver's standing thread (by driverId — the relationship, not a shipment). */
export async function getCarrierDriverThreadView(carrierId: string, driverId: string): Promise<ThreadView | null> {
  if (!(await carrierOwnsDriver(carrierId, driverId))) return null;
  const thread = await getOrCreateStandingThread(carrierId, driverId);
  const driver = await prisma.driver.findUnique({ where: { id: driverId }, select: { name: true } });
  const { messages, unread } = await listAndUnread(thread.id, 'carrier', thread.carrierLastReadAt);
  return { threadId: thread.id, kind: thread.kind, otherName: driver?.name ?? 'Driver', closed: false, messages, unread };
}

/** Carrier view of the Group armada. */
export async function getCarrierGroupThreadView(carrierId: string): Promise<ThreadView | null> {
  const thread = await getOrCreateFleetGroupThread(carrierId);
  const { messages, unread } = await listAndUnread(thread.id, 'carrier', thread.carrierLastReadAt);
  return { threadId: thread.id, kind: thread.kind, otherName: FLEET_GROUP_NAME, closed: false, messages, unread };
}

export async function carrierSendToDriver(carrierId: string, driverId: string, raw: string, rawImage?: string | null): Promise<SendResult> {
  if (!(await carrierOwnsDriver(carrierId, driverId))) return { ok: false, error: 'forbidden' };
  const c = resolveContent(raw, rawImage);
  if (!c.ok) return c;
  const thread = await getOrCreateStandingThread(carrierId, driverId);
  const carrier = await prisma.carrier.findUnique({ where: { id: carrierId }, select: { companyName: true } });
  await appendMessage(thread.id, 'carrier', carrier?.companyName ?? 'Carrier', c.body, null, c.imageRef);
  return { ok: true };
}

export async function carrierGroupSend(carrierId: string, raw: string, rawImage?: string | null): Promise<SendResult> {
  const c = resolveContent(raw, rawImage);
  if (!c.ok) return c;
  const thread = await getOrCreateFleetGroupThread(carrierId);
  const carrier = await prisma.carrier.findUnique({ where: { id: carrierId }, select: { companyName: true } });
  await appendMessage(thread.id, 'carrier', carrier?.companyName ?? 'Carrier', c.body, null, c.imageRef);
  return { ok: true };
}

/* ----------------------------------------------------------------- carrier↔customer */

/** True once the order is dispatched+ (a real carrier exists) and the carrier owns it. */
async function customerThreadOrder(orderId: string): Promise<{ id: string; customerId: string; carrierId: string; state: string } | null> {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order || !order.chosenCarrierId) return null;
  // Only after acceptance — a sourcing/awaiting order has no committed carrier conversation yet.
  if (!['dispatched', 'in_transit', 'delivered', 'settled', 'disputed', 'cancelled'].includes(order.state)) return null;
  return { id: order.id, customerId: order.customerId, carrierId: order.chosenCarrierId, state: order.state };
}

/** Resolve (create if missing) the carrier↔customer thread for an order, with its current order
 *  state (the auto-close signal). Exported so the call path binds a voice call to the SAME thread
 *  the chat uses. Auth is the caller's responsibility (customerOwnsOrder / carrierId === thread.carrierId). */
export async function getOrCreateCustomerThread(orderId: string): Promise<{ thread: Thread; orderState: string } | null> {
  const o = await customerThreadOrder(orderId);
  if (!o) return null;
  const existing = await prisma.thread.findFirst({ where: { kind: 'carrier_customer', orderId } });
  let thread = existing;
  if (!thread) {
    try {
      thread = await prisma.thread.create({ data: { id: genId('thread'), kind: 'carrier_customer', orderId, carrierId: o.carrierId, customerId: o.customerId } });
    } catch (e) {
      // Concurrent first-open (partial unique `thread_customer_order_unique`) → re-find the winner.
      if (!isUniqueViolation(e)) throw e;
      thread = await prisma.thread.findFirst({ where: { kind: 'carrier_customer', orderId } });
    }
  }
  return thread ? { thread, orderState: o.state } : null;
}

/** Customer view of the order thread (session account). Null until accepted / not the owner. */
export async function getCustomerThreadView(accountId: string, orderId: string): Promise<ThreadView | null> {
  if (!(await customerOwnsOrder(accountId, orderId))) return null;
  const res = await getOrCreateCustomerThread(orderId);
  if (!res) return null;
  const carrier = await prisma.carrier.findUnique({ where: { id: res.thread.carrierId }, select: { companyName: true, lastSeenAt: true } });
  const { messages, unread } = await listAndUnread(res.thread.id, 'customer', res.thread.customerLastReadAt);
  // Counterpart presence = the CARRIER's (Slice 3, coarse).
  return { threadId: res.thread.id, kind: res.thread.kind, otherName: carrier?.companyName ?? 'Carrier', closed: isThreadClosed(res.orderState), messages, unread, presence: presenceFrom(carrier?.lastSeenAt) };
}

/** Carrier view of an order's customer thread (session carrier). */
export async function getCarrierCustomerThreadView(carrierId: string, orderId: string): Promise<ThreadView | null> {
  const res = await getOrCreateCustomerThread(orderId);
  if (!res || res.thread.carrierId !== carrierId) return null;
  const customer = res.thread.customerId ? await prisma.customer.findUnique({ where: { id: res.thread.customerId }, select: { companyName: true, lastSeenAt: true } }) : null;
  const { messages, unread } = await listAndUnread(res.thread.id, 'carrier', res.thread.carrierLastReadAt);
  // Counterpart presence = the CUSTOMER's (Slice 3, coarse).
  return { threadId: res.thread.id, kind: res.thread.kind, otherName: customer?.companyName ?? 'Customer', closed: isThreadClosed(res.orderState), messages, unread, presence: presenceFrom(customer?.lastSeenAt) };
}

export async function customerSendMessage(accountId: string, orderId: string, raw: string, rawImage?: string | null): Promise<SendResult> {
  if (!(await customerOwnsOrder(accountId, orderId))) return { ok: false, error: 'forbidden' };
  const c = resolveContent(raw, rawImage);
  if (!c.ok) return c;
  // Re-read order state INSIDE the send so a thread that went terminal mid-compose is rejected.
  const res = await getOrCreateCustomerThread(orderId);
  if (!res) return { ok: false, error: 'not_dispatched' };
  if (isThreadClosed(res.orderState)) return { ok: false, error: 'thread_closed' };
  const customer = res.thread.customerId ? await prisma.customer.findUnique({ where: { id: res.thread.customerId }, select: { companyName: true } }) : null;
  await appendMessage(res.thread.id, 'customer', customer?.companyName ?? 'Customer', c.body, null, c.imageRef);
  return { ok: true };
}

export async function carrierSendToCustomer(carrierId: string, orderId: string, raw: string, rawImage?: string | null): Promise<SendResult> {
  const res = await getOrCreateCustomerThread(orderId);
  if (!res || res.thread.carrierId !== carrierId) return { ok: false, error: 'forbidden' };
  const c = resolveContent(raw, rawImage);
  if (!c.ok) return c;
  if (isThreadClosed(res.orderState)) return { ok: false, error: 'thread_closed' };
  const carrier = await prisma.carrier.findUnique({ where: { id: carrierId }, select: { companyName: true } });
  await appendMessage(res.thread.id, 'carrier', carrier?.companyName ?? 'Carrier', c.body, null, c.imageRef);
  return { ok: true };
}

/* ----------------------------------------------------------------- mark-read (idempotent) */

export async function markThreadRead(threadId: string, role: SenderRole): Promise<void> {
  await prisma.thread.updateMany({ where: { id: threadId }, data: { [readCursorField(role)]: new Date() } });
}

/* ----------------------------------------------------------------- carrier chat center (M10 UI) */

export interface ChatSummary {
  kind: 'carrier_driver' | 'carrier_customer' | 'system' | 'fleet_group';
  key: string; // driverId (driver) | orderId (customer) | carrierId (system/group) — what the convo load takes
  otherName: string; // NAME only (1.7)
  lane: string; // "Asal → Tujuan" for context
  lastMessage: string | null;
  lastSenderRole: string | null; // who sent the last message (for the "You:" preview prefix)
  lastAt: string | null;
  unread: number;
  verified: boolean; // ✓ badge: driver = verificationStatus==='verified'; system = always; customer = never
  presence?: Presence | null; // counterpart coarse presence — carrier↔customer rows only (Slice 3)
}

/**
 * Every conversation a carrier has, for the dashboard "Pesan" center (design-style chat list):
 * the pinned "Lintas" system channel + the "Group armada" group + one STANDING convo per non-deleted
 * driver (incl. IDLE drivers — the dispatcher can ping anyone, D-SUPIR-3) + one carrier↔customer
 * convo per non-terminal order. A driver row's lane = their CURRENT active job (ISSUE-004 context)
 * when on one, else blank. Entries exist even before a thread is created (so the dispatcher can start
 * one); the last-message + unread come from the thread if it exists. NAME-only, batched reads.
 */
export async function listCarrierThreads(carrierId: string): Promise<ChatSummary[]> {
  const [activeShipments, openOrders, threads, fleetDrivers] = await Promise.all([
    prisma.shipment.findMany({ where: { carrierId, state: { in: ['assigned', 'loading', 'in_transit'] } }, orderBy: { createdAt: 'desc' } }),
    prisma.order.findMany({ where: { chosenCarrierId: carrierId, state: { in: ['dispatched', 'in_transit', 'delivered'] } }, orderBy: { createdAt: 'desc' } }),
    prisma.thread.findMany({ where: { carrierId } }),
    prisma.driver.findMany({ where: { carrierId, deletedAt: null }, select: { id: true, name: true, verificationStatus: true }, orderBy: { createdAt: 'desc' } }),
  ]);
  const orderIds = [...new Set([...activeShipments.map((s) => s.orderId), ...openOrders.map((o) => o.id)])];
  const orders = orderIds.length ? await prisma.order.findMany({ where: { id: { in: orderIds } } }) : [];
  const customerIds = [...new Set(orders.map((o) => o.customerId))];
  const customers = customerIds.length ? await prisma.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, companyName: true, lastSeenAt: true } }) : [];
  const threadIds = threads.map((t) => t.id);
  const messages = threadIds.length ? await prisma.message.findMany({ where: { threadId: { in: threadIds } }, orderBy: { sentAt: 'asc' } }) : [];

  const orderById = new Map(orders.map((o) => [o.id, o]));
  const customerById = new Map(customers.map((c) => [c.id, c]));
  const standingThreadByDriver = new Map(threads.filter((t) => t.kind === 'driver_standing' && t.driverId).map((t) => [t.driverId!, t]));
  const customerThreadByOrder = new Map(threads.filter((t) => t.kind === 'carrier_customer').map((t) => [t.orderId, t]));
  // A driver's CURRENT active job (the most-recent active shipment) → its lane, for context.
  const currentOrderByDriver = new Map<string, string>();
  for (const s of activeShipments) if (!currentOrderByDriver.has(s.driverId)) currentOrderByDriver.set(s.driverId, s.orderId);
  const msgsByThread = new Map<string, typeof messages>();
  for (const m of messages) { const a = msgsByThread.get(m.threadId) ?? []; a.push(m); msgsByThread.set(m.threadId, a); }

  const summarize = (thread: Thread | null, kind: ChatSummary['kind'], key: string, otherName: string, lane: string, verified: boolean): ChatSummary => {
    const msgs = thread ? (msgsByThread.get(thread.id) ?? []) : [];
    const last = msgs[msgs.length - 1] ?? null;
    const cursor = thread?.carrierLastReadAt ? thread.carrierLastReadAt.getTime() : 0;
    const unread = msgs.reduce((n, m) => (m.senderRole !== 'carrier' && m.sentAt.getTime() > cursor ? n + 1 : n), 0);
    const lastPreview = last ? (last.body || (last.imageRef ? IMAGE_MESSAGE_LABEL : '')) : null;
    return { kind, key, otherName, lane, lastMessage: lastPreview, lastSenderRole: last?.senderRole ?? null, lastAt: last?.sentAt.toISOString() ?? null, unread, verified };
  };
  const lane = (o?: { originKota: string | null; destKota: string | null }) => o ? `${o.originKota ?? '—'} → ${o.destKota ?? '—'}` : '';

  const out: ChatSummary[] = [];
  // One STANDING convo per non-deleted driver (idle drivers included). Lane = the driver's current job.
  for (const drv of fleetDrivers) {
    const currentOrderId = currentOrderByDriver.get(drv.id);
    out.push(summarize(standingThreadByDriver.get(drv.id) ?? null, 'carrier_driver', drv.id, drv.name, currentOrderId ? lane(orderById.get(currentOrderId)) : '', drv.verificationStatus === 'verified'));
  }
  for (const o of openOrders) {
    const cust = customerById.get(o.customerId);
    const s = summarize(customerThreadByOrder.get(o.id) ?? null, 'carrier_customer', o.id, cust?.companyName ?? 'Customer', lane(o), false); // customers have no verified concept
    s.presence = presenceFrom(cust?.lastSeenAt); // coarse counterpart presence (Slice 3)
    out.push(s);
  }
  // Most-relevant first: unread, then most-recent message.
  out.sort((a, b) => (b.unread - a.unread) || ((b.lastAt ? Date.parse(b.lastAt) : 0) - (a.lastAt ? Date.parse(a.lastAt) : 0)));
  // Pin the "Group armada" then the "Lintas" system channel at the TOP (both per-carrier broadcast
  // surfaces, regardless of unread/recency). Unshift group first, then system, so order = system, group, …convos.
  const groupThread = threads.find((t) => t.kind === 'fleet_group') ?? null;
  out.unshift(summarize(groupThread, 'fleet_group', carrierId, FLEET_GROUP_NAME, 'All drivers', true)); // internal account
  const systemThread = threads.find((t) => t.kind === 'system') ?? null;
  out.unshift(summarize(systemThread, 'system', carrierId, SYSTEM_SENDER_NAME, 'Official account', true)); // Official account
  return out;
}
