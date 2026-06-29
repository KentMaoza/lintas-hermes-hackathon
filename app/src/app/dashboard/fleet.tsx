'use client';

import { useState, useTransition } from 'react';
import { truckStateLabel, readinessReasonLabel, unavailableUntilLabel, readinessErrorMessage } from '@/lib/execution';
import { markAvailable, markUnavailable, extendDown, fleetLiburAction } from './actions';

interface FleetTruck {
  id: string;
  type: string;
  typeCustomName: string | null;
  plate: string | null;
  state: string;
  verificationStatus: string;
  unavailableUntil: string | null;
  unavailableReason: string | null;
}

const WINDOWS: { key: string; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'besok', label: 'Tomorrow morning' },
  { key: 'manual', label: 'Until I reactivate' },
];
const REASONS: { key: string; label: string }[] = [
  { key: 'servis', label: 'Service / repair' },
  { key: 'supir', label: 'Driver off' },
  { key: 'lainnya', label: 'Other' },
];

const truckName = (t: FleetTruck) => [t.typeCustomName || t.type, t.plate].filter(Boolean).join(' ') || 'Unit';

/**
 * Fleet readiness ("Siap jalan") — the carrier's own availability surface (Phase READINESS).
 * The ONLY place a verified carrier flips a truck offline↔available, so its trucks become
 * sourceable. A LOUD banner fires when verified-but-nothing-available so D4 never reads as the P0.
 */
