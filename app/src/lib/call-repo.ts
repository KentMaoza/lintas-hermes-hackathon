import { prisma } from '@/lib/db';
import { genId } from '@/lib/ids';
import { voice } from '@/vendors/voice';
import { recordCost } from '@/vendors/cost-meter';
import { customerOwnsOrder } from '@/lib/customer-repo';
import { getOrCreateStandingThread, getOrCreateCustomerThread } from '@/lib/messaging-repo';
import { touchCarrierSeen, touchCustomerSeen } from '@/lib/presence-repo';
import { isThreadClosed } from '@/lib/messaging';
import {
  uidForRole, computeDurationSec, isCallActive, isCallOutcome,
  type CallRole, type CallOutcome,
} from '@/lib/call';
import { logger } from '@/lib/log';
import type { Thread, CallLog } from '@/generated/prisma';

/**
 * In-app voice calling repo (DECISIONS D5 amended — voice yes, video no). A call lives on an
 * existing M10 Thread; the Agora channel = the thread id. Reuses the SAME auth as messaging
 * (driverShipment / carrierShipment / customerOwnsOrder) and the SAME thread resolution, so a
 * token can only be minted for a conversation the actor already owns. NAME-ONLY both sides (1.7).
 *
 * 1.11 (structural gate): the ONLY vendor this path imports is `vendors/voice` (token minting) —
 * NO outbound (no whatsapp/push). The incoming-call "ring" is derived-on-read by a poll, NO new
 * cron. PDP/D5: calls are NEVER recorded — only this metadata is stored; bodies/phones never logged.
 */
const clog = logger('voice');

// Estimated participant-minute cost for the meter (Agora audio ≈ $0.00099/min ≈ Rp 16/min).
// Recorded at endCall from durationSec — an estimate to model cost from day one (strategy §10).
const VOICE_RUPIAH_PER_MIN = 16;

/** What the client needs to join the Agora channel. The App Certificate is NEVER here (server-only). */
export interface CallConnect { callId: string; appId: string; channel: string; token: string; uid: number }
export type CallStartResult = { ok: true; call: CallConnect } | { ok: false; error: string };
export type CallActionResult = { ok: true } | { ok: false; error: string };

/** A finished/ongoing call for the inline history (NAME-only, never a phone). */
export interface CallView {
  id: string; kind: string;
  callerRole: string; callerName: string;
  calleeRole: string; calleeName: string;
  state: string; durationSec: number | null;
  startedAt: string; endedAt: string | null;
}

/** An incoming call for the poll-based ring (the callee's banner). NAME-only (the caller's name). */
export interface IncomingCall {
  callId: string;
  threadKind: 'driver_standing' | 'carrier_customer';
  key: string; // driverId (standing thread) | orderId (customer thread) — what the CARRIER's answer/end take
  fromName: string;
}

const toView = (c: CallLog): CallView => ({
  id: c.id, kind: c.kind, callerRole: c.callerRole, callerName: c.callerName,
  calleeRole: c.calleeRole, calleeName: c.calleeName, state: c.state, durationSec: c.durationSec,
  startedAt: c.startedAt.toISOString(), endedAt: c.endedAt ? c.endedAt.toISOString() : null,
});

/* ------------------------------------------------------------------ name lookups (NAME only) */
async function carrierName(id: string): Promise<string> {
  return (await prisma.carrier.findUnique({ where: { id }, select: { companyName: true } }))?.companyName ?? 'Carrier';
}
async function driverName(id: string | null): Promise<string> {
  if (!id) return 'Driver';
  return (await prisma.driver.findUnique({ where: { id }, select: { name: true } }))?.name ?? 'Driver';
}
async function customerName(id: string | null): Promise<string> {
  if (!id) return 'Customer';
  return (await prisma.customer.findUnique({ where: { id }, select: { companyName: true } }))?.companyName ?? 'Customer';
}

/* ------------------------------------------------------------------ auth-scoped thread context */
/** The acting party + the thread, resolved with the SAME auth as messaging. `live` = can a NEW
 *  call start (thread sendable); answer/end ignore it so an in-flight call can still finish. */
interface CallCtx { thread: Thread; meRole: CallRole; meName: string; otherRole: CallRole; otherName: string; live: boolean }

