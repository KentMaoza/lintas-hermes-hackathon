'use client';

import { useState, useEffect, useTransition } from 'react';
import { formatIDRString } from '@lintas/types';
import { accept, decline } from './actions';

interface InboxTruck { id: string; type: string; plate: string | null }
interface InboxOffer {
  offerId: string;
  rank: number;
  trucksNeeded: number;
  countdownExpiresAt: string | null;
  order: { id: string; originKota: string | null; originKab: string | null; destKota: string | null; destKab: string | null; cargoDesc: string | null; weightTon: number | null; truckClass: string | null; distanceKm: number | null; allInPrice: string | null; shipDate: string | null };
  trucks: InboxTruck[];
}
// Pin WITA — same pattern as fmtTime in status.tsx (review #3).
function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('id-ID', { timeZone: 'Asia/Makassar', day: 'numeric', month: 'short', year: 'numeric' });
}
interface Driver { id: string; name: string }

const ERR: Record<string, string> = {
  offer_no_longer_pending: 'This order is no longer active (taken or expired).',
  driver_wrong_carrier: 'That driver is not from your fleet.',
  driver_not_verified: 'That driver is not verified yet.',
  driver_not_found: 'Driver not found.',
  driver_busy: 'A driver is already on another order. Choose another driver.',
  duplicate_driver: 'One driver cannot take two trucks at once. Choose a different driver for each truck.',
  assignment_mismatch: 'Driver assignment is incomplete. Choose one driver for each truck.',
  truck_not_pending: 'This unit is no longer available.',
  order_not_awaiting: 'This order status has changed.',
  forbidden: 'You do not have access to this order.',
  unauthenticated: 'Session expired. Sign in again.',
  unknown_error: 'Something went wrong. Try again.',
};
const emsg = (c: string) => ERR[c] ?? 'Something went wrong. Try again.';

const isExpired = (o: InboxOffer, now: number) => !!o.countdownExpiresAt && new Date(o.countdownExpiresAt).getTime() <= now;

export function DispatcherInbox({ offers, drivers, companyName, verified }: { offers: InboxOffer[]; drivers: Driver[]; companyName: string; verified: boolean }) {
  // One shared clock for the whole inbox: the headline counts only LIVE offers, and each card
  // disables its actions once expired — so a timed-out order can't still read "1 order menunggu"
  // with a live Terima button while the worker is reassigning it (2.2).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!offers.some((o) => o.countdownExpiresAt)) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [offers]);
  const liveCount = offers.filter((o) => !isExpired(o, now)).length;

  // The app header now lives in the DashboardShell (Slice 4); this section renders content only.
  return (
      <div className="wrap" style={{ maxWidth: 720 }}>
        <div style={{ padding: '24px 0 8px' }}>
          <div className="eyebrow">{companyName}{verified ? '' : ' · not verified'}</div>
          <h2 className="title">Incoming requests</h2>
          <p className="lede">{liveCount > 0
            ? `${liveCount} orders are waiting for your confirmation. Accept and assign drivers, or decline.`
            : 'There are no active requests right now.'}</p>
        </div>
        {!verified && (
          <div className="hint" style={{ marginBottom: 14 }}>Your fleet is not verified by Lintas yet, so it does not appear to customers. New orders appear here after verification.</div>
        )}
        {offers.length === 0 ? (
          <div className="card"><p className="note">No requests yet. When a customer chooses your fleet, the order appears here.</p></div>
        ) : (
          offers.map((o) => <OfferCard key={o.offerId} offer={o} drivers={drivers} now={now} />)
        )}
      </div>
  );
}

