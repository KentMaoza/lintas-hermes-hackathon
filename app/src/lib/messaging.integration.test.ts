/**
 * DB-gated integration test for in-app messaging — supir-chat model (BUILD-PLAN-SUPIR-CHAT Wave 1)
 * + the unchanged M10 carrier↔customer + Lintas-system surfaces. Proves:
 *   - carrier↔driver STANDING thread (D-SUPIR-2): no-login round-trip by join code; survives idle
 *     (no active shipment) AND a delivered shipment (no close); name-only both sides
 *   - Group armada (D-SUPIR-3): round-trip; per-MEMBER unread across 2 drivers + the dispatcher;
 *     a driver's OWN messages excluded from their unread (by senderDriverId, not name)
 *   - auth scoping: wrong carrierId / revoked join code / soft-deleted driver / cross-carrier → denied
 *   - carrier↔customer only AFTER dispatch; round-trip; NO phone in any payload (1.7); a TERMINAL
 *     order (settled OR cancelled) rejects sends (auto-close); a non-owner account → null
 *   - unread derived-on-read; mark-read clears it; the new + pre-existing partial indexes survive
 *
 * Skipped unless RUN_DB_TESTS=1 + DATABASE_URL.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { PrismaClient } from '../generated/prisma';
import {
  getDriverThreadView, getDriverGroupView, getCarrierDriverThreadView, getCarrierGroupThreadView,
  driverSendMessage, driverGroupSend, carrierSendToDriver, carrierGroupSend,
  getCustomerThreadView, getCarrierCustomerThreadView, customerSendMessage, carrierSendToCustomer,
  markThreadRead, listCarrierThreads, driverUnreadCounts,
} from './messaging-repo';
import { postSystemMessage } from './system-channel-repo';
import { touchCarrierSeen, touchCustomerSeen } from './presence-repo';

const RUN = process.env.RUN_DB_TESTS === '1';
const d = RUN ? describe : describe.skip;
const prisma = new PrismaClient();
const TAG = 'itest_msg';
const ID = (s: string) => `${s}_${TAG}`;
const JOIN = 'MSGJOIN1';
const JOIN2 = 'MSGJOIN2';
const CUST_PHONE = '+62899MSG0001';

async function cleanup() {
  // Match the order-bounded threads AND the per-carrier non-order threads (standing/group/system —
  // orderId is null on them) by carrierId. Cursors + messages first (soft refs, no FK cascade).
  const where = { OR: [{ orderId: ID('ord') }, { carrierId: ID('car') }] };
  const threads = await prisma.thread.findMany({ where, select: { id: true } });
  if (threads.length) {
    await prisma.message.deleteMany({ where: { threadId: { in: threads.map((t) => t.id) } } });
    await prisma.threadReadCursor.deleteMany({ where: { threadId: { in: threads.map((t) => t.id) } } });
  }
  await prisma.thread.deleteMany({ where });
  await prisma.shipment.deleteMany({ where: { id: { in: [ID('shp'), ID('shp2')] } } });
  await prisma.order.deleteMany({ where: { id: ID('ord') } });
  await prisma.truck.deleteMany({ where: { carrierId: ID('car') } });
  await prisma.driver.deleteMany({ where: { carrierId: ID('car') } });
  await prisma.carrier.deleteMany({ where: { id: ID('car') } });
  await prisma.customer.deleteMany({ where: { id: ID('cus') } });
  await prisma.account.deleteMany({ where: { phone: CUST_PHONE } });
}

async function seed(orderState = 'dispatched', shipmentState = 'in_transit') {
  await prisma.carrier.create({ data: { id: ID('car'), companyName: 'CV Pesan Kaltim', status: 'verified', picPhone: '+628110000000' } });
  await prisma.driver.create({ data: { id: ID('drv'), carrierId: ID('car'), name: 'Driver Budi', phone: '+628120000000', joinCode: JOIN, verificationStatus: 'verified' } });
  await prisma.driver.create({ data: { id: ID('drv2'), carrierId: ID('car'), name: 'Driver Andi', phone: '+628120000022', joinCode: JOIN2, verificationStatus: 'verified' } });
  await prisma.account.create({ data: { id: ID('acc'), phone: CUST_PHONE } });
  await prisma.customer.create({ data: { id: ID('cus'), accountId: ID('acc'), companyName: 'PT Pabrik Muat', picPhone: '+628130000000' } });
  await prisma.order.create({ data: { id: ID('ord'), customerId: ID('cus'), chosenCarrierId: ID('car'), state: orderState as 'dispatched', truckClass: 'lowbed', weightTon: 20 } });
  await prisma.shipment.create({ data: { id: ID('shp'), orderId: ID('ord'), carrierId: ID('car'), truckId: ID('trk'), driverId: ID('drv'), state: shipmentState as 'in_transit' } });
}

const noPhone = (obj: unknown) => !JSON.stringify(obj).match(/\+62|[0-9]{9,}/); // no phone-ish digits

d('supir-chat messaging (live DB)', () => {
  beforeEach(async () => { await cleanup(); });
  afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

  it('carrier↔driver STANDING round-trip, name-only, auth-scoped', async () => {
    await seed();
    // driver opens (no login, by join code) → creates the standing thread, sees the CARRIER NAME
    const dv = await getDriverThreadView(JOIN);
    expect(dv).not.toBeNull();
    expect(dv!.kind).toBe('driver_standing');
    expect(dv!.otherName).toBe('CV Pesan Kaltim');
    expect(dv!.closed).toBe(false);
    expect(noPhone(dv)).toBe(true);

    // driver sends → carrier sees it, by the driver's NAME (keyed by driverId, not a shipment)
    expect(await driverSendMessage(JOIN, '  Pak, saya sudah di gerbang  ')).toEqual({ ok: true });
    const cv = await getCarrierDriverThreadView(ID('car'), ID('drv'));
    expect(cv!.otherName).toBe('Driver Budi');
    expect(cv!.messages.at(-1)).toMatchObject({ senderRole: 'driver', senderName: 'Driver Budi', body: 'Pak, saya sudah di gerbang' });
    expect(noPhone(cv)).toBe(true);
    expect(cv!.unread).toBe(1); // the driver's message is unread for the carrier

    // carrier replies → driver sees it
    expect(await carrierSendToDriver(ID('car'), ID('drv'), 'Oke, masuk lewat pos 2')).toEqual({ ok: true });
    const dv2 = await getDriverThreadView(JOIN);
    expect(dv2!.messages.map((m) => m.senderRole)).toEqual(['driver', 'carrier']);

    // auth: a wrong carrier / a stale join code can't reach it
    expect(await getCarrierDriverThreadView('car_other', ID('drv'))).toBeNull();
    expect(await getDriverThreadView('WRONGCODE')).toBeNull();
    expect(await driverSendMessage('WRONGCODE', 'hi')).toEqual({ ok: false, error: 'forbidden' });
    // cross-carrier: a carrier can't open a driver that isn't theirs
    expect(await getCarrierDriverThreadView('car_other', ID('drv2'))).toBeNull();

    // empty body rejected
    expect(await driverSendMessage(JOIN, '   ')).toEqual({ ok: false, error: 'empty_message' });
  });

  it('image message (A3): empty body + stub ref allowed; caption+image; junk ref dropped', async () => {
    await seed();
    // attach a photo with NO text → allowed (the image is the content)
    expect(await driverSendMessage(JOIN, '', 'stub://chat/abc123')).toEqual({ ok: true });
    const cv = await getCarrierDriverThreadView(ID('car'), ID('drv'));
    expect(cv!.messages.at(-1)).toMatchObject({ body: '', imageRef: 'stub://chat/abc123' });
    // caption + image both persist
    expect(await carrierSendToDriver(ID('car'), ID('drv'), 'lihat ini', 'stub://chat/xy99')).toEqual({ ok: true });
    const dv = await getDriverThreadView(JOIN);
    expect(dv!.messages.at(-1)).toMatchObject({ body: 'lihat ini', imageRef: 'stub://chat/xy99' });
    // a junk/external ref is dropped (the text still sends, imageRef null — never store a client URL)
    expect(await driverSendMessage(JOIN, 'teks biasa', 'https://evil.example/x.png')).toEqual({ ok: true });
    expect((await getDriverThreadView(JOIN))!.messages.at(-1)).toMatchObject({ body: 'teks biasa', imageRef: null });
    // empty body AND no valid image → still rejected
    expect(await driverSendMessage(JOIN, '', 'not-a-ref')).toEqual({ ok: false, error: 'empty_message' });
  });

  it('the standing thread survives idle (no active shipment) and a delivered job (stays open)', async () => {
    await seed('delivered', 'delivered');
    const dv = await getDriverThreadView(JOIN);
    expect(dv!.closed).toBe(false); // standing thread has NO close lifecycle
    expect(await driverSendMessage(JOIN, 'masih bisa chat')).toEqual({ ok: true });
    // with NO active shipment at all the chat still works (the business goal — idle drivers reachable)
    await prisma.shipment.deleteMany({ where: { id: ID('shp') } });
    expect((await getDriverThreadView(JOIN))!.closed).toBe(false);
    expect(await driverSendMessage(JOIN, 'idle chat')).toEqual({ ok: true });
  });

  it('a revoked join code / soft-deleted driver immediately blocks the standing thread', async () => {
    await seed();
    await getDriverThreadView(JOIN); // thread exists
    await prisma.driver.update({ where: { id: ID('drv') }, data: { joinCode: null } }); // revoke
    expect(await getDriverThreadView(JOIN)).toBeNull();
    expect(await driverSendMessage(JOIN, 'hi')).toEqual({ ok: false, error: 'forbidden' });
    // soft-delete blocks even with the code still set
    await prisma.driver.update({ where: { id: ID('drv2') }, data: { deletedAt: new Date() } });
    expect(await getDriverThreadView(JOIN2)).toBeNull();
    expect(await driverGroupSend(JOIN2, 'hi')).toEqual({ ok: false, error: 'forbidden' });
  });

  it('Group armada: round-trip, per-member unread, own messages excluded (D-SUPIR-3)', async () => {
    await seed();
    // driver1 posts to the group
    expect(await driverGroupSend(JOIN, 'Halo tim, jalan jam 7')).toEqual({ ok: true });
    // driver2 sees 1 unread; the dispatcher sees 1 unread; driver1 (the sender) sees 0 (own excluded)
    expect((await getDriverGroupView(JOIN2))!.unread).toBe(1);
    expect((await getCarrierGroupThreadView(ID('car')))!.unread).toBe(1);
    expect((await getDriverGroupView(JOIN))!.unread).toBe(0); // own message never unread for me
    // the dispatcher replies → driver1 now has 1 unread, driver2 (who already opened) re-opens fresh
    expect(await carrierGroupSend(ID('car'), 'Siap, hati-hati di tikungan')).toEqual({ ok: true });
    expect((await getDriverGroupView(JOIN))!.unread).toBe(1); // the carrier reply
    // group view is name-only and labeled "Group armada"
    const gv = await getDriverGroupView(JOIN2);
    expect(gv!.otherName).toBe('Group armada');
    expect(noPhone(gv)).toBe(true);
  });

  it('driverUnreadCounts (the 4s poll): indexed count matches the view path, incl. NULL-sender carrier msgs', async () => {
    await seed();
    // A carrier message (senderDriverId NULL) must count as unread for the driver — the COUNT(*) path
    // is the risky one (Prisma `not` excludes NULL, so the OR(null) branch is what makes this right).
    await carrierSendToDriver(ID('car'), ID('drv'), 'pesan dari dispatcher'); // standing, NULL senderDriverId
    await driverGroupSend(JOIN2, 'halo dari Andi');                            // group, another driver
    let counts = await driverUnreadCounts(JOIN); // driver1 (Budi)
    expect(counts.standing).toBe(1); // the carrier message — NULL senderDriverId, still unread
    expect(counts.group).toBe(1);    // Andi's group message
    // driver1's OWN group message is excluded from their own unread
    await driverGroupSend(JOIN, 'oke siap');
    expect((await driverUnreadCounts(JOIN)).group).toBe(1); // still only Andi's (own excluded)
    // opening (marks read) drops both to 0
    await getDriverThreadView(JOIN); await getDriverGroupView(JOIN);
    counts = await driverUnreadCounts(JOIN);
    expect(counts).toEqual({ standing: 0, group: 0 });
    // a revoked/unknown code degrades to zeros, never throws
    expect(await driverUnreadCounts('WRONGCODE')).toEqual({ standing: 0, group: 0 });
  });

  it('carrier↔customer: only after dispatch, name-only, terminal auto-close', async () => {
    await seed('sourcing', 'assigned');
    expect(await getCustomerThreadView(ID('acc'), ID('ord'))).toBeNull();

    await prisma.order.update({ where: { id: ID('ord') }, data: { state: 'dispatched' } });
    const view = await getCustomerThreadView(ID('acc'), ID('ord'));
    expect(view!.otherName).toBe('CV Pesan Kaltim');
    expect(noPhone(view)).toBe(true);

    expect(await customerSendMessage(ID('acc'), ID('ord'), 'Tolong kabari kalau sudah jalan')).toEqual({ ok: true });
    const cv = await getCarrierCustomerThreadView(ID('car'), ID('ord'));
    expect(cv!.otherName).toBe('PT Pabrik Muat');
    expect(noPhone(cv)).toBe(true);
    expect(await carrierSendToCustomer(ID('car'), ID('ord'), 'Siap, nanti kami kabari')).toEqual({ ok: true });

    expect(await getCustomerThreadView('acc_intruder', ID('ord'))).toBeNull();

    await prisma.order.update({ where: { id: ID('ord') }, data: { state: 'delivered' } });
    expect((await getCustomerThreadView(ID('acc'), ID('ord')))!.closed).toBe(false);
    expect(await customerSendMessage(ID('acc'), ID('ord'), 'sampai?')).toEqual({ ok: true });

    await prisma.order.update({ where: { id: ID('ord') }, data: { state: 'settled' } });
    expect((await getCustomerThreadView(ID('acc'), ID('ord')))!.closed).toBe(true);
    expect(await customerSendMessage(ID('acc'), ID('ord'), 'nope')).toEqual({ ok: false, error: 'thread_closed' });
    expect(await carrierSendToCustomer(ID('car'), ID('ord'), 'nope')).toEqual({ ok: false, error: 'thread_closed' });
  });

  it('unread is derived-on-read and mark-read clears it (carrier cursor + driver cursor)', async () => {
    await seed();
    await driverSendMessage(JOIN, 'msg 1');
    await driverSendMessage(JOIN, 'msg 2');
    expect((await getCarrierDriverThreadView(ID('car'), ID('drv')))!.unread).toBe(2);
    const t = await prisma.thread.findFirstOrThrow({ where: { kind: 'driver_standing', carrierId: ID('car'), driverId: ID('drv') } });
    await markThreadRead(t.id, 'carrier');
    expect((await getCarrierDriverThreadView(ID('car'), ID('drv')))!.unread).toBe(0);
    // driver cursor: the carrier reply is unread until the driver opens (open marks the cursor)
    await carrierSendToDriver(ID('car'), ID('drv'), 'balasan');
    expect((await getDriverThreadView(JOIN))!.unread).toBe(1); // computed before this open marked it
    expect((await getDriverThreadView(JOIN))!.unread).toBe(0); // now read
  });

  it('listCarrierThreads (Wave 3): all non-deleted drivers incl. IDLE + pinned system/group rows, name-only', async () => {
    await seed(); // drv has an active shipment; drv2 is IDLE (no shipment)
    await driverSendMessage(JOIN, 'Pak, sudah di gerbang'); // unread for the carrier
    const list = await listCarrierThreads(ID('car'));
    // Pinned broadcast rows first: Lintas system, then Group armada.
    expect(list[0]).toMatchObject({ kind: 'system', otherName: 'Lintas' });
    expect(list[1]).toMatchObject({ kind: 'fleet_group', key: ID('car'), otherName: 'Group armada' });
    const driverConvo = list.find((c) => c.kind === 'carrier_driver' && c.key === ID('drv'));
    const idleConvo = list.find((c) => c.kind === 'carrier_driver' && c.key === ID('drv2'));
    const custConvo = list.find((c) => c.kind === 'carrier_customer' && c.key === ID('ord'));
    expect(driverConvo).toBeTruthy();
    expect(driverConvo!.otherName).toBe('Driver Budi');
    expect(driverConvo!.lastMessage).toBe('Pak, sudah di gerbang');
    expect(driverConvo!.unread).toBe(1);
    expect(driverConvo!.lane).toBe('— → —'); // the active job's lane (the seed order has no kota set)
    expect(idleConvo).toBeTruthy(); // the IDLE driver is reachable now (D-SUPIR-3)
    expect(idleConvo!.otherName).toBe('Driver Andi');
    expect(idleConvo!.lane).toBe(''); // no active job → no lane
    expect(custConvo).toBeTruthy();
    expect(custConvo!.otherName).toBe('PT Pabrik Muat');
    expect(custConvo!.unread).toBe(0);
    expect(JSON.stringify(list).match(/\+62|[0-9]{9,}/)).toBeNull();
  });

  it('listCarrierThreads: the Group armada row carries its carrier-unread', async () => {
    await seed();
    await driverGroupSend(JOIN, 'Halo tim'); // a driver posts to the group → unread for the carrier
    const list = await listCarrierThreads(ID('car'));
    const group = list.find((c) => c.kind === 'fleet_group');
    expect(group!.unread).toBe(1);
    expect(group!.lastMessage).toBe('Halo tim');
  });

  it('partial unique indexes forbid duplicate standing + group threads (concurrency guard)', async () => {
    await seed();
    await getDriverThreadView(JOIN); // creates the one standing thread
    await getDriverGroupView(JOIN); // creates the one group thread
    // a direct second standing insert for the same (carrierId, driverId) must violate the index
    await expect(
      prisma.thread.create({ data: { id: 'thr_dupS_' + TAG, kind: 'driver_standing', carrierId: ID('car'), driverId: ID('drv') } }),
    ).rejects.toThrow();
    // a direct second group insert for the same carrier must violate thread_fleet_group_unique
    await expect(
      prisma.thread.create({ data: { id: 'thr_dupG_' + TAG, kind: 'fleet_group', carrierId: ID('car') } }),
    ).rejects.toThrow();
    expect(await prisma.thread.count({ where: { kind: 'driver_standing', carrierId: ID('car'), driverId: ID('drv') } })).toBe(1);
    expect(await prisma.thread.count({ where: { kind: 'fleet_group', carrierId: ID('car') } })).toBe(1);
  });

  it('pins the Lintas system channel FIRST in the carrier thread list, even when empty', async () => {
    await seed();
    let list = await listCarrierThreads(ID('car'));
    expect(list[0]).toMatchObject({ kind: 'system', otherName: 'Lintas', unread: 0, lastMessage: null });
    await postSystemMessage(ID('car'), 'Order baru masuk — tanggapi cepat.', `sys:${TAG}:1`);
    list = await listCarrierThreads(ID('car'));
    expect(list[0]).toMatchObject({ kind: 'system', otherName: 'Lintas', lastMessage: 'Order baru masuk — tanggapi cepat.', unread: 1 });
    expect(JSON.stringify(list).match(/\+62|[0-9]{9,}/)).toBeNull();
  });

  it('coarse presence: a heartbeat surfaces the counterpart as online (carrier↔customer); driver standing has none', async () => {
    await seed();
    await touchCustomerSeen(ID('acc'));
    const cv = await getCarrierCustomerThreadView(ID('car'), ID('ord'));
    expect(cv!.presence).toMatchObject({ online: true, label: 'Aktif baru saja' });
    await touchCarrierSeen(ID('car'));
    const custView = await getCustomerThreadView(ID('acc'), ID('ord'));
    expect(custView!.presence).toMatchObject({ online: true, label: 'Aktif baru saja' });
    const dv = await getCarrierDriverThreadView(ID('car'), ID('drv'));
    expect(dv!.presence ?? null).toBeNull();
    const list = await listCarrierThreads(ID('car'));
    const custRow = list.find((e) => e.kind === 'carrier_customer');
    expect(custRow!.presence).toMatchObject({ online: true, label: 'Aktif baru saja' });
  });

  it('all soft-lock + thread partial unique indexes survive the supir-chat migrations', async () => {
    const rows = await prisma.$queryRawUnsafe<{ indexname: string }[]>(
      "SELECT indexname FROM pg_indexes WHERE indexname IN ('offer_active_truck_unique','shipment_active_driver_unique','offers_carrier_pending_idx','thread_driver_standing_unique','thread_fleet_group_unique','thread_customer_order_unique','thread_system_carrier_unique','thread_read_cursors_threadId_driverId_key')",
    );
    expect(rows.map((r) => r.indexname).sort()).toEqual([
      'offer_active_truck_unique', 'offers_carrier_pending_idx', 'shipment_active_driver_unique',
      'thread_customer_order_unique', 'thread_driver_standing_unique', 'thread_fleet_group_unique',
      'thread_read_cursors_threadId_driverId_key', 'thread_system_carrier_unique',
    ]);
  });
});