// carrier↔driver voice now binds to the STANDING thread (D-SUPIR-2): the channel = the standing
// thread id, so call history lives in the one continuous conversation and no per-shipment
// carrier_driver thread is ever created. The standing thread has no shipment lifecycle, so `live` is
// always true — a dispatcher can call an idle driver. Auth is the bearer join code / session carrier
// re-validated against a non-deleted driver (a revoked code / soft-deleted driver → null).
async function driverCtx(joinCode: string): Promise<CallCtx | null> {
  const code = joinCode.trim();
  if (!code) return null;
  const d = await prisma.driver.findUnique({ where: { joinCode: code }, select: { id: true, carrierId: true, deletedAt: true, name: true } });
  if (!d || d.deletedAt) return null;
  const thread = await getOrCreateStandingThread(d.carrierId, d.id);
  return { thread, meRole: 'driver', meName: d.name ?? 'Driver', otherRole: 'carrier', otherName: await carrierName(d.carrierId), live: true };
}
async function carrierDriverCtx(carrierId: string, driverId: string): Promise<CallCtx | null> {
  const d = await prisma.driver.findFirst({ where: { id: driverId, carrierId, deletedAt: null }, select: { id: true, name: true } });
  if (!d) return null;
  const thread = await getOrCreateStandingThread(carrierId, driverId);
  return { thread, meRole: 'carrier', meName: await carrierName(carrierId), otherRole: 'driver', otherName: d.name ?? 'Driver', live: true };
}
async function customerCtx(accountId: string, orderId: string): Promise<CallCtx | null> {
  if (!(await customerOwnsOrder(accountId, orderId))) return null;
  const res = await getOrCreateCustomerThread(orderId);
  if (!res) return null;
  const [meName, otherName] = await Promise.all([customerName(res.thread.customerId), carrierName(res.thread.carrierId)]);
  return { thread: res.thread, meRole: 'customer', meName, otherRole: 'carrier', otherName, live: !isThreadClosed(res.orderState) };
}
async function carrierCustomerCtx(carrierId: string, orderId: string): Promise<CallCtx | null> {
  const res = await getOrCreateCustomerThread(orderId);
  if (!res || res.thread.carrierId !== carrierId) return null;
  const [meName, otherName] = await Promise.all([carrierName(res.thread.carrierId), customerName(res.thread.customerId)]);
  return { thread: res.thread, meRole: 'carrier', meName, otherRole: 'customer', otherName, live: !isThreadClosed(res.orderState) };
}

/* ------------------------------------------------------------------ generic lifecycle ops */
async function startOnCtx(ctx: CallCtx): Promise<CallStartResult> {
  if (!ctx.live) return { ok: false, error: 'thread_closed' };
  // One active call per thread (app-level guard; the poll-based flow has very low concurrency, and
  // both callers would land on the same channel=threadId anyway, so a rare race is benign — §4 keeps
  // CallLog free of a partial unique index).
  const active = await prisma.callLog.findFirst({ where: { threadId: ctx.thread.id, state: { in: ['ringing', 'answered'] } } });
  if (active) return { ok: false, error: 'call_in_progress' };
  const channel = ctx.thread.id;
  const uid = uidForRole(ctx.meRole);
  const { token } = voice.mintToken(channel, uid);
  const id = genId('callLog');
  await prisma.callLog.create({
    data: {
      id, threadId: ctx.thread.id, kind: ctx.thread.kind, channel, state: 'ringing',
      callerRole: ctx.meRole, callerName: ctx.meName, calleeRole: ctx.otherRole, calleeName: ctx.otherName,
    },
  });
  clog.info({ callId: id, threadId: ctx.thread.id, callerRole: ctx.meRole, calleeRole: ctx.otherRole }, 'call started'); // ids/roles only — never a name/phone
  return { ok: true, call: { callId: id, appId: voice.appId, channel, token, uid } };
}

async function joinOnCtx(ctx: CallCtx, callId: string): Promise<CallStartResult> {
  const call = await prisma.callLog.findUnique({ where: { id: callId } });
  if (!call || call.threadId !== ctx.thread.id) return { ok: false, error: 'call_not_found' };
  if (!isCallActive(call.state)) return { ok: false, error: 'call_not_found' }; // already ended/declined — nothing to join
  // Only the CALLEE answering flips ringing→answered (a caller re-fetching its own token must not self-answer).
  if (call.state === 'ringing' && ctx.meRole === call.calleeRole) {
    await prisma.callLog.updateMany({ where: { id: callId, state: 'ringing' }, data: { state: 'answered', answeredAt: new Date() } });
  }
  const channel = ctx.thread.id;
  const uid = uidForRole(ctx.meRole);
  const { token } = voice.mintToken(channel, uid);
  return { ok: true, call: { callId, appId: voice.appId, channel, token, uid } };
}

