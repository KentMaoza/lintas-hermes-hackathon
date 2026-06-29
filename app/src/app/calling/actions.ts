'use server';

import { requireSession, AuthError } from '@/lib/auth';
import { getMyCarrier } from '@/lib/carrier-repo';
import {
  driverStartCall, driverAnswerCall, driverEndCall, driverCallHistory, driverIncomingCall,
  carrierStartCallToDriver, carrierAnswerDriverCall, carrierEndDriverCall, carrierDriverCallHistory, carrierIncomingCall,
  customerStartCall, customerAnswerCall, customerEndCall, customerCallHistory, customerIncomingCall,
  carrierStartCallToCustomer, carrierAnswerCustomerCall, carrierEndCustomerCall, carrierCustomerCallHistory,
  type CallStartResult, type CallActionResult, type CallView, type IncomingCall, type CallConnect,
} from '@/lib/call-repo';
import { driverUnreadCounts } from '@/lib/messaging-repo';
import type { CallOutcome } from '@/lib/call';
import { logger } from '@/lib/log';
import { captureError } from '@/lib/observability';

/**
 * Voice-calling server actions (BUILD-PLAN-VOICE-CALLING §V3). Thin auth-gated transport over
 * call-repo (which RE-CHECKS ownership on every op — driver by join code, carrier/customer by
 * session). Returns `{ appId, channel, token, uid, callId }` for the client to join the Agora
 * channel; the App Certificate never leaves the server. NO outbound push (1.11) — the ring is the
 * derived-on-read poll below. Nothing here logs a name or a phone (PDP).
 */
const vlog = logger('voice');

const startFail = (e: unknown): CallStartResult => {
  if (e instanceof AuthError) return { ok: false, error: e.code };
  captureError(e, 'voice');
  vlog.error({ err: e }, 'call start/answer action failed');
  return { ok: false, error: 'unknown_error' };
};
const actFail = (e: unknown): CallActionResult => {
  if (e instanceof AuthError) return { ok: false, error: e.code };
  captureError(e, 'voice');
  vlog.error({ err: e }, 'call end action failed');
  return { ok: false, error: 'unknown_error' };
};

async function myCarrierId(): Promise<string> {
  const s = await requireSession();
  const c = await getMyCarrier(s.accountId);
  if (!c) throw new AuthError('forbidden');
  return c.id;
}

/* ---- carrier↔driver: driver side (no-login, the join code is the bearer auth). Standing thread
   (D-SUPIR-2): keyed by the join code only — survives idle/delivered. ---- */
export async function driverCallStart(joinCode: string): Promise<CallStartResult> {
  try { return await driverStartCall(joinCode); } catch (e) { return startFail(e); }
}
export async function driverCallAnswer(joinCode: string, callId: string): Promise<CallStartResult> {
  try { return await driverAnswerCall(joinCode, callId); } catch (e) { return startFail(e); }
}
export async function driverCallEnd(joinCode: string, callId: string, outcome: CallOutcome): Promise<CallActionResult> {
  try { return await driverEndCall(joinCode, callId, outcome); } catch (e) { return actFail(e); }
}
export async function driverCallHistoryAction(joinCode: string): Promise<CallView[]> {
  try { return await driverCallHistory(joinCode); } catch (e) { vlog.error({ err: e }, 'driver call history failed'); return []; }
}
/** Combined driver poll (supir-chat Wave 2): the incoming-call ring AND the Pesan unread counts on
 *  ONE 4s cadence — no new cron, no push (1.11). One payload feeds the call banner + the tab badge. */
export async function driverPoll(joinCode: string): Promise<{ incoming: IncomingCall | null; unreadStanding: number; unreadGroup: number }> {
  try {
    const [incoming, counts] = await Promise.all([driverIncomingCall(joinCode), driverUnreadCounts(joinCode)]);
    return { incoming, unreadStanding: counts.standing, unreadGroup: counts.group };
  } catch (e) {
    vlog.error({ err: e }, 'driver poll failed');
    return { incoming: null, unreadStanding: 0, unreadGroup: 0 };
  }
}

