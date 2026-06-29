'use client';

import { useEffect, useState, useCallback, useRef, useTransition } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';

// Leaflet touches `window` → client-only. Loaded lazily so the status page's First Load stays light.
const TrackMap = dynamic(() => import('@/components/TrackMap'), { ssr: false });
import { formatIDRString } from '@lintas/types';
import { shipmentStateLabel } from '@/lib/execution';
import { formatEtaHours, collapseConsecutive } from '@/lib/display';
import { kabupatenByName } from '@/lib/wilayah';
import { WhoBlock } from '@/components/WhoBlock';
import { AppHeader } from '@/components/AppHeader';
import { LazyChat } from '@/components/LazyChat';
import { IncomingCallBanner } from '@/components/IncomingCallBanner';
import { customerChatReload, customerChatSend, uploadChatImage } from '@/app/messaging/actions';
import { customerCallStart, customerCallEnd, customerCallAnswer, customerPollIncoming, customerCallHistoryAction } from '@/app/calling/actions';
import { refreshOrderStatus, startPayment, cancelOrder } from './actions';

/** Order states where a carrier exists, so the customer↔carrier thread is available. */
const CHAT_STATES = ['dispatched', 'in_transit', 'delivered', 'settled', 'disputed', 'cancelled'];

interface View {
  orderId: string;
  state: string;
  originKota: string | null;
  originKab: string | null;
  originKec: string | null;
  destKota: string | null;
  destKab: string | null;
  destKec: string | null;
  cargoDesc: string | null;
  weightTon: number | null;
  distanceKm: number | null;
  allInPrice: string | null;
  origin: { lat: number; lng: number } | null;
  dest: { lat: number; lng: number } | null;
  trucksNeeded: number;
  shipDate: string | null;
  etaMinDays: number | null;
  etaMaxDays: number | null;
  current: { carrierName: string; rank: number; countdownExpiresAt: string | null } | null;
  shipment: { state: string; carrierName: string; driverName: string | null; truckPlate: string | null } | null;
  shipments: { state: string; driverName: string | null; truckPlate: string | null }[];
  tracking: {
    shipmentState: string;
    lastKnown: { lat: number; lng: number; recordedAt: string } | null;
    deadZone: boolean;
    etaHours: number | null;
    milestones: { type: string; label: string; lat: number | null; lng: number | null; isDeadZone: boolean; buffered: boolean; recordedAt: string }[];
  } | null;
  settlement: { invoiceState: string; amount: string; paymentRef: string | null } | null;
}

/** A live, server-state-driven waiting view. The countdown is computed from the
 *  server's `countdownExpiresAt` (display only); status is re-fetched from the
 *  server, never simulated client-side. */