async function endOnCtx(ctx: CallCtx, callId: string, outcome: CallOutcome): Promise<CallActionResult> {
  const call = await prisma.callLog.findUnique({ where: { id: callId } });
  if (!call || call.threadId !== ctx.thread.id) return { ok: false, error: 'call_not_found' };
  if (!isCallActive(call.state)) return { ok: true }; // already terminal — idempotent
  const endedAt = new Date();
  // A connected call (answeredAt set) can only end as 'ended'; one that never connected is
  // missed/declined/failed (a hang-up before answer = missed; the callee's Decline = declined).
  const finalState = call.answeredAt ? 'ended' : (isCallOutcome(outcome) && outcome !== 'ended' ? outcome : 'missed');
  const durationSec = computeDurationSec(call.answeredAt, endedAt);
  // Claim-then-act (mirrors disburseFrom / holdPayout / recordPod): gate the side-effects on the
  // actual transition (count === 1), NOT on `durationSec > 0`. The read above and this write aren't
  // serialized, so a concurrent double-end (caller + callee both hang up at ~the same time — routine)
  // can have BOTH pass the isCallActive check; only the one that truly flips the row should meter the
  // cost + write the audit line, so it can't double-meter once the persisting cost sink lands.
  const { count } = await prisma.callLog.updateMany({
    where: { id: callId, state: { in: ['ringing', 'answered'] } },
    data: { state: finalState, endedAt, durationSec },
  });
  if (count === 1) {
    if (durationSec && durationSec > 0) {
      // recordCost is the cost meter — NOT an outbound vendor — so the 1.11 gate holds: vendors/voice
      // is the only vendor this path imports.
      recordCost({ vendor: 'voice', op: 'call', costRupiah: Math.ceil((durationSec / 60) * VOICE_RUPIAH_PER_MIN), ref: call.channel });
    }
    clog.info({ callId, threadId: ctx.thread.id, state: finalState, durationSec }, 'call ended');
  }
  return { ok: true };
}

async function listOnThread(threadId: string): Promise<CallView[]> {
  const rows = await prisma.callLog.findMany({ where: { threadId }, orderBy: { startedAt: 'desc' }, take: 50 });
  return rows.map(toView);
}

/* ------------------------------------------------------------------ carrier↔driver (no-login + session)
   Keyed by the relationship now: the driver by their join code, the carrier by driverId — the
   standing thread, not a shipment. */
export async function driverStartCall(joinCode: string): Promise<CallStartResult> {
  const ctx = await driverCtx(joinCode);
  return ctx ? startOnCtx(ctx) : { ok: false, error: 'forbidden' };
}
export async function driverAnswerCall(joinCode: string, callId: string): Promise<CallStartResult> {
  const ctx = await driverCtx(joinCode);
  return ctx ? joinOnCtx(ctx, callId) : { ok: false, error: 'forbidden' };
}
export async function driverEndCall(joinCode: string, callId: string, outcome: CallOutcome): Promise<CallActionResult> {
  const ctx = await driverCtx(joinCode);
  return ctx ? endOnCtx(ctx, callId, outcome) : { ok: false, error: 'forbidden' };
}
export async function driverCallHistory(joinCode: string): Promise<CallView[]> {
  const ctx = await driverCtx(joinCode);
  return ctx ? listOnThread(ctx.thread.id) : [];
}

export async function carrierStartCallToDriver(carrierId: string, driverId: string): Promise<CallStartResult> {
  const ctx = await carrierDriverCtx(carrierId, driverId);
  return ctx ? startOnCtx(ctx) : { ok: false, error: 'forbidden' };
}
export async function carrierAnswerDriverCall(carrierId: string, driverId: string, callId: string): Promise<CallStartResult> {
  const ctx = await carrierDriverCtx(carrierId, driverId);
  return ctx ? joinOnCtx(ctx, callId) : { ok: false, error: 'forbidden' };
}
export async function carrierEndDriverCall(carrierId: string, driverId: string, callId: string, outcome: CallOutcome): Promise<CallActionResult> {
  const ctx = await carrierDriverCtx(carrierId, driverId);
  return ctx ? endOnCtx(ctx, callId, outcome) : { ok: false, error: 'forbidden' };
}
export async function carrierDriverCallHistory(carrierId: string, driverId: string): Promise<CallView[]> {
  const ctx = await carrierDriverCtx(carrierId, driverId);
  return ctx ? listOnThread(ctx.thread.id) : [];
}

/* ------------------------------------------------------------------ carrier↔customer (session both sides) */
export async function customerStartCall(accountId: string, orderId: string): Promise<CallStartResult> {
  const ctx = await customerCtx(accountId, orderId);
  return ctx ? startOnCtx(ctx) : { ok: false, error: 'forbidden' };
}
export async function customerAnswerCall(accountId: string, orderId: string, callId: string): Promise<CallStartResult> {
  const ctx = await customerCtx(accountId, orderId);
  return ctx ? joinOnCtx(ctx, callId) : { ok: false, error: 'forbidden' };
}
export async function customerEndCall(accountId: string, orderId: string, callId: string, outcome: CallOutcome): Promise<CallActionResult> {
  const ctx = await customerCtx(accountId, orderId);
  return ctx ? endOnCtx(ctx, callId, outcome) : { ok: false, error: 'forbidden' };
}
export async function customerCallHistory(accountId: string, orderId: string): Promise<CallView[]> {
  const ctx = await customerCtx(accountId, orderId);
  return ctx ? listOnThread(ctx.thread.id) : [];
}

