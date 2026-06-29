/**
 * DB-gated integration test for the pinned "Lintas" system/notification channel
 * (BUILD-PLAN-CHAT-WHATSAPP.md, Slice 0). Proves:
 *   - one read-only ('closed') system thread per carrier, name-only ("Lintas"), idempotent create
 *   - postSystemMessage surfaces as carrier-unread; a repeat on the same dedupKey is a no-op
 *   - the system thread is EXCLUDED from the carrier voice incoming-call poll (blast-radius fix)
 *   - thread_system_carrier_unique forbids a 2nd system thread; the soft-lock indexes survive
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import { getOrCreateSystemThread, postSystemMessage, getCarrierSystemThreadView } from './system-channel-repo';
import { carrierIncomingCall } from './call-repo';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_sys';
const ID = (s: string) => `${s}_${TAG}`;
const CARRIER_PHONE = '+628991SYS001';

async function cleanup() {
  const threads = await prisma.thread.findMany({ where: { carrierId: ID('car') }, select: { id: true } });
  if (threads.length) {
    const ids = threads.map((t) => t.id);
    await prisma.message.deleteMany({ where: { threadId: { in: ids } } });
    await prisma.callLog.deleteMany({ where: { threadId: { in: ids } } });
  }
  await prisma.thread.deleteMany({ where: { carrierId: ID('car') } });
  await prisma.carrier.deleteMany({ where: { id: ID('car') } });
}

async function seed() {
  await prisma.carrier.create({ data: { id: ID('car'), companyName: 'CV Sistem Kaltim', status: 'verified', picPhone: CARRIER_PHONE } });
}

const noPhone = (obj: unknown) => !JSON.stringify(obj).match(/\+62|[0-9]{9,}/);

d('Lintas system channel (live DB)', () => {
  beforeEach(async () => { await cleanup(); });
  afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

  it('creates one pinned, read-only Lintas thread per carrier; name-only; idempotent', async () => {
    await seed();
    const v = await getCarrierSystemThreadView(ID('car'));
    expect(v.kind).toBe('system');
    expect(v.otherName).toBe('Lintas');
    expect(v.closed).toBe(true); // read-only — the carrier never replies
    expect(v.messages).toEqual([]);
    expect(v.unread).toBe(0);
    expect(noPhone(v)).toBe(true);
    const a = await getOrCreateSystemThread(ID('car'));
    const b = await getOrCreateSystemThread(ID('car'));
    expect(a.id).toBe(b.id);
    expect(await prisma.thread.count({ where: { kind: 'system', carrierId: ID('car') } })).toBe(1);
  });

  it('posts a system message and surfaces it as carrier-unread', async () => {
    await seed();
    expect(await postSystemMessage(ID('car'), 'Order baru masuk — tanggapi cepat.', `offer:${TAG}:1`)).toEqual({ ok: true });
    const v = await getCarrierSystemThreadView(ID('car'));
    expect(v.messages.at(-1)).toMatchObject({ senderRole: 'system', senderName: 'Lintas', body: 'Order baru masuk — tanggapi cepat.' });
    expect(v.unread).toBe(1);
    expect(noPhone(v)).toBe(true);
  });

  it('dedups a repeat post on the same dedupKey (idempotent emit from retry/sweep)', async () => {
    await seed();
    expect(await postSystemMessage(ID('car'), 'Customer sudah membayar.', `paid:${TAG}`)).toEqual({ ok: true });
    expect(await postSystemMessage(ID('car'), 'Customer sudah membayar.', `paid:${TAG}`)).toEqual({ ok: true, deduped: true });
    expect(await postSystemMessage(ID('car'), 'Dana sudah ditransfer.', `payout:${TAG}`)).toEqual({ ok: true });
    const v = await getCarrierSystemThreadView(ID('car'));
    expect(v.messages.length).toBe(2); // two distinct events; the retry was deduped
  });

  it('the system thread is EXCLUDED from the carrier voice incoming-call poll', async () => {
    await seed();
    const thread = await getOrCreateSystemThread(ID('car'));
    // a ringing call seeded onto the system thread with the carrier as callee must never surface
    await prisma.callLog.create({ data: { id: `cal_sys_${TAG}`, threadId: thread.id, kind: 'system', callerRole: 'system', callerName: 'Lintas', calleeRole: 'carrier', calleeName: 'CV Sistem Kaltim', channel: thread.id, state: 'ringing' } });
    expect(await carrierIncomingCall(ID('car'))).toBeNull();
  });

  it('thread_system_carrier_unique forbids a 2nd system thread for the same carrier', async () => {
    await seed();
    await getOrCreateSystemThread(ID('car'));
    await expect(
      prisma.thread.create({ data: { id: `thr_sysdup_${TAG}`, kind: 'system', carrierId: ID('car'), orderId: null } }),
    ).rejects.toThrow();
    expect(await prisma.thread.count({ where: { kind: 'system', carrierId: ID('car') } })).toBe(1);
  });

  it('the soft-lock + system partial unique indexes are present', async () => {
    const rows = await prisma.$queryRawUnsafe<{ indexname: string }[]>(
      "SELECT indexname FROM pg_indexes WHERE indexname IN ('offer_active_truck_unique','shipment_active_driver_unique','offers_carrier_pending_idx','thread_system_carrier_unique')",
    );
    expect(rows.map((r) => r.indexname).sort()).toEqual(['offer_active_truck_unique', 'offers_carrier_pending_idx', 'shipment_active_driver_unique', 'thread_system_carrier_unique']);
  });
});