export function OrderStatus({ initial }: { initial: View }) {
  const [view, setView] = useState<View>(initial);
  const [now, setNow] = useState(() => Date.now());
  // A poll that returns null = the status couldn't be re-read (session expired / order gone).
  // Surface it instead of silently freezing on a stale view at the most anxious moment.
  const [stale, setStale] = useState(false);
  // Terminal = nothing more changes for this view: delivered/settled/disputed are
  // end states (settlement is M6) alongside cancelled (review #5).
  const terminal = ['delivered', 'settled', 'disputed', 'cancelled'].includes(view.state);
  // Only the acceptance countdown needs a sub-minute cadence; once dispatched the
  // page just reflects tracking, so poll slower and drop the 1s tick (review #5).
  const awaiting = view.state === 'awaiting_acceptance';

  const poll = useCallback(async () => {
    const next = await refreshOrderStatus(initial.orderId);
    if (next) { setView(next); setStale(false); }
    else setStale(true);
  }, [initial.orderId]);

  // Re-fetch server state while the order is still in flight — fast while waiting on
  // acceptance, slow once it's just tracking (tracking updates are minutes apart).
  useEffect(() => {
    if (terminal) return;
    const id = setInterval(poll, awaiting ? 5000 : 30000);
    return () => clearInterval(id);
  }, [terminal, awaiting, poll]);

  // Tick the displayed countdown once per second — only while a countdown is shown.
  useEffect(() => {
    if (!awaiting) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [awaiting]);

  const remaining = view.current?.countdownExpiresAt
    ? Math.max(0, Math.floor((new Date(view.current.countdownExpiresAt).getTime() - now) / 1000))
    : null;
  const mmss = remaining != null ? `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}` : null;

  // When the countdown hits 0, the server is about to time-out/cascade — poll
  // immediately (once) instead of waiting up to 5s, so we don't show 0:00 + a
  // stale carrier. Guarded by a ref so it fires once per expiry.
  const firedAtZero = useRef(false);
  useEffect(() => {
    if (terminal) return;
    if (remaining === 0 && !firedAtZero.current) {
      firedAtZero.current = true;
      void poll();
    }
    if (remaining !== 0) firedAtZero.current = false; // reset for the next offer
  }, [remaining, terminal, poll]);

  return (
    <>
      <AppHeader sub="Shipment status" action={<WhoBlock role="customer" />} />

      <div className="wrap" style={{ maxWidth: 560 }}>
        {stale && (
          <div className="err" style={{ marginTop: 16 }}>
            We could not load the latest status. Your session may have expired. Reload the page, or <Link href="/masuk">sign in again</Link>.
          </div>
        )}
        <div className="card" style={{ marginTop: 32 }}>
          <Banner state={view.state} />
          <dl className="deflist" style={{ margin: '14px 0 0' }}>
            <dt className="note">Route</dt>
            <dd>
              {view.originKab ?? view.originKota}{view.originKec ? `, ${view.originKec}` : ''} →{' '}
              {view.destKab ?? view.destKota}{view.destKec ? `, ${view.destKec}` : ''} · ±{view.distanceKm} km
            </dd>
            <dt className="note">Cargo</dt><dd>{view.cargoDesc || '—'} · {view.weightTon ?? '—'} ton</dd>
            {view.shipDate && (<><dt className="note">Ship date</dt><dd>{fmtDate(view.shipDate)}</dd></>)}
            {view.etaMinDays != null && view.etaMaxDays != null && (<><dt className="note">Estimated arrival</dt><dd>±{view.etaMinDays}–{view.etaMaxDays} days</dd></>)}
            {formatIDRString(view.allInPrice)
              ? (<>
                  <dt className="note">Total price</dt><dd style={{ fontFamily: 'var(--mono)', fontWeight: 700 }}>{formatIDRString(view.allInPrice)} all-in</dd>
                  <dt className="note">DP 50%</dt><dd style={{ fontFamily: 'var(--mono)' }}>{formatIDRString(halfBigInt(view.allInPrice))}</dd>
                </>)
              : (<><dt className="note">Price</dt><dd className="note">Price pending from the carrier</dd></>)}
          </dl>
        </div>

        {view.state === 'awaiting_acceptance' && view.current && (
          <div className="card">
            <div className="eyebrow">Awaiting confirmation</div>
            <p className="lede" style={{ marginBottom: 6 }}>
              Sent to <b>{view.current.carrierName}</b>{view.current.rank > 0 ? ' (finding the best carrier for you...)' : ''}. The unit is temporarily held for you.
            </p>
            {mmss && <div style={{ fontFamily: 'var(--mono)', fontSize: 28, fontWeight: 700, color: 'var(--amber)' }}>{mmss}</div>}
            <p className="note" style={{ marginTop: 6 }}>If the carrier does not respond before time runs out, the order automatically moves to the next carrier.</p>
            <CancelControl orderId={view.orderId} onDone={poll} />
          </div>
        )}

        {view.state === 'dispatched' && view.shipment && (
          <div className="card">
            <div className="eyebrow">Accepted ✓</div>
            <p className="lede">
              <b>{view.shipment.carrierName}</b> accepted and locked {view.shipments.length > 1 ? `${view.shipments.length} units` : 'one unit'}.
              {view.shipments.length <= 1 && view.shipment.driverName ? ` Driver: ${view.shipment.driverName}.` : ''}
              {view.shipments.length <= 1 && view.shipment.truckPlate ? ` Plate: ${view.shipment.truckPlate}.` : ''}
            </p>
            {view.shipments.length > 1 && <TruckList shipments={view.shipments} />}
            {(view.origin || view.dest) && (
              <TrackMap origin={view.origin} dest={view.dest} lastKnown={null} trail={[]} />
            )}
            <p className="note">Waiting for cargo to be loaded. The 50% deposit invoice will be sent soon.</p>
          </div>
        )}

        {view.state === 'in_transit' && view.shipment && (
          <div className="card">
            <div className="eyebrow">Dalam perjalanan</div>
            <p className="lede">
              {view.shipments.length > 1
                ? <>Some units are already moving toward <b>{view.destKota}</b>.</>
                : <>The cargo has been loaded and the unit is heading to <b>{view.destKota}</b>.
                    {view.shipment.driverName ? ` Driver: ${view.shipment.driverName}.` : ''}
                    {view.shipment.truckPlate ? ` Plate: ${view.shipment.truckPlate}.` : ''}</>}
            </p>
            {view.shipments.length > 1 && <TruckList shipments={view.shipments} />}
            {view.tracking && <Tracking t={view.tracking} origin={view.origin} dest={view.dest} />}
            <p className="note" style={{ marginTop: 12 }}>The 50% deposit has been sent. The remaining 50% is paid when the cargo arrives.</p>
          </div>
        )}

        {(view.state === 'delivered' || view.state === 'settled') && view.settlement && (
          <SettlementCard orderId={view.orderId} orderState={view.state} s={view.settlement} destKota={view.destKota} rebookHref={buildRebookHref(view)} />
        )}

        {view.state === 'cancelled' && (
          <div className="card">
            <div className="eyebrow">Cancelled</div>
            {/* Covers both cancel reasons (no carrier took it / the customer cancelled) — the order doesn't persist which. */}
            <p className="lede">This order was cancelled and any held units have been released. There is no invoice.</p>
            <ul className="note" style={{ margin: '8px 0 16px 18px', lineHeight: 1.7 }}>
              <li>Try again later — new carriers join regularly</li>
              <li>Adjust the route or fleet class if possible</li>
              <li>Contact Lintas if you need more help</li>
            </ul>
            <Link className="btn" href="/kirim">Create a new order →</Link>
          </div>
        )}

        {/* In-app chat + voice call with the chosen carrier (M10 + voice) — name-only;
            chat closes when the order settles/cancels, and so does the "Call" button. */}
        {CHAT_STATES.includes(view.state) && (
          <div className="card">
            <div className="eyebrow">Messages</div>
            <LazyChat
              myRole="customer"
              label="Message carrier"
              load={() => customerChatReload(view.orderId)}
              send={(b, img) => customerChatSend(view.orderId, b, img)}
              uploadImage={uploadChatImage}
              call={{
                title: 'Ekspedisi',
                start: () => customerCallStart(view.orderId),
                end: (id, o) => customerCallEnd(view.orderId, id, o),
                history: () => customerCallHistoryAction(view.orderId),
              }}
            />
          </div>
        )}

        {/* Pre-acceptance: no chat thread exists yet (it opens once a carrier accepts) — tell the
            customer it's coming instead of showing nothing (A1). */}
        {(view.state === 'sourcing' || view.state === 'awaiting_acceptance') && (
          <div className="card" style={{ opacity: 0.75 }}>
            <div className="eyebrow">Messages</div>
            <p className="note" style={{ margin: 0 }}>💬 Chat with the carrier becomes active after the order is accepted.</p>
          </div>
        )}
      </div>

      {/* The customer's incoming-call ring (V4) — the carrier can call about this order. */}
      {CHAT_STATES.includes(view.state) && (
        <IncomingCallBanner
          poll={() => customerPollIncoming(view.orderId)}
          answer={(inc) => customerCallAnswer(view.orderId, inc.callId)}
          end={(inc, o) => customerCallEnd(view.orderId, inc.callId, o)}
          title={(inc) => inc.fromName}
        />
      )}
    </>
  );
}

/** Cancel-before-accept (the M9 hinge `cancelByCustomer`, until now caller-less): a two-tap
 *  confirm so a stray tap can't kill the order. If an accept wins the race the action reports
 *  `cancelled: false` and we just re-poll — the page then shows the dispatched state. */
function CancelControl({ orderId, onDone }: { orderId: string; onDone: () => Promise<void> }) {
  const [pending, start] = useTransition();
  const [arm, setArm] = useState(false);
  const [err, setErr] = useState(false);

  function onCancel() {
    start(async () => {
      const r = await cancelOrder(orderId);
      setErr(!r.ok);
      // cancelled OR lost the race to an accept — either way the server state moved on.
      if (r.ok) await onDone();
    });
  }

  return (
    <div style={{ marginTop: 14, borderTop: '1px solid var(--line-soft)', paddingTop: 12 }}>
      {err && <div className="err" style={{ marginBottom: 8 }}>Could not cancel. Try again.</div>}
      {arm ? (
        <>
          <p className="note" style={{ marginBottom: 8 }}>Cancel this order? Held units will be released and there will be no invoice.</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn ghost sm" disabled={pending} onClick={onCancel} style={{ color: 'var(--stop)', borderColor: 'var(--stop)' }}>
              {pending ? '…' : 'Yes, cancel order'}
            </button>
            <button className="btn ghost sm" disabled={pending} onClick={() => setArm(false)}>Back</button>
          </div>
        </>
      ) : (
        <button className="btn ghost sm" onClick={() => setArm(true)}>Cancel order</button>
      )}
    </div>
  );
}

function Banner({ state }: { state: string }) {
  const map: Record<string, { color: string; icon: string; label: string }> = {
    awaiting_acceptance: { color: 'var(--steel)', icon: '◷', label: 'Awaiting carrier confirmation' },
    dispatched: { color: 'var(--go)', icon: '✓', label: 'Order accepted' },
    in_transit: { color: 'var(--amber)', icon: '⇢', label: 'In transit' },
    delivered: { color: 'var(--go)', icon: '✓', label: 'Cargo delivered' },
    settled: { color: 'var(--go)', icon: '✓', label: 'Settled' },
    disputed: { color: 'var(--stop)', icon: '!', label: 'Under review' },
    cancelled: { color: 'var(--stop)', icon: '✕', label: 'Order cancelled' },
    sourcing: { color: 'var(--steel)', icon: '◷', label: 'Preparing' },
  };
  const m = map[state] ?? map.sourcing!;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
      <div className="status-badge" style={{ background: m.color }}>{m.icon}</div>
      <h2 className="title" style={{ margin: 0, fontSize: 24 }}>{m.label}</h2>
    </div>
  );
}