/* ---- carrier↔driver: carrier side (session) — keyed by driverId (the standing relationship) ---- */
export async function carrierCallDriverStart(driverId: string): Promise<CallStartResult> {
  try { return await carrierStartCallToDriver(await myCarrierId(), driverId); } catch (e) { return startFail(e); }
}
export async function carrierCallDriverAnswer(driverId: string, callId: string): Promise<CallStartResult> {
  try { return await carrierAnswerDriverCall(await myCarrierId(), driverId, callId); } catch (e) { return startFail(e); }
}
export async function carrierCallDriverEnd(driverId: string, callId: string, outcome: CallOutcome): Promise<CallActionResult> {
  try { return await carrierEndDriverCall(await myCarrierId(), driverId, callId, outcome); } catch (e) { return actFail(e); }
}
export async function carrierDriverCallHistoryAction(driverId: string): Promise<CallView[]> {
  try { return await carrierDriverCallHistory(await myCarrierId(), driverId); } catch (e) { vlog.error({ err: e }, 'carrier-driver call history failed'); return []; }
}

/* ---- carrier↔customer: carrier side (session) ---- */
export async function carrierCallCustomerStart(orderId: string): Promise<CallStartResult> {
  try { return await carrierStartCallToCustomer(await myCarrierId(), orderId); } catch (e) { return startFail(e); }
}
export async function carrierCallCustomerAnswer(orderId: string, callId: string): Promise<CallStartResult> {
  try { return await carrierAnswerCustomerCall(await myCarrierId(), orderId, callId); } catch (e) { return startFail(e); }
}
export async function carrierCallCustomerEnd(orderId: string, callId: string, outcome: CallOutcome): Promise<CallActionResult> {
  try { return await carrierEndCustomerCall(await myCarrierId(), orderId, callId, outcome); } catch (e) { return actFail(e); }
}
export async function carrierCustomerCallHistoryAction(orderId: string): Promise<CallView[]> {
  try { return await carrierCustomerCallHistory(await myCarrierId(), orderId); } catch (e) { vlog.error({ err: e }, 'carrier-customer call history failed'); return []; }
}

/** The carrier's incoming-call poll (in-app ring across ALL their conversations). */
export async function carrierPollIncoming(): Promise<IncomingCall | null> {
  try { return await carrierIncomingCall(await myCarrierId()); } catch (e) { vlog.error({ err: e }, 'carrier poll failed'); return null; }
}

/* ---- carrier↔customer: customer side (session) ---- */
export async function customerCallStart(orderId: string): Promise<CallStartResult> {
  try { const s = await requireSession(); return await customerStartCall(s.accountId, orderId); } catch (e) { return startFail(e); }
}
export async function customerCallAnswer(orderId: string, callId: string): Promise<CallStartResult> {
  try { const s = await requireSession(); return await customerAnswerCall(s.accountId, orderId, callId); } catch (e) { return startFail(e); }
}
export async function customerCallEnd(orderId: string, callId: string, outcome: CallOutcome): Promise<CallActionResult> {
  try { const s = await requireSession(); return await customerEndCall(s.accountId, orderId, callId, outcome); } catch (e) { return actFail(e); }
}
export async function customerCallHistoryAction(orderId: string): Promise<CallView[]> {
  try { const s = await requireSession(); return await customerCallHistory(s.accountId, orderId); } catch (e) { vlog.error({ err: e }, 'customer call history failed'); return []; }
}
/** The customer's incoming-call poll for THIS order (in-app ring on the status page). */
export async function customerPollIncoming(orderId: string): Promise<IncomingCall | null> {
  try { const s = await requireSession(); return await customerIncomingCall(s.accountId, orderId); } catch (e) { vlog.error({ err: e }, 'customer poll failed'); return null; }
}

export type { CallStartResult, CallActionResult, CallView, IncomingCall, CallConnect };
export type { CallOutcome };
