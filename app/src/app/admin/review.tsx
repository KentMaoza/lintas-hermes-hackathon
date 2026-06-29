'use client';

import { useState, useTransition } from 'react';
import { LogoutButton } from '@/app/logout/LogoutButton';
import { AppHeader } from '@/components/AppHeader';
import { setBodongCheck, confirmCarrier, rejectCarrier, setDriverVerification, getPhotoUrl } from './actions';

/** Stable action error codes → English (mirrors masuk/gabung). The fallback also stops a raw
 *  Prisma/DB `e.message` from leaking into the ops UI as "Failed: <stack-ish string>". */
const ERRORS: Record<string, string> = {
  unauthenticated: 'Session expired. Sign in again.',
  forbidden: 'You do not have access to this action.',
  not_admin: 'Only admins can do this.',
  carrier_not_confirmable: 'Cannot confirm yet. Complete and match the data first.',
  carrier_not_rejectable: 'This carrier status cannot be changed.',
  driver_not_found: 'Driver data not found.',
  truck_not_found: 'Truck data not found.',
};
const errMsg = (code: string): string => ERRORS[code] ?? 'Something went wrong. Try again.';

interface Truck {
  id: string; type: string; plate: string | null;
  stnkValidUntil: string | null; stnkPhotoRef: string | null;
  nomorRangka: string | null; enginePhotoRef: string | null; kirNo: string | null;
  bodongRangkaMatchesStnk: boolean | null; verificationStatus: string;
}
interface Driver { id: string; name: string; phone: string | null; ktpNo: string | null; ktpPhotoRef: string | null; simType: string | null; simPhotoRef: string | null; penanggungJawabName: string | null; verificationStatus: string; }
interface Carrier {
  id: string; companyName: string; npwp: string | null; nib: string | null;
  payoutBankName: string | null; payoutBankAcctNo: string | null;
}
interface Entry { carrier: Carrier; trucks: Truck[]; drivers: Driver[]; }

/** Admin verification gate. Two queues: first-time submitted carriers (carrier-level confirm),
 *  and "Fleet changes" — verified carriers whose self-added/edited items (Phase F) need
 *  per-ITEM re-approval (NO carrier-level action — #6: never re-gate the whole live fleet). */
export function AdminReview({ queue, changeQueue = [] }: { queue: Entry[]; changeQueue?: Entry[] }) {
  return (
    <>
      <AppHeader sub="Fleet verification" action={<LogoutButton />} />
      <div className="wrap" style={{ maxWidth: 780 }}>
        <div style={{ padding: '24px 0 8px' }}>
          <div className="eyebrow">Admin · verification gate</div>
          <h2 className="title">Awaiting verification</h2>
          <p className="lede">{queue.length} carriers waiting. Match each truck chassis number against the STNK before confirming.</p>
        </div>
        {queue.length === 0 && <div className="card"><p className="note">Nothing is waiting for verification.</p></div>}
        {queue.map((e) => <CarrierCard key={e.carrier.id} entry={e} mode="submit" />)}

        <div style={{ padding: '28px 0 8px' }}>
          <div className="eyebrow">Admin · fleet changes</div>
          <h2 className="title">Fleet changes</h2>
          <p className="lede">{changeQueue.length} verified carriers added or changed trucks or drivers. Approve each item; carrier status does not change.</p>
        </div>
        {changeQueue.length === 0 && <div className="card"><p className="note">No fleet changes are waiting.</p></div>}
        {changeQueue.map((e) => <CarrierCard key={`chg-${e.carrier.id}`} entry={e} mode="change" />)}
      </div>
    </>
  );
}

const itemBadge = (s: string) =>
  s === 'verified' ? <span className="pill">Visible</span>
    : s === 'rejected' ? <span className="tag" style={{ color: 'var(--stop)' }}>Declined</span>
      : <span className="tag">Awaiting verification</span>;