function OfferCard({ offer, drivers, now }: { offer: InboxOffer; drivers: Driver[]; now: number }) {
  const [pending, start] = useTransition();
  // One shared clock with the parent (no second ticker, no boundary desync between the countdown
  // line and the disabled buttons).
  const expired = isExpired(offer, now);
  // One driver selection per held truck (M9: N trucks, one driver each).
  const [picks, setPicks] = useState<Record<string, string>>(() =>
    Object.fromEntries(offer.trucks.map((t) => [t.id, drivers[0]?.id ?? ''])));
  const [msg, setMsg] = useState('');
  const [done, setDone] = useState<'accepted' | 'declined' | null>(null);
  const o = offer.order;
  const multi = offer.trucks.length > 1;

  function setPick(truckId: string, driverId: string) {
    setPicks((p) => ({ ...p, [truckId]: driverId }));
  }

  function onAccept() {
    const assignments = offer.trucks.map((t) => ({ truckId: t.id, driverId: picks[t.id] ?? '' }));
    if (assignments.some((a) => !a.driverId)) { setMsg('Choose a driver for each truck first.'); return; }
    const uniqueDrivers = new Set(assignments.map((a) => a.driverId));
    if (uniqueDrivers.size !== assignments.length) { setMsg(emsg('duplicate_driver')); return; }
    start(async () => {
      const r = await accept(offer.offerId, assignments);
      if (r.ok) setDone('accepted');
      else setMsg(emsg(r.error));
    });
  }
  function onDecline() {
    start(async () => {
      const r = await decline(offer.offerId);
      if (r.ok) setDone('declined');
      else setMsg(emsg(r.error));
    });
  }

  if (done) {
    return (
      <div className="card">
        <b>{o.originKab ?? o.originKota} → {o.destKab ?? o.destKota}</b> —{' '}
        {done === 'accepted'
          ? <span className="pill">✓ Accepted · {multi ? `${offer.trucks.length} unit dispatched` : 'unit dispatched'}</span>
          : <span className="tag" style={{ color: 'var(--stop)' }}>Declined · cascaded to another carrier</span>}
      </div>
    );
  }

  const truckLabel = (t: InboxTruck) => `${t.type}${t.plate ? ` ${t.plate}` : ''}`;

  return (
    <div className="card">
      <div className="card-header">
        <h3 className="card-title">{o.originKab ?? o.originKota} → {o.destKab ?? o.destKota}</h3>
        {formatIDRString(o.allInPrice)
          ? <span style={{ fontFamily: 'var(--mono)', fontWeight: 700 }}>{formatIDRString(o.allInPrice)}</span>
          : <span className="note" title="Set rates in the Pricing panel so customers see your price">Price pending · set rates</span>}
      </div>
      <RespondCountdown expiresAt={offer.countdownExpiresAt} now={now} />
      <p className="note" style={{ margin: '4px 0 12px' }}>
        {o.cargoDesc || '—'} · {o.weightTon ?? '—'} ton · {o.truckClass} · ±{o.distanceKm} km
        {o.shipDate ? ` · Ship ${fmtDate(o.shipDate)}` : ''}
        {multi ? ` · ${offer.trucks.length} trucks` : ''}
        {offer.rank > 0 ? ` · (cascade #${offer.rank})` : ''}
      </p>

      {/* Once expired, hide the dropdowns + actions entirely — the RespondCountdown line above
          already says "Time is up. Order cascaded to another carrier." (2.2). */}
      {!expired && (drivers.length === 0 ? (
        <p className="err">No verified drivers yet. Add and verify drivers first.</p>
      ) : (
        // One dropdown per held truck — N=1 renders a single "Assign driver" field,
        // N>1 renders one per truck ("Driver for truck i"). Same code path for both.
        offer.trucks.map((t, i) => (
          <div className="field" key={t.id}>
            <label>{multi ? `Driver for truck ${i + 1} · ${truckLabel(t)}` : `Assign driver · ${truckLabel(t)}`}</label>
            <select value={picks[t.id] ?? ''} onChange={(e) => setPick(t.id, e.target.value)}>
              {drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
        ))
      ))}

      {msg && !expired && <div className="err" style={{ marginBottom: 12 }}>{msg}</div>}
      {!expired && (
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="btn" disabled={pending || drivers.length === 0} onClick={onAccept}>{pending ? '…' : 'Accept & assign →'}</button>
          <button className="btn ghost" disabled={pending} onClick={onDecline}>Decline</button>
        </div>
      )}
    </div>
  );
}

/**
 * The dispatcher's response deadline — a live ticking countdown from the server-set
 * `countdownExpiresAt` (display only; the server-side worker is the real timer, invariant #2).
 * Accept fast is THE core pilot behavior (DECISIONS 1.1), so the dispatcher must see how long
 * they have before the order cascades to the next carrier. Goes amber under 5 min.
 * `now` is the inbox's shared clock (a single ticker for the whole board — no per-card interval).
 */
function RespondCountdown({ expiresAt, now }: { expiresAt: string | null; now: number }) {
  if (!expiresAt) return null;
  const remaining = Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000));
  const mmss = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
  const urgent = remaining <= 300; // under 5 minutes
  if (remaining === 0) {
    return <div className="note" style={{ margin: '0 0 8px', color: 'var(--stop)' }}>⏱ Time is up. Order cascaded to another carrier.</div>;
  }
  return (
    <div style={{
      display: 'inline-flex', alignItems: 'center', gap: 6, margin: '0 0 10px',
      fontFamily: 'var(--mono)', fontSize: 13, fontWeight: 700,
      color: urgent ? 'var(--stop)' : 'var(--steel)',
      background: urgent ? 'var(--stop-soft)' : 'var(--steel-soft)',
      border: `1px solid ${urgent ? 'rgba(168,51,31,.3)' : 'rgba(44,85,102,.2)'}`,
      borderRadius: 8, padding: '4px 10px',
    }}>
      ⏱ Response time left: {mmss}
    </div>
  );
}
