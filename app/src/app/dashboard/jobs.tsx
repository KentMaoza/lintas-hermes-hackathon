'use client';

import { useState, useTransition } from 'react';
import { driverJoinPath } from '@/lib/dispatch';
import { execErrorMessage, shipmentStateLabel } from '@/lib/execution';
import { resendDriverLink, regenerateJoinCode, revokeJoinCode, markLoaded, markDelivered } from './actions';

interface Job {
  shipmentId: string;
  orderId: string;
  state: string;
  driverId: string;
  driverName: string;
  driverJoinCode: string | null;
  driverPhone: string | null;
  truckType: string | null;
  truckPlate: string | null;
  originKota: string | null;
  destKota: string | null;
  cargoDesc: string | null;
  weightTon: number | null;
  last: { label: string; recordedAt: string; deadZone: boolean } | null;
  // M8 check-in agent: present only when the shipment needs a dispatcher check
  // ("escalate anomalies only" — absent/null for a healthy job).
  anomaly: { reason: string; message: string } | null;
}

/** Dispatch board: a carrier's active jobs, each with the driver's no-login link
 *  and relay controls (copy / resend to WhatsApp / regenerate / revoke). */
export function DispatchJobs({ jobs, baseUrl }: { jobs: Job[]; baseUrl: string }) {
  return (
    <div className="wrap" style={{ maxWidth: 720 }}>
      <div style={{ padding: '8px 0' }}>
        <h3 className="sectit">Active orders</h3>
      </div>
      {jobs.length === 0 ? (
        <div className="card">
          <p className="note">No active orders yet. After you accept an order, units and drivers appear here.</p>
        </div>
      ) : (
        jobs.map((j) => <JobCard key={j.shipmentId} job={j} baseUrl={baseUrl} />)
      )}
    </div>
  );
}

function JobCard({ job, baseUrl }: { job: Job; baseUrl: string }) {
  const [pending, start] = useTransition();
  const [code, setCode] = useState<string | null>(job.driverJoinCode);
  const [jobState, setJobState] = useState(job.state);
  const [msg, setMsg] = useState('');

  const link = code ? `${baseUrl}${driverJoinPath(code)}` : null;

  function onCopy() {
    if (!link) return;
    navigator.clipboard
      ?.writeText(link)
      .then(() => setMsg('Link copied.'))
      .catch(() => setMsg('Could not copy. Copy manually.'));
  }
  function onResend() {
    start(async () => {
      const r = await resendDriverLink(job.shipmentId);
      setMsg(r.ok ? (r.data.sent ? 'Sent to driver WhatsApp.' : 'The driver has no phone number or active code.') : 'Failed to send.');
    });
  }
  function onRegen() {
    start(async () => {
      const r = await regenerateJoinCode(job.driverId);
      if (r.ok) { setCode(r.data.code); setMsg('New code created. The old link no longer works.'); }
      else setMsg('Could not create code.');
    });
  }
  function onRevoke() {
    start(async () => {
      const r = await revokeJoinCode(job.driverId);
      if (r.ok) { setCode(null); setMsg('Link disabled.'); }
      else setMsg('Could not disable.');
    });
  }
  function onMarkLoaded() {
    start(async () => {
      const r = await markLoaded(job.shipmentId);
      if (r.ok) { setJobState('in_transit'); setMsg('Marked as loaded.'); }
      else setMsg(execErrorMessage(r.error));
    });
  }
  function onMarkDelivered() {
    start(async () => {
      const r = await markDelivered(job.shipmentId);
      if (r.ok) { setJobState('delivered'); setMsg('Marked as delivered. Unit is available again.'); }
      else setMsg(execErrorMessage(r.error));
    });
  }

  return (
    <div className="card">
      <div className="card-header">
        <h3 className="card-title">{job.originKota ?? '—'} → {job.destKota ?? '—'}</h3>
        <span className="tag">{shipmentStateLabel(jobState)}</span>
      </div>
      <p className="note" style={{ margin: '4px 0 8px' }}>
        Driver: {job.driverName} · {[job.truckType, job.truckPlate].filter(Boolean).join(' ') || 'unit —'}
        {job.cargoDesc ? ` · ${job.cargoDesc}` : ''}{job.weightTon != null ? ` · ${job.weightTon} ton` : ''}
      </p>
      <p className="note" style={{ margin: '0 0 12px' }}>
        Last update: {job.last ? `${job.last.label}${job.last.deadZone ? ' · no signal' : ''}` : 'no location update yet'}
      </p>

      {job.anomaly && (
        <div
          role="alert"
          style={{
            display: 'flex', gap: 8, alignItems: 'flex-start',
            background: 'var(--stop-soft)', border: '1px solid rgba(168,51,31,0.35)',
            borderRadius: 10, padding: '10px 12px', margin: '0 0 12px',
          }}
        >
          <span aria-hidden style={{ fontSize: 16, lineHeight: '20px' }}>⚠️</span>
          <div>
            <b style={{ fontFamily: 'var(--disp)', letterSpacing: '.02em' }}>Needs check</b>
            <div className="note" style={{ margin: 0 }}>{job.anomaly.message}</div>
          </div>
        </div>
      )}

      <div className="field" style={{ marginBottom: 10 }}>
        <label>Driver link (no login)</label>
        {code ? (
          <>
            <div style={{ fontFamily: 'var(--mono)', fontSize: 12, wordBreak: 'break-all', color: 'var(--muted)' }}>
              code <b style={{ color: 'var(--ink)' }}>{code}</b>{link ? ` · ${link}` : ''}
            </div>
            <p className="note" style={{ marginTop: 6 }}>The driver can open the link, or open the Lintas app and enter code <b>{code}</b>.</p>
          </>
        ) : (
          <div className="note">Code disabled. Create a new code to share again.</div>
        )}
      </div>

      {msg && <div className="hint" style={{ marginBottom: 10 }}>{msg}</div>}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button className="btn ghost" disabled={!link} onClick={onCopy}>Copy link</button>
        {/* In-app chat (Wave 3): open this driver's STANDING thread in the Pesan tab (the chat-center
            listens for this event). Replaces the old WhatsApp deep link — the "Send to WhatsApp"
            relay below stays for the OTP/link push. */}
        <button className="btn ghost" onClick={() => window.dispatchEvent(new CustomEvent('lintas:open-driver-chat', { detail: { driverId: job.driverId } }))}>💬 Chat driver</button>
        <button className="btn ghost" disabled={pending || !job.driverPhone} onClick={onResend}>Send to WhatsApp</button>
        <button className="btn ghost" disabled={pending} onClick={onRegen}>Change code</button>
        {code && <button className="btn ghost" disabled={pending} onClick={onRevoke}>Disable</button>}
      </div>

      {jobState !== 'delivered' ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10, borderTop: '1px solid var(--line-soft)', paddingTop: 12 }}>
          <span className="note" style={{ alignSelf: 'center' }}>Manual confirmation (if the driver calls):</span>
          {(jobState === 'assigned' || jobState === 'loading') && <button className="btn" disabled={pending} onClick={onMarkLoaded}>Mark loaded</button>}
          {jobState === 'in_transit' && <button className="btn" disabled={pending} onClick={onMarkDelivered}>Mark delivered (POD)</button>}
        </div>
      ) : (
        <div style={{ marginTop: 10 }}><span className="pill">Done ✓</span></div>
      )}
      {/* In-app chat for this job now lives in the unified "Pesan" center below (M10 follow-up). */}
    </div>
  );
}