/**
 * Opens a stored photo via a short-lived presigned GET URL (admin-only action).
 * Returns null for stub:// refs (dev) / when STORAGE_LIVE is off — then there's
 * nothing to show. The URL is one-shot (15 min); we never persist it.
 */
function PhotoLink({ fileRef, label }: { fileRef: string; label: string }) {
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  async function open() {
    setBusy(true); setUnavailable(false);
    const url = await getPhotoUrl(fileRef);
    setBusy(false);
    if (url) window.open(url, '_blank', 'noopener');
    else setUnavailable(true); // inline, not a native alert()
  }
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <button type="button" className="btn ghost sm" disabled={busy} onClick={open}>📷 {busy ? '…' : label}</button>
      {unavailable && <span className="note" style={{ color: 'var(--muted)' }}>Photo not available yet (dev mode)</span>}
    </span>
  );
}

function CarrierCard({ entry, mode }: { entry: Entry; mode: 'submit' | 'change' }) {
  const { carrier, trucks, drivers } = entry;
  const [pending, start] = useTransition();
  const [result, setResult] = useState<string>('');
  const [reasons, setReasons] = useState<string[]>([]);
  const [done, setDone] = useState<'verified' | 'rejected' | null>(null);
  const [trkState, setTrkState] = useState<Record<string, boolean | null>>(
    Object.fromEntries(trucks.map((t) => [t.id, t.bodongRangkaMatchesStnk])),
  );
  const [drvState, setDrvState] = useState<Record<string, string>>(
    Object.fromEntries(drivers.map((d) => [d.id, d.verificationStatus])),
  );

  function bodong(truckId: string, matches: boolean) {
    start(async () => {
      const r = await setBodongCheck(truckId, matches);
      if (r.ok) setTrkState((s) => ({ ...s, [truckId]: matches }));
      else setResult(errMsg(r.error));
    });
  }
  function driverVerify(driverId: string, verified: boolean) {
    start(async () => {
      const r = await setDriverVerification(driverId, verified);
      if (!r.ok) { setResult(errMsg(r.error)); return; }
      if (verified && r.data.reasons.length) { setResult(`Driver is incomplete: ${r.data.reasons.join(', ')}`); return; }
      setDrvState((s) => ({ ...s, [driverId]: verified ? 'verified' : 'rejected' }));
      setResult('');
    });
  }
  function confirm() {
    start(async () => {
      const r = await confirmCarrier(carrier.id);
      if (!r.ok) { setResult(errMsg(r.error)); return; }
      if (r.data.verified) { setDone('verified'); setResult(''); setReasons([]); }
      else { setReasons(r.data.reasons); setResult('Not approved yet. Fix these first:'); }
    });
  }
  function reject() {
    start(async () => {
      const r = await rejectCarrier(carrier.id, 'Data is incomplete / chassis number does not match.');
      if (r.ok) setDone('rejected'); else setResult(errMsg(r.error));
    });
  }

  if (done) {
    return (
      <div className="card">
        <b>{carrier.companyName}</b> · {done === 'verified'
          ? <span className="pill">✓ Verified</span>
          : <span className="tag" style={{ color: 'var(--stop)' }}>Returned to draft</span>}
      </div>
    );
  }

  return (
    <div className="card">
      <h3 className="card-title" style={{ marginBottom: 4 }}>{carrier.companyName}</h3>
      <p className="note" style={{ marginBottom: 12 }}>
        NPWP {carrier.npwp || '—'} · NIB {carrier.nib || '—'} · Bank {carrier.payoutBankName || '—'} {carrier.payoutBankAcctNo || ''}
      </p>

      <div className="eyebrow" style={{ marginTop: 8 }}>Trucks · check chassis number vs STNK</div>
      {trucks.map((t) => (
        <div key={t.id} style={{ borderTop: '1px solid var(--line-soft)', padding: '10px 0' }}>
          <dl className="deflist" style={{ margin: '0 0 8px' }}>
            <dt className="note">Type</dt><dd><b>{t.type}</b></dd>
            <dt className="note">Plate</dt><dd>{t.plate || '(plate?)'}</dd>
            <dt className="note">STNK valid until</dt><dd>{t.stnkValidUntil ? t.stnkValidUntil.slice(0, 10) : '—'}</dd>
            <dt className="note">Chassis</dt><dd><b>{t.nomorRangka || '—'}</b></dd>
          </dl>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
            {t.enginePhotoRef ? <PhotoLink fileRef={t.enginePhotoRef} label="engine" /> : <span className="note">(no engine photo)</span>}
            {t.stnkPhotoRef && <PhotoLink fileRef={t.stnkPhotoRef} label="STNK" />}
            {mode === 'change' && itemBadge(t.verificationStatus)}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <button className="btn ghost" style={{ padding: '5px 12px', fontSize: 12, borderColor: trkState[t.id] === true ? 'var(--go)' : undefined, color: trkState[t.id] === true ? 'var(--go)' : undefined }}
              disabled={pending} onClick={() => bodong(t.id, true)}>✓ Match</button>
            <button className="btn ghost" style={{ padding: '5px 12px', fontSize: 12, borderColor: trkState[t.id] === false ? 'var(--stop)' : undefined, color: trkState[t.id] === false ? 'var(--stop)' : undefined }}
              disabled={pending} onClick={() => bodong(t.id, false)}>✕ No match</button>
            <span className="note" style={{ alignSelf: 'center' }}>
              {trkState[t.id] === true ? 'passed' : trkState[t.id] === false ? 'rejected' : 'not checked yet'}
            </span>
          </div>
        </div>
      ))}

      <div className="eyebrow" style={{ marginTop: 14 }}>Drivers · verify KTP / SIM</div>
      {drivers.map((d) => (
        <div key={d.id} style={{ borderTop: '1px solid var(--line-soft)', padding: '10px 0' }}>
          <dl className="deflist" style={{ margin: '0 0 8px' }}>
            <dt className="note">Name</dt><dd><b>{d.name}</b></dd>
            {d.phone && <><dt className="note">Phone</dt><dd>{d.phone}</dd></>}
            <dt className="note">KTP</dt><dd>{d.ktpNo || '—'}</dd>
            <dt className="note">SIM</dt><dd>{d.simType || '—'}</dd>
            <dt className="note">Responsible person</dt><dd>{d.penanggungJawabName || '—'}</dd>
          </dl>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 4 }}>
            {d.ktpPhotoRef && <PhotoLink fileRef={d.ktpPhotoRef} label="KTP" />}
            {d.simPhotoRef && <PhotoLink fileRef={d.simPhotoRef} label="SIM" />}
            {itemBadge(drvState[d.id] ?? d.verificationStatus)}
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <button className="btn ghost" style={{ padding: '5px 12px', fontSize: 12, borderColor: drvState[d.id] === 'verified' ? 'var(--go)' : undefined, color: drvState[d.id] === 'verified' ? 'var(--go)' : undefined }}
              disabled={pending} onClick={() => driverVerify(d.id, true)}>✓ Verify</button>
            <button className="btn ghost" style={{ padding: '5px 12px', fontSize: 12, borderColor: drvState[d.id] === 'rejected' ? 'var(--stop)' : undefined, color: drvState[d.id] === 'rejected' ? 'var(--stop)' : undefined }}
              disabled={pending} onClick={() => driverVerify(d.id, false)}>✕ Decline</button>
          </div>
        </div>
      ))}

      {result && <div className="err" style={{ marginTop: 12 }}>{result}{reasons.length > 0 && <ul style={{ margin: '6px 0 0 18px' }}>{reasons.map((x, i) => <li key={i}>{x}</li>)}</ul>}</div>}

      {mode === 'submit' && (
        <div style={{ display: 'flex', gap: 10, marginTop: 16 }}>
          <button className="btn" disabled={pending} onClick={confirm}>Confirm → verified</button>
          <button className="btn ghost" disabled={pending} onClick={reject}>Decline → draft</button>
        </div>
      )}
    </div>
  );
}