/** Per-truck progress for a multi-truck order (M9): one line per unit + an "X of N delivered" summary.
 *  State labels come from the shared `shipmentStateLabel` (single source — review #9). */
function TruckList({ shipments }: { shipments: View['shipments'] }) {
  const delivered = shipments.filter((s) => s.state === 'delivered').length;
  return (
    <div style={{ margin: '4px 0 12px' }}>
      <div className="note" style={{ marginBottom: 6 }}>{delivered} of {shipments.length} units delivered</div>
      <ul style={{ listStyle: 'none', display: 'grid', gap: 6, margin: 0, padding: 0 }}>
        {shipments.map((s, i) => (
          <li key={i} style={{ display: 'flex', gap: 10, alignItems: 'baseline', fontSize: 14 }}>
            <span aria-hidden style={{ color: s.state === 'delivered' ? 'var(--go)' : 'var(--amber)' }}>•</span>
            <span>Truck {i + 1}{s.truckPlate ? ` · ${s.truckPlate}` : ''}{s.driverName ? ` · ${s.driverName}` : ''}</span>
            <span className="note" style={{ marginLeft: 'auto', whiteSpace: 'nowrap' }}>{shipmentStateLabel(s.state)}{s.state === 'delivered' ? ' ✓' : ''}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The live tracking map + timeline: the truck's position on a map, ETA, a dead-zone reassurance,
 *  and the milestone list. The map (Leaflet/OSM) plots origin → dest + the GPS breadcrumb + the
 *  last-known position; it shows only once there is at least an endpoint or a located ping. */
function Tracking({ t, origin, dest }: { t: NonNullable<View['tracking']>; origin: View['origin']; dest: View['dest'] }) {
  const eta = formatEtaHours(t.etaHours);
  // Collapse consecutive identical rows (same label/flags within the same minute) so a burst
  // of same-minute pings doesn't read as three identical lines (display only — data untouched).
  const shownMilestones = collapseConsecutive(
    t.milestones,
    (m) => `${m.label}|${m.isDeadZone}|${m.buffered}|${Math.floor(new Date(m.recordedAt).getTime() / 60000)}`,
  );
  // Located milestone pings = the breadcrumb; the most recent located ping is `lastKnown`.
  const located = t.milestones.filter((m) => m.lat != null && m.lng != null).map((m) => ({ lat: m.lat as number, lng: m.lng as number }));
  const trail = t.lastKnown ? located.filter((p) => !(p.lat === t.lastKnown!.lat && p.lng === t.lastKnown!.lng)) : located;
  const showMap = Boolean(origin || dest || t.lastKnown || located.length);
  return (
    <div style={{ marginTop: 12 }}>
      {showMap && (
        <TrackMap
          origin={origin}
          dest={dest}
          lastKnown={t.lastKnown ? { lat: t.lastKnown.lat, lng: t.lastKnown.lng } : null}
          trail={trail}
        />
      )}
      {t.deadZone && (
        <div className="hint" style={{ marginBottom: 10 }}>
          The unit is in a <b>no-signal area</b>. This is normal on Kalimantan routes. Location updates will resume when signal returns.
        </div>
      )}
      {eta && <div style={{ fontFamily: 'var(--mono)', fontWeight: 700, marginBottom: 8 }}>Estimated arrival: {eta}</div>}
      {shownMilestones.length === 0 ? (
        <p className="note">No location updates yet.</p>
      ) : (
        <ul style={{ listStyle: 'none', display: 'grid', gap: 8, margin: 0, padding: 0 }}>
          {shownMilestones.slice(0, 8).map((m, i) => (
            <li key={i} style={{ display: 'flex', gap: 10, alignItems: 'baseline', fontSize: 14 }}>
              <span aria-hidden style={{ color: 'var(--amber)' }}>•</span>
              <span>{m.label}{m.isDeadZone ? ' · no-signal area' : ''}{m.buffered ? ' · saved offline' : ''}</span>
              <span className="note" style={{ marginLeft: 'auto', whiteSpace: 'nowrap' }}>{fmtTime(m.recordedAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function fmtTime(iso: string): string {
  // Pin the zone so server-render and client-hydration agree (no mismatch — review #3).
  return new Date(iso).toLocaleString('en-US', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

// Pin WITA — same pattern as fmtTime above (review #3).
function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { timeZone: 'Asia/Makassar', day: 'numeric', month: 'short', year: 'numeric' });
}

/** Delivered → invoice + Stripe payment; settled → paid. The customer sees the all-in only
 *  (the commission split is internal). customer_paid is set by the webhook, not here. */
/** Prefill the booking form for a repeat order (D3): same lane + cargo, price always re-resolves
 *  server-side. Lane ids are a best-effort reverse lookup of the stored kab/kota name. */
function buildRebookHref(view: View): string {
  const params = new URLSearchParams();
  const o = kabupatenByName(view.originKab ?? view.originKota);
  const d = kabupatenByName(view.destKab ?? view.destKota);
  if (o) params.set('o', o.id);
  if (d) params.set('d', d.id);
  if (view.cargoDesc) params.set('cargo', view.cargoDesc);
  const qs = params.toString();
  return qs ? `/kirim?${qs}` : '/kirim';
}

function halfBigInt(s: string | null): string | null {
  if (!s) return null;
  try { return String(BigInt(s) / 2n); } catch { return null; }
}

function SettlementCard({ orderId, orderState, s, destKota, rebookHref }: { orderId: string; orderState: string; s: NonNullable<View['settlement']>; destKota: string | null; rebookHref: string }) {
  const [pending, start] = useTransition();
  const [paymentRef, setPaymentRef] = useState<string | null>(s.paymentRef); // persisted payment ref shows on reload (#3)
  const [msg, setMsg] = useState('');
  const [copied, setCopied] = useState(false);
  const paid = orderState === 'settled' || s.invoiceState === 'customer_paid';
  const halfAmount = halfBigInt(s.amount);

  function copyPaymentRef() {
    if (!paymentRef || typeof navigator === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard.writeText(paymentRef)
      .then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); })
      .catch(() => { /* the number is still visible to type by hand */ });
  }

  function onPay() {
    start(async () => {
      const r = await startPayment(orderId);
      if (r.ok) { setPaymentRef(r.paymentRef); if (!r.paymentRef) setMsg('Stripe payment reference is being prepared. Try again shortly.'); }
      else setMsg('Could not start payment. Try again.');
    });
  }

  if (paid) {
    return (
      <div className="card">
        <div className="eyebrow">Delivered &amp; fully paid ✓</div>
        <p className="lede"><b>Cargo has arrived in {destKota} and all payments are complete.</b> Thank you.</p>
        <p className="note" style={{ marginBottom: 14 }}>Total paid: {formatIDRString(s.amount)} all-in (50% deposit + 50% balance).</p>
        <Link className="btn line block" href={rebookHref}>Ship this route again →</Link>
      </div>
    );
  }
  return (
    <div className="card">
      <div className="eyebrow">50% balance</div>
      <p className="lede"><b>Cargo has arrived in {destKota}.</b> Pay the remaining 50% to close the order.</p>
      <div style={{ fontFamily: 'var(--mono)', fontSize: 26, fontWeight: 700, margin: '6px 0' }}>{formatIDRString(halfAmount ?? s.amount)}</div>
      <p className="note" style={{ marginBottom: 12 }}>Remaining 50% of the {formatIDRString(s.amount)} all-in total. The 50% deposit was paid upfront.</p>
      {paymentRef ? (
        <div className="hint">
          <div style={{ marginBottom: 8 }}>Stripe payment reference:</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <b style={{ fontFamily: 'var(--mono)', fontSize: 19, letterSpacing: '.5px' }}>{paymentRef}</b>
            <button type="button" className="btn ghost sm" onClick={copyPaymentRef}>{copied ? 'Copied ✓' : '⧉ Copy reference'}</button>
          </div>
          <div className="note" style={{ marginTop: 8 }}>Payment is confirmed automatically after Stripe sends the signed webhook.</div>
        </div>
      ) : (
        <>
          {msg && <div className="err" style={{ marginBottom: 10 }}>{msg}</div>}
          <button className="btn block" disabled={pending} onClick={onPay}>{pending ? '…' : 'Pay balance →'}</button>
        </>
      )}
    </div>
  );
}
