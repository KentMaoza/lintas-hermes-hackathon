'use client';

import { useState, useTransition, useEffect, useCallback } from 'react';
import { EXCEPTION_TYPES, execErrorMessage, shipmentStateLabel } from '@/lib/execution';
import { TRACK_INTERVAL_MIN } from '@/lib/tracking';
import { mapsLink } from '@/lib/geo';
import { confirmLoaded, confirmPod, reportException, sendLocation, markDeadZone, markMilestone, syncBufferedPings } from './actions';

export interface Job {
  shipmentId: string;
  state: string;
  originKota: string | null;
  destKota: string | null;
  cargoDesc: string | null;
  weightTon: number | null;
  truckType: string | null;
  truckPlate: string | null;
  pickupNote: string | null;
  pickupLat: number | null;
  pickupLng: number | null;
  dropoffNote: string | null;
  dropoffLat: number | null;
  dropoffLng: number | null;
}

const EXC_LABEL: Record<string, string> = {
  stuck: 'Stuck / traffic',
  breakdown: 'Breakdown / damage',
  washout: 'Road cut / flooding',
  other: 'Other',
};

/* ---- offline ping buffer (Wave 4): a per-shipment localStorage queue that survives a
   dropped connection / app close, flushed via syncBufferedPings when signal returns ---- */
interface BufPing { lat: number | null; lng: number | null; isDeadZone: boolean; recordedAt: string }
const bufKey = (shipmentId: string) => `lintas:buf:${shipmentId}`;
function readBuf(shipmentId: string): BufPing[] {
  if (typeof window === 'undefined') return [];
  try { const raw = window.localStorage.getItem(bufKey(shipmentId)); return raw ? (JSON.parse(raw) as BufPing[]) : []; }
  catch { return []; }
}
function writeBuf(shipmentId: string, arr: BufPing[]): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(bufKey(shipmentId), JSON.stringify(arr)); } catch { /* quota/full — best effort */ }
}

/* ---- auto-GPS consent + per-shipment toggle (P5 / D-GPS-3). Continuous location is PDP-sensitive,
   so it's gated by a one-time device consent ack; the toggle (default ON once acked) lets the driver
   turn it off per job. All window-guarded; localStorage only. ---- */
const TRACK_CONSENT_KEY = 'lintas:track:consent';
const trackPrefKey = (shipmentId: string) => `lintas:track:${shipmentId}`;
function ls(key: string): string | null {
  if (typeof window === 'undefined') return null;
  try { return window.localStorage.getItem(key); } catch { return null; }
}
function lsSet(key: string, val: string): void {
  if (typeof window === 'undefined') return;
  try { window.localStorage.setItem(key, val); } catch { /* best effort */ }
}
const fmtClock = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
};

export function DriverJobs({ joinCode, jobs, onOpenChat }: { joinCode: string; jobs: Job[]; onOpenChat: () => void }) {
  if (jobs.length === 0) {
    return (
      <div className="card">
        <p className="note">When a task is assigned, the details appear here. Open the <strong>Messages</strong> tab to chat with the carrier.</p>
      </div>
    );
  }
  return <>{jobs.map((j) => <JobCard key={j.shipmentId} joinCode={joinCode} job={j} onOpenChat={onOpenChat} />)}</>;
}

