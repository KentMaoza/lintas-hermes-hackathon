/**
 * DB-gated integration test for voice calling (BUILD-PLAN-VOICE-CALLING §8, re-keyed for the
 * supir-chat STANDING thread — D-SUPIR-2). Proves:
 *   - lifecycle: startCall (ringing) → poll incoming → answer (answered) → end (ended) + durationSec
 *   - carrier↔driver voice binds to the STANDING thread (keyed by driverId / join code, not a shipment)
 *   - outcomes: caller hangs up before answer → missed; callee Decline → declined
 *   - NAME-ONLY (1.7): no phone in the start payload, the incoming poll, or the history
 *   - auth scoping: wrong joinCode / wrong carrier / non-owner customer → forbidden
 *   - a revoked join code mid-call → answer/end denied
 *   - one active call per thread (the start guard)
 *   - the standing thread is ALWAYS callable (a delivered shipment does NOT block — idle drivers
 *     reachable); a settled order DOES block the customer↔carrier call
 *   - the channel = the thread id; token is the stub token; the App Certificate never appears
 *   - the soft-lock + thread partial unique indexes survive the migration
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import {
  driverStartCall, driverAnswerCall, driverEndCall, driverCallHistory, driverIncomingCall,
  carrierStartCallToDriver, carrierEndDriverCall, carrierDriverCallHistory, carrierIncomingCall,
  customerStartCall, customerEndCall, customerIncomingCall,
  carrierStartCallToCustomer, carrierAnswerCustomerCall, carrierEndCustomerCall,
} from './call-repo';
import { setCostSink, type CostEvent } from '../vendors/cost-meter';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_call';
const ID = (s: string) => `${s}_${TAG}`;
const JOIN = 'CALLJOIN1';
const CUST_PHONE = '+62899CALL001';

async function cleanup() {
  // Standing (driver) threads are not order-bound; sweep by carrierId too.
  const threads = await prisma.thread.findMany({ where: { OR: [{ orderId: ID('ord') }, { carrierId: ID('car') }] }, select: { id: true } });
  if (threads.length) {
    await prisma.callLog.deleteMany({ where: { threadId: { in: threads.map((t) => t.id) } } });
    await prisma.message.deleteMany({ where: { threadId: { in: threads.map((t) => t.id) } } });
    await prisma.threadReadCursor.deleteMany({ where: { threadId: { in: threads.map((t) => t.id) } } });
  }
  await prisma.thread.deleteMany({ where: { OR: [{ orderId: ID('ord') }, { carrierId: ID('car') }] } });
  await prisma.shipment.deleteMany({ where: { id: ID('shp') } });
  await prisma.order.deleteMany({ where: { id: ID('ord') } });
  await prisma.driver.deleteMany({ where: { carrierId: ID('car') } });
  await prisma.carrier.deleteMany({ where: { id: ID('car') } });
  await prisma.customer.deleteMany({ where: { id: ID('cus') } });
  await prisma.account.deleteMany({ where: { phone: CUST_PHONE } });
}

async function seed(orderState = 'dispatched', shipmentState = 'in_transit') {
  await prisma.carrier.create({ data: { id: ID('car'), companyName: 'CV Call Kaltim', status: 'verified', picPhone: '+628110000000' } });
  await prisma.driver.create({ data: { id: ID('drv'), carrierId: ID('car'), name: 'Driver Andi', phone: '+628120000000', joinCode: JOIN, verificationStatus: 'verified' } });
  await prisma.account.create({ data: { id: ID('acc'), phone: CUST_PHONE } });
  await prisma.customer.create({ data: { id: ID('cus'), accountId: ID('acc'), companyName: 'PT Muat Sejahtera', picPhone: '+628130000000' } });
  await prisma.order.create({ data: { id: ID('ord'), customerId: ID('cus'), chosenCarrierId: ID('car'), state: orderState as 'dispatched', truckClass: 'lowbed', weightTon: 20 } });
  await prisma.shipment.create({ data: { id: ID('shp'), orderId: ID('ord'), carrierId: ID('car'), truckId: ID('trk'), driverId: ID('drv'), state: shipmentState as 'in_transit' } });
}

const noPhone = (obj: unknown) => !JSON.stringify(obj).match(/\+62|[0-9]{9,}/);

d('voice calling (live DB)', () => {
  beforeEach(async () => { await cleanup(); });
  afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

  it('carrier↔driver lifecycle on the STANDING thread: start → ring → answer → end, durationSec; name-only; stub token', async () => {
    await seed();
    // carrier starts → ringing; channel = standing thread id; uid = carrier(1); stub token; no phone
    const started = await carrierStartCallToDriver(ID('car'), ID('drv'));
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const thread = await prisma.thread.findFirstOrThrow({ where: { kind: 'driver_standing', carrierId: ID('car'), driverId: ID('drv') } });
    expect(started.call.channel).toBe(thread.id);
    expect(started.call.appId).toBe('stub-app-id');
    expect(started.call.token).toBe(`stub-token-${thread.id}`);
    expect(started.call.uid).toBe(1);
    expect(noPhone(started.call)).toBe(true);
    const callId = started.call.callId;

    // the driver sees the incoming call (poll) — by the carrier's NAME, never a phone
    const incoming = await driverIncomingCall(JOIN);
    expect(incoming).not.toBeNull();
    expect(incoming!.callId).toBe(callId);
    expect(incoming!.key).toBe(ID('drv')); // carrier-side answer key = driverId
    expect(incoming!.threadKind).toBe('driver_standing');
    expect(incoming!.fromName).toBe('CV Call Kaltim');
    expect(noPhone(incoming)).toBe(true);

    // driver answers (by join code only) → answered; uid = driver(2)
    const answered = await driverAnswerCall(JOIN, callId);
    expect(answered.ok).toBe(true);
    if (!answered.ok) return;
    expect(answered.call.uid).toBe(2);
    let row = await prisma.callLog.findUniqueOrThrow({ where: { id: callId } });
    expect(row.state).toBe('answered');
    expect(row.answeredAt).not.toBeNull();

    // simulate a 90s call, then the carrier hangs up → ended + durationSec ~90
    await prisma.callLog.update({ where: { id: callId }, data: { answeredAt: new Date(Date.now() - 90_000) } });
    expect(await carrierEndDriverCall(ID('car'), ID('drv'), callId, 'ended')).toEqual({ ok: true });
    row = await prisma.callLog.findUniqueOrThrow({ where: { id: callId } });
    expect(row.state).toBe('ended');
    expect(row.durationSec).toBeGreaterThanOrEqual(85);
    expect(row.endedAt).not.toBeNull();

    // history (both sides) shows the call, name-only
    const hist = await driverCallHistory(JOIN);
    expect(hist).toHaveLength(1);
    expect(hist[0]).toMatchObject({ state: 'ended', callerName: 'CV Call Kaltim', calleeName: 'Driver Andi' });
    expect(noPhone(hist)).toBe(true);
    expect(noPhone(await carrierDriverCallHistory(ID('car'), ID('drv')))).toBe(true);

    // the incoming poll is now empty (no ringing call)
    expect(await driverIncomingCall(JOIN)).toBeNull();
  });

  it('missed (caller hangs up before answer) and declined (callee taps Decline)', async () => {
    await seed();
    const a = await carrierStartCallToDriver(ID('car'), ID('drv'));
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    expect(await carrierEndDriverCall(ID('car'), ID('drv'), a.call.callId, 'missed')).toEqual({ ok: true });
    const missed = await prisma.callLog.findUniqueOrThrow({ where: { id: a.call.callId } });
    expect(missed.state).toBe('missed');
    expect(missed.durationSec).toBeNull();

    const b = await carrierStartCallToDriver(ID('car'), ID('drv'));
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    expect(await driverEndCall(JOIN, b.call.callId, 'declined')).toEqual({ ok: true });
    expect((await prisma.callLog.findUniqueOrThrow({ where: { id: b.call.callId } })).state).toBe('declined');
  });

  it('auth scoping: wrong carrier / wrong join code / non-owner customer cannot start or peek', async () => {
    await seed();
    expect(await carrierStartCallToDriver('car_other', ID('drv'))).toEqual({ ok: false, error: 'forbidden' });
    expect(await driverStartCall('WRONGCODE')).toEqual({ ok: false, error: 'forbidden' });
    expect(await driverIncomingCall('WRONGCODE')).toBeNull();
    expect(await customerStartCall('acc_intruder', ID('ord'))).toEqual({ ok: false, error: 'forbidden' });
    expect(await customerIncomingCall('acc_intruder', ID('ord'))).toBeNull();
  });

  it('a revoked join code blocks answering / ending mid-call', async () => {
    await seed();
    const a = await carrierStartCallToDriver(ID('car'), ID('drv'));
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    await prisma.driver.update({ where: { id: ID('drv') }, data: { joinCode: null } }); // revoke
    expect(await driverAnswerCall(JOIN, a.call.callId)).toEqual({ ok: false, error: 'forbidden' });
    expect(await driverEndCall(JOIN, a.call.callId, 'ended')).toEqual({ ok: false, error: 'forbidden' });
    expect(await driverIncomingCall(JOIN)).toBeNull();
  });

  it('only one active call per thread (the start guard)', async () => {
    await seed();
    const a = await carrierStartCallToDriver(ID('car'), ID('drv'));
    expect(a.ok).toBe(true);
    expect(await carrierStartCallToDriver(ID('car'), ID('drv'))).toEqual({ ok: false, error: 'call_in_progress' });
    expect(await driverStartCall(JOIN)).toEqual({ ok: false, error: 'call_in_progress' });
  });

  it('the standing thread is callable even on a delivered shipment; a settled order blocks the customer call', async () => {
    await seed('delivered', 'delivered');
    // D-SUPIR-2: the standing thread has no shipment lifecycle, so calling an idle/delivered driver works
    expect((await carrierStartCallToDriver(ID('car'), ID('drv'))).ok).toBe(true);

    // settled order → customer↔carrier call blocked (the customer thread auto-closes)
    await prisma.order.update({ where: { id: ID('ord') }, data: { state: 'settled' } });
    expect(await customerStartCall(ID('acc'), ID('ord'))).toEqual({ ok: false, error: 'thread_closed' });
    expect(await carrierStartCallToCustomer(ID('car'), ID('ord'))).toEqual({ ok: false, error: 'thread_closed' });
  });

  it('carrier↔customer: customer calls carrier, name-only, carrier answers + ends', async () => {
    await seed('dispatched', 'assigned');
    const started = await customerStartCall(ID('acc'), ID('ord'));
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    expect(started.call.uid).toBe(3); // customer
    expect(noPhone(started.call)).toBe(true);

    const incoming = await carrierIncomingCall(ID('car'));
    expect(incoming).not.toBeNull();
    expect(incoming!.threadKind).toBe('carrier_customer');
    expect(incoming!.key).toBe(ID('ord'));
    expect(incoming!.fromName).toBe('PT Muat Sejahtera'); // customer NAME, never picPhone
    expect(noPhone(incoming)).toBe(true);

    const ans = await carrierAnswerCustomerCall(ID('car'), ID('ord'), started.call.callId);
    expect(ans.ok).toBe(true);
    if (!ans.ok) return;
    expect(ans.call.uid).toBe(1); // carrier
    expect(await carrierEndCustomerCall(ID('car'), ID('ord'), started.call.callId, 'ended')).toEqual({ ok: true });
    expect((await prisma.callLog.findUniqueOrThrow({ where: { id: started.call.callId } })).state).toBe('ended');

    expect(await customerEndCall(ID('acc'), ID('ord'), started.call.callId, 'ended')).toEqual({ ok: true });
  });

  it('meters the per-minute call cost exactly once (no double-meter on a redundant end)', async () => {
    await seed();
    const events: CostEvent[] = [];
    setCostSink((e) => events.push(e));
    try {
      const a = await carrierStartCallToDriver(ID('car'), ID('drv'));
      expect(a.ok).toBe(true);
      if (!a.ok) return;
      await driverAnswerCall(JOIN, a.call.callId); // → answered
      await prisma.callLog.update({ where: { id: a.call.callId }, data: { answeredAt: new Date(Date.now() - 60_000) } });
      expect(await carrierEndDriverCall(ID('car'), ID('drv'), a.call.callId, 'ended')).toEqual({ ok: true });
      // a redundant second end (already terminal) must NOT meter the call cost again
      expect(await driverEndCall(JOIN, a.call.callId, 'ended')).toEqual({ ok: true });
      expect(events.filter((e) => e.vendor === 'voice' && e.op === 'call')).toHaveLength(1);
    } finally {
      setCostSink(() => { /* reset to no-op */ });
    }
  });

  it('the soft-lock + thread partial unique indexes survive the voice + supir-chat migrations', async () => {
    const rows = await prisma.$queryRawUnsafe<{ indexname: string }[]>(
      "SELECT indexname FROM pg_indexes WHERE indexname IN ('offer_active_truck_unique','shipment_active_driver_unique','offers_carrier_pending_idx','thread_customer_order_unique','thread_driver_standing_unique','thread_fleet_group_unique')",
    );
    expect(rows.map((r) => r.indexname).sort()).toEqual([
      'offer_active_truck_unique', 'offers_carrier_pending_idx', 'shipment_active_driver_unique',
      'thread_customer_order_unique', 'thread_driver_standing_unique', 'thread_fleet_group_unique',
    ]);
  });
});