export async function carrierStartCallToCustomer(carrierId: string, orderId: string): Promise<CallStartResult> {
  const ctx = await carrierCustomerCtx(carrierId, orderId);
  return ctx ? startOnCtx(ctx) : { ok: false, error: 'forbidden' };
}
export async function carrierAnswerCustomerCall(carrierId: string, orderId: string, callId: string): Promise<CallStartResult> {
  const ctx = await carrierCustomerCtx(carrierId, orderId);
  return ctx ? joinOnCtx(ctx, callId) : { ok: false, error: 'forbidden' };
}
export async function carrierEndCustomerCall(carrierId: string, orderId: string, callId: string, outcome: CallOutcome): Promise<CallActionResult> {
  const ctx = await carrierCustomerCtx(carrierId, orderId);
  return ctx ? endOnCtx(ctx, callId, outcome) : { ok: false, error: 'forbidden' };
}
export async function carrierCustomerCallHistory(carrierId: string, orderId: string): Promise<CallView[]> {
  const ctx = await carrierCustomerCtx(carrierId, orderId);
  return ctx ? listOnThread(ctx.thread.id) : [];
}

/* ------------------------------------------------------------------ incoming-call poll (the ring) */
/** Find the live (ringing) call where THIS actor is the callee, across the actor's threads. NAME-only.
 *  Derived-on-read (no cron, no outbound) — exactly like the unread badge. */
async function incomingFor(threadIds: { id: string; kind: string; driverId: string | null; orderId: string | null }[], calleeRole: CallRole): Promise<IncomingCall | null> {
  if (threadIds.length === 0) return null;
  const call = await prisma.callLog.findFirst({
    where: { state: 'ringing', calleeRole, threadId: { in: threadIds.map((t) => t.id) } },
    orderBy: { startedAt: 'desc' },
  });
  if (!call) return null;
  const t = threadIds.find((x) => x.id === call.threadId);
  if (!t) return null;
  const threadKind = t.kind === 'driver_standing' ? 'driver_standing' : 'carrier_customer';
  // key = what the CARRIER's answer/end take (driverId for the standing thread, orderId for the
  // customer thread). The driver answers by join code, so the driver side ignores key.
  const key = threadKind === 'driver_standing' ? (t.driverId ?? '') : (t.orderId ?? '');
  if (!key) return null;
  return { callId: call.id, threadKind, key, fromName: call.callerName };
}

export async function driverIncomingCall(joinCode: string): Promise<IncomingCall | null> {
  const code = joinCode.trim();
  if (!code) return null;
  const driver = await prisma.driver.findUnique({ where: { joinCode: code }, select: { id: true, deletedAt: true } });
  if (!driver || driver.deletedAt) return null;
  const threads = await prisma.thread.findMany({ where: { kind: 'driver_standing', driverId: driver.id }, select: { id: true, kind: true, driverId: true, orderId: true } });
  return incomingFor(threads, 'driver');
}

export async function carrierIncomingCall(carrierId: string): Promise<IncomingCall | null> {
  // Presence heartbeat (Slice 3): this 4s poll IS the carrier's heartbeat surface. Throttled + best-effort.
  await touchCarrierSeen(carrierId);
  // Voice rings only on the two human-conversation kinds — the driver STANDING thread and the
  // customer order thread. The per-carrier 'system' (Lintas) channel and the Group armada are
  // excluded (no 1:1 voice — D5 voice is 1:1; the group has no call button).
  const threads = await prisma.thread.findMany({ where: { carrierId, kind: { in: ['driver_standing', 'carrier_customer'] } }, select: { id: true, kind: true, driverId: true, orderId: true } });
  return incomingFor(threads, 'carrier');
}

export async function customerIncomingCall(accountId: string, orderId: string): Promise<IncomingCall | null> {
  if (!(await customerOwnsOrder(accountId, orderId))) return null;
  await touchCustomerSeen(accountId); // presence heartbeat (Slice 3) — throttled + best-effort
  const threads = await prisma.thread.findMany({ where: { kind: 'carrier_customer', orderId }, select: { id: true, kind: true, driverId: true, orderId: true } });
  return incomingFor(threads, 'customer');
}