function JobCard({ joinCode, job, onOpenChat }: { joinCode: string; job: Job; onOpenChat: () => void }) {
  const [pending, start] = useTransition();
  const [state, setState] = useState(job.state);
  const [msg, setMsg] = useState('');
  const [form, setForm] = useState<null | 'load' | 'pod' | 'exception'>(null);
  const [tonnage, setTonnage] = useState('');
  const [photo, setPhoto] = useState(false);
  const [excType, setExcType] = useState<string>('stuck');
  const [excNote, setExcNote] = useState('');
  const [buffered, setBuffered] = useState(0);
  // Auto-GPS (P5): resolved on mount from the device consent + per-shipment preference.
  const [autoTrack, setAutoTrack] = useState(false);
  const [consentNeeded, setConsentNeeded] = useState(false);
  const [lastAuto, setLastAuto] = useState<string | null>(null);

  // Flush any offline-buffered pings on mount and whenever the device comes back online.
  // Drains in server-capped chunks: each call reports how many it CONSUMED (`accepted`), so we
  // remove exactly those and repeat until empty — a buffer larger than the server cap is never
  // dropped. Best-effort: if still offline the sync throws and the queue is kept for next time.
  const flushBuffer = useCallback(async () => {
    let arr = readBuf(job.shipmentId);
    if (arr.length === 0) { setBuffered(0); return; }
    let totalSynced = 0;
    try {
      while (arr.length > 0) {
        const r = await syncBufferedPings(joinCode, job.shipmentId, arr);
        if (!r.ok || r.accepted === 0) break;
        totalSynced += r.synced;
        arr = arr.slice(r.accepted);
        writeBuf(job.shipmentId, arr); // persist progress after each chunk
      }
    } catch { /* still offline — keep whatever remains for the next attempt */ }
    setBuffered(arr.length);
    if (totalSynced > 0) setMsg(`${totalSynced} saved locations were sent.`);
  }, [joinCode, job.shipmentId]);

  useEffect(() => {
    setBuffered(readBuf(job.shipmentId).length);
    void flushBuffer();
    const onOnline = () => void flushBuffer();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [job.shipmentId, flushBuffer]);

  function reset() { setForm(null); setTonnage(''); setPhoto(false); setExcNote(''); }

  function onLoaded() {
    const t = tonnage.trim() === '' ? null : Number(tonnage);
    start(async () => {
      const r = await confirmLoaded(joinCode, job.shipmentId, t, photo);
      if (r.ok) { setState('in_transit'); setMsg('Cargo loading recorded. Safe trip.'); reset(); }
      else setMsg(execErrorMessage(r.error));
    });
  }
  function onPod() {
    start(async () => {
      const r = await confirmPod(joinCode, job.shipmentId, photo);
      if (r.ok) { setState('delivered'); setMsg('Delivery complete. Thank you.'); reset(); }
      else setMsg(execErrorMessage(r.error));
    });
  }
  function onReport() {
    start(async () => {
      const r = await reportException(joinCode, job.shipmentId, excType, excNote);
      if (r.ok) { setMsg('Issue sent to the dispatcher.'); reset(); }
      else setMsg(execErrorMessage(r.error));
    });
  }
  function onMilestone(type: string, okMsg: string) {
    start(async () => {
      const r = await markMilestone(joinCode, job.shipmentId, type);
      setMsg(r.ok ? okMsg : execErrorMessage(r.error));
    });
  }
  // Capture + send the current position. Manual taps are chatty (status messages); the auto-GPS
  // timer runs `silent` (no message spam, no dead-zone marker on a failed fix — just a quiet "last
  // ping" indicator). Both reuse the SAME ingest + offline buffer (P5 reuses the Wave-4 path).
  const captureLocation = useCallback((opts?: { silent?: boolean }) => {
    const silent = opts?.silent ?? false;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      if (!silent) start(async () => { const r = await markDeadZone(joinCode, job.shipmentId); setMsg(r.ok ? 'Marked: no-signal area.' : execErrorMessage(r.error)); });
      return;
    }
    if (!silent) setMsg('Getting location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => start(async () => {
        try {
          const r = await sendLocation(joinCode, job.shipmentId, pos.coords.latitude, pos.coords.longitude);
          if (r.ok) { setLastAuto(new Date().toISOString()); if (!silent) setMsg('Location sent.'); void flushBuffer(); } // signal's up — drain any backlog too
          else if (!silent) setMsg(execErrorMessage(r.error)); // a server rejection (bad state), not offline — don't buffer
        } catch {
          // Network/offline: queue locally with the real capture time; it syncs automatically later.
          const arr = readBuf(job.shipmentId);
          arr.push({ lat: pos.coords.latitude, lng: pos.coords.longitude, isDeadZone: false, recordedAt: new Date().toISOString() });
          writeBuf(job.shipmentId, arr);
          setBuffered(arr.length);
          if (!silent) setMsg('Weak signal. Location saved and will send automatically when signal returns.');
        }
      }),
      () => {
        // Auto ticks don't auto-mark dead zones (would spam the timeline every interval); the anomaly
        // agent already infers silence from missing pings. A manual tap still marks it explicitly.
        if (!silent) start(async () => { const r = await markDeadZone(joinCode, job.shipmentId); setMsg(r.ok ? 'Weak signal, marked as a no-signal area.' : execErrorMessage(r.error)); });
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 },
    );
  }, [joinCode, job.shipmentId, flushBuffer]);

  // Resolve the initial auto-track choice once: gated by a one-time device consent, then default ON
  // unless this shipment was explicitly turned off (D-GPS-3).
  useEffect(() => {
    if (ls(TRACK_CONSENT_KEY) !== '1') { setConsentNeeded(true); setAutoTrack(false); return; }
    setConsentNeeded(false);
    setAutoTrack(ls(trackPrefKey(job.shipmentId)) !== 'off');
  }, [job.shipmentId]);

  // Foreground auto-GPS timer (P5): captures on the interval ONLY while in_transit, auto-track ON,
  // and the app is foreground+visible (Page Visibility) — the web platform is foreground-only.
  useEffect(() => {
    if (state !== 'in_transit' || !autoTrack) return;
    const tick = () => { if (typeof document === 'undefined' || document.visibilityState === 'visible') captureLocation({ silent: true }); };
    tick(); // an immediate first fix when (re)entering in_transit or enabling
    const id = window.setInterval(tick, TRACK_INTERVAL_MIN * 60_000);
    const onVis = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', onVis); };
  }, [state, autoTrack, captureLocation]);

  function enableAutoTrack() { lsSet(TRACK_CONSENT_KEY, '1'); lsSet(trackPrefKey(job.shipmentId), 'on'); setConsentNeeded(false); setAutoTrack(true); }
  function declineAutoTrack() { lsSet(TRACK_CONSENT_KEY, '1'); lsSet(trackPrefKey(job.shipmentId), 'off'); setConsentNeeded(false); setAutoTrack(false); }
  function toggleAutoTrack() { const next = !autoTrack; setAutoTrack(next); lsSet(trackPrefKey(job.shipmentId), next ? 'on' : 'off'); }

  const canLoad = state === 'assigned' || state === 'loading';
  const inTransit = state === 'in_transit';
  const delivered = state === 'delivered';

  const pickupMaps = mapsLink(job.pickupLat, job.pickupLng);
  const dropoffMaps = mapsLink(job.dropoffLat, job.dropoffLng);

  return (
    <div className="card">
      <div className="card-header">
        <h3 className="card-title">{job.originKota ?? '—'} → {job.destKota ?? '—'}</h3>
        <span className="tag">{shipmentStateLabel(state)}</span>
      </div>
      <dl className="deflist" style={{ margin: '12px 0 14px' }}>
        <dt className="note">Cargo</dt>
        <dd>{job.cargoDesc || '—'}{job.weightTon != null ? ` · ${job.weightTon} ton` : ''}</dd>
        <dt className="note">Unit</dt>
        <dd>{[job.truckType, job.truckPlate].filter(Boolean).join(' ') || '—'}</dd>
        {(job.pickupNote || pickupMaps) && <>
          <dt className="note">Pickup point</dt>
          <dd>{job.pickupNote || 'See map'}{pickupMaps && <> · <a href={pickupMaps} target="_blank" rel="noreferrer">Open in Maps ↗</a></>}</dd>
        </>}
        {(job.dropoffNote || dropoffMaps) && <>
          <dt className="note">Drop-off point</dt>
          <dd>{job.dropoffNote || 'See map'}{dropoffMaps && <> · <a href={dropoffMaps} target="_blank" rel="noreferrer">Open in Maps ↗</a></>}</dd>
        </>}
      </dl>

      {msg && <div className="hint" style={{ marginBottom: 12 }}>{msg}</div>}

      {delivered && <div className="pill">Done ✓</div>}

      {/* primary action by state */}
      {!form && canLoad && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button className="btn" disabled={pending} onClick={() => setForm('load')}>Cargo loaded →</button>
          <button className="btn ghost" disabled={pending} onClick={() => setForm('exception')}>Report issue</button>
        </div>
      )}
      {!form && inTransit && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <button className="btn" disabled={pending} onClick={() => setForm('pod')}>Arrived at destination →</button>
            <button className="btn ghost" disabled={pending} onClick={() => setForm('exception')}>Report issue</button>
          </div>
          {/* Trip-update row — trimmed for low-literacy clarity. Manual "Ship lokasi" shows ONLY when
              auto-tracking is OFF (it's redundant while auto-GPS pings every ~15 min). Ferry/barge
              (road-only v1, DECISIONS 1.2) and the "area no signal" marker (a driver can't tap
              "no signal" with no signal — the offline buffer + the silence-clock anomaly handle gaps)
              are removed; "Singgah" stays. */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
            {!autoTrack && <button className="btn ghost" disabled={pending} onClick={() => captureLocation()}>Send location</button>}
            <button className="btn ghost" disabled={pending} onClick={() => onMilestone('town_anchor', 'Marked: stopover.')}>Stopover</button>
          </div>
          {/* Auto-GPS (P5 / D-GPS-3): one-time consent ack, then a default-ON toggle + a visible
              "tracking aktif" indicator. The manual "Ship lokasi" button above always stays. */}
          {consentNeeded ? (
            <div className="hint" style={{ display: 'block', marginTop: 10 }}>
              <p style={{ margin: '0 0 8px' }}>
                <b>Auto-track?</b> Lintas sends your location every ±{TRACK_INTERVAL_MIN} minutes during the trip
                so the customer and dispatcher know the position. Only while the app is open. You can turn it off anytime.
              </p>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn sm" onClick={enableAutoTrack}>Turn on</button>
                <button className="btn ghost sm" onClick={declineAutoTrack}>Later</button>
              </div>
            </div>
          ) : autoTrack ? (
            // ON: keep the status prominent, but de-emphasize turning it OFF to a small text link
            // with the consequence — it stays visible (D-GPS-3), just not equal-weight with the job
            // actions (turning off tracking hurts the ekspedisi's reliability score).
            <div style={{ marginTop: 10 }}>
              <div className="note" style={{ color: 'var(--go)' }}>
                ● Tracking active{lastAuto ? ` · last ${fmtClock(lastAuto)}` : ''}
              </div>
              <span className="note">
                <button type="button" onClick={toggleAutoTrack}
                  style={{ background: 'none', border: 'none', padding: 0, color: 'var(--muted)', textDecoration: 'underline', cursor: 'pointer', font: 'inherit' }}>
                  Turn off auto-tracking
                </button>
                {' '}— the carrier reliability score may go down.
              </span>
            </div>
          ) : (
            // OFF: a normal button — we want the driver to turn tracking back on.
            <div style={{ marginTop: 10 }}>
              <button className="btn ghost sm" onClick={toggleAutoTrack}>Turn on auto-tracking</button>
            </div>
          )}
          {buffered > 0 && (
            <p className="note" style={{ marginTop: 8 }}>
              📡 {buffered} locations are waiting for signal and will send automatically when online.
            </p>
          )}
        </>
      )}

      {/* load form: tonnage + weighbridge photo */}
      {form === 'load' && (
        <div>
          <div className="field">
            <label>Weighbridge tonnage (optional)</label>
            <input type="number" inputMode="decimal" value={tonnage} onChange={(e) => setTonnage(e.target.value)} placeholder="e.g. 28" />
          </div>
          <div className="field">
            <label>Weighbridge photo (optional)</label>
            <input type="file" accept="image/*" capture="environment" onChange={(e) => setPhoto(Boolean(e.target.files?.length))} />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" disabled={pending} onClick={onLoaded}>{pending ? '...' : 'Confirm loaded'}</button>
            <button className="btn ghost" disabled={pending} onClick={reset}>Cancel</button>
          </div>
        </div>
      )}

      {/* POD form: photo */}
      {form === 'pod' && (
        <div>
          <div className="field">
            <label>Arrival proof / POD photo (optional)</label>
            <input type="file" accept="image/*" capture="environment" onChange={(e) => setPhoto(Boolean(e.target.files?.length))} />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" disabled={pending} onClick={onPod}>{pending ? '...' : 'Confirm arrival'}</button>
            <button className="btn ghost" disabled={pending} onClick={reset}>Cancel</button>
          </div>
        </div>
      )}

      {/* exception form */}
      {form === 'exception' && (
        <div>
          <div className="field">
            <label>Issue type</label>
            <select value={excType} onChange={(e) => setExcType(e.target.value)}>
              {EXCEPTION_TYPES.map((t) => <option key={t} value={t}>{EXC_LABEL[t] ?? t}</option>)}
            </select>
          </div>
          <div className="field">
            <label>Note (optional)</label>
            <input value={excNote} onChange={(e) => setExcNote(e.target.value)} placeholder="e.g. tire burst at km 40" />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" disabled={pending} onClick={onReport}>{pending ? '...' : 'Send to dispatcher'}</button>
            <button className="btn ghost" disabled={pending} onClick={reset}>Cancel</button>
          </div>
        </div>
      )}

      {/* Chat + voice live in the Pesan tab now (the STANDING ekspedisi thread, D-SUPIR-2). This is a
          shortcut to it — one chat surface, not two. */}
      <div style={{ marginTop: 12, borderTop: '1px solid var(--line-soft)', paddingTop: 12 }}>
        <button className="btn ghost sm" onClick={onOpenChat}>💬 Chat carrier</button>
      </div>
    </div>
  );
}