export function FleetReadiness({ fleet, verified }: { fleet: FleetTruck[]; verified: boolean }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState('');

  const verifiedTrucks = fleet.filter((t) => t.verificationStatus === 'verified');
  // "Siap jalan" = sourceable NOW, which requires verified AND available (sourcing-repo filters
  // on both). Counting state-only would include an edited-but-unverified truck (updateTruck reverts
  // to `pending` without touching `state`), wrongly suppressing the "belum tampil" alert and showing
  // a numerator > the verified denominator. Scope to verified+available so the chip/alert/button agree.
  const availableCount = verifiedTrucks.filter((t) => t.state === 'available').length;

  function onLibur() {
    start(async () => {
      const r = await fleetLiburAction(null);
      setMsg(r.ok ? `${r.data.rested} units marked off today.` : readinessErrorMessage(r.error));
    });
  }

  return (
    <div className="wrap" style={{ maxWidth: 720 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 0', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h3 className="sectit">Your fleet</h3>
          {verified && verifiedTrucks.length > 0 && (
            <span
              style={{
                fontFamily: 'var(--mono)', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap',
                padding: '4px 10px', borderRadius: 9999,
                background: availableCount > 0 ? 'var(--go-soft)' : 'var(--amber-soft)',
                color: availableCount > 0 ? 'var(--go-deep)' : 'var(--ink)',
              }}
              title="Ready units from total verified units"
            >
              {availableCount}/{verifiedTrucks.length} ready
            </span>
          )}
        </div>
        {verified && availableCount > 0 && (
          <button className="btn ghost sm" disabled={pending} onClick={onLibur}>Off today</button>
        )}
      </div>

      {!verified ? (
        <div className="card">
          <p className="note">Complete carrier verification first so your trucks can appear to customers. <a href="/gabung">Complete details →</a></p>
        </div>
      ) : fleet.length === 0 ? (
        <div className="card"><p className="note">No trucks yet. Add trucks during onboarding to start receiving orders.</p></div>
      ) : (
        <>
          {availableCount === 0 && verifiedTrucks.length > 0 && (
            <div
              role="alert"
              style={{
                display: 'flex', gap: 8, alignItems: 'flex-start',
                background: 'var(--amber-soft)', border: '1px solid var(--amber)',
                borderRadius: 10, padding: '12px 14px', margin: '0 0 12px',
              }}
            >
              <span aria-hidden style={{ fontSize: 18, lineHeight: '22px' }}>📣</span>
              <div>
                <b style={{ fontFamily: 'var(--disp)', letterSpacing: '.02em' }}>Your trucks are not visible yet</b>
                <div className="note" style={{ margin: 0 }}>Tap <b>Ready to roll</b> below so your trucks can receive orders.</div>
              </div>
            </div>
          )}
          {msg && <div className="hint" style={{ marginBottom: 10 }}>{msg}</div>}
          {fleet.map((t) => <TruckRow key={t.id} truck={t} onMsg={setMsg} />)}
        </>
      )}
    </div>
  );
}

function TruckRow({ truck, onMsg }: { truck: FleetTruck; onMsg: (m: string) => void }) {
  const [pending, start] = useTransition();
  const [resting, setResting] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [window, setWindow] = useState('besok');

  const unverified = truck.verificationStatus !== 'verified';

  function onSiap() {
    start(async () => {
      const r = await markAvailable(truck.id);
      onMsg(r.ok ? `${truckName(truck)} is now ready to roll.` : readinessErrorMessage(r.error));
    });
  }
  function onConfirmRest() {
    start(async () => {
      const r = await markUnavailable(truck.id, window, reason);
      if (r.ok) { setResting(false); onMsg(`${truckName(truck)} marked off.`); }
      else onMsg(readinessErrorMessage(r.error));
    });
  }
  function onExtend() {
    start(async () => {
      const r = await extendDown(truck.id, 'besok');
      onMsg(r.ok ? `${truckName(truck)} off time extended until tomorrow morning.` : readinessErrorMessage(r.error));
    });
  }

  return (
    <div className="card" style={{ marginBottom: 10 }}>
      <div className="card-header">
        <h3 className="card-title">{truckName(truck)}</h3>
        <span className="tag">{truckStateLabel(truck.state)}</span>
      </div>

      {unverified ? (
        <p className="note" style={{ margin: '4px 0 0' }}>Waiting for admin verification, not visible yet.</p>
      ) : truck.state === 'available' ? (
        !resting ? (
          <div style={{ marginTop: 8 }}>
            <p className="note" style={{ margin: '0 0 8px' }}>Visible to customers ✓</p>
            <button className="btn ghost" disabled={pending} onClick={() => setResting(true)}>Mark off</button>
          </div>
        ) : (
          <div style={{ marginTop: 8 }}>
            <div className="field" style={{ marginBottom: 8 }}>
              <label>Reason</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {REASONS.map((r) => (
                  <button key={r.key} type="button" aria-pressed={reason === r.key} className={`chip${reason === r.key ? ' on' : ''}`} onClick={() => setReason(r.key)}>{r.label}</button>
                ))}
              </div>
            </div>
            <div className="field" style={{ marginBottom: 10 }}>
              <label>Until when?</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {WINDOWS.map((w) => (
                  <button key={w.key} type="button" aria-pressed={window === w.key} className={`chip${window === w.key ? ' on' : ''}`} onClick={() => setWindow(w.key)}>{w.label}</button>
                ))}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn" disabled={pending} onClick={onConfirmRest}>Confirm off time</button>
              <button className="btn ghost" disabled={pending} onClick={() => setResting(false)}>Cancel</button>
            </div>
          </div>
        )
      ) : truck.state === 'offline' ? (
        <div style={{ marginTop: 8 }}>
          <p className="note" style={{ margin: '0 0 8px' }}>
            Off{readinessReasonLabel(truck.unavailableReason) ? ` · ${readinessReasonLabel(truck.unavailableReason)}` : ''} · {unavailableUntilLabel(truck.unavailableUntil)}
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button className="btn" disabled={pending} onClick={onSiap}>Ready to roll</button>
            {truck.unavailableUntil && <button className="btn ghost" disabled={pending} onClick={onExtend}>Extend</button>}
          </div>
        </div>
      ) : (
        // pending (soft-locked) / on_job — machine-controlled, read-only (#5/3.3)
        <p className="note" style={{ margin: '4px 0 0' }}>
          {truck.state === 'pending' ? 'Locked for an order, cannot be changed.' : 'Currently on the road. Automatically returns to available after cargo arrives.'}
        </p>
      )}
    </div>
  );
}
