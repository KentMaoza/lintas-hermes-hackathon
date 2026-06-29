'use client';

import { useState, useTransition, useRef, type ReactNode } from 'react';
import { TRUCK_TYPE, type TruckType } from '@lintas/types';
import { buildTruckInput } from '@/lib/onboarding-form';
import { driverJoinPath } from '@/lib/dispatch';
import {
  rosterCreateTruck, rosterUpdateTruck, rosterDeleteTruck,
  rosterCreateDriver, rosterUpdateDriver, rosterDeleteDriver,
  regenerateJoinCode, revokeJoinCode,
} from './actions';

interface Truck {
  id: string; type: string; typeCustomName: string | null; plate: string | null; maxTon: number | null;
  bakP: number | null; bakL: number | null; bakT: number | null; kondisi: string | null; catatan: string | null;
  stnkValidUntil: string | null; stnkPhotoRef: string | null;
  nomorRangka: string | null; enginePhotoRef: string | null; kirNo: string | null;
  kirValidUntil: string | null;
  frontPhotoRef: string | null; leftPhotoRef: string | null; rightPhotoRef: string | null; rearPhotoRef: string | null;
  state: string; verificationStatus: string;
}
interface Driver {
  id: string; name: string; phone: string | null; ktpNo: string | null;
  ktpPhotoRef: string | null; simType: string | null; simValidUntil: string | null; simPhotoRef: string | null;
  penanggungJawabName: string | null; defaultTruckId: string | null; joinCode: string | null; verificationStatus: string;
}

const ERRORS: Record<string, string> = {
  truck_in_use: 'This truck is currently used by an order and cannot be removed.',
  driver_in_use: 'This driver is currently on a task and cannot be removed.',
  duplicate: 'This data is already registered.',
  save_failed: 'Could not save. Try again.',
};
const emsg = (c: string) => ERRORS[c] ?? 'Failed. Try again.';

const itemBadge = (s: string) =>
  s === 'verified' ? <span className="pill">Visible</span>
    : s === 'rejected' ? <span className="tag" style={{ color: 'var(--stop)' }}>Declined</span>
      : <span className="tag">Waiting for verification</span>;

/**
 * Real photo upload (R2 via the presigned-PUT seam). With STORAGE_LIVE=false the
 * action returns a stub:// ref and no URL — the client just stores the ref (dev
 * behaviour unchanged). `uploadDoc` only needs requireSession(), so importing it
 * from the gabung actions cross-module is safe here.
 */
function PhotoUpload({ label, kind, value, onChange, onMsg }:
{ label: string; kind: string; value: string; onChange: (ref: string) => void; onMsg: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  async function go(file: File) {
    setBusy(true);
    onMsg('Uploading photo...');
    try {
      const { uploadDoc } = await import('../gabung/actions');
      const r = await uploadDoc(kind, file.type);
      if (!r.ok) { onMsg('Failed to upload photo.'); setBusy(false); return; }
      if (r.data.presignedUrl) {
        const res = await fetch(r.data.presignedUrl, { method: 'PUT', body: file, headers: { 'Content-Type': file.type } });
        if (!res.ok) { onMsg('Failed to upload to storage.'); setBusy(false); return; }
      }
      onChange(r.data.ref);
      onMsg('Photo uploaded.');
    } catch { onMsg('Failed to upload photo.'); }
    setBusy(false);
  }
  return (
    <Field label={label}>
      <input ref={inputRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }}
        onChange={(e) => { const fl = e.target.files?.[0]; if (fl) go(fl); e.target.value = ''; }} />
      {value
        ? <span className="note">📷 attached <button className="btn ghost sm" type="button" onClick={() => onChange('')}>change</button></span>
        : <button className="btn ghost sm" type="button" disabled={busy} onClick={() => inputRef.current?.click()}>{busy ? 'Uploading...' : 'Take / upload photo'}</button>}
    </Field>
  );
}

const truckName = (t: Pick<Truck, 'type' | 'typeCustomName' | 'plate'>) =>
  [t.typeCustomName || t.type, t.plate].filter(Boolean).join(' ') || 'Unit';

/**
 * "Armada & Driver" — a verified carrier's self-serve fleet manager (Phase F). Add / edit /
 * remove trucks + drivers; every driver's no-login join code is reachable here (not only
 * drivers on an active job). Each add/edit lands the item "Menunggu verifikasi" until admin
 * re-approves; remove is a soft-delete blocked while the item is in use.
 */
export function FleetRoster({ trucks, drivers, baseUrl, verified }: { trucks: Truck[]; drivers: Driver[]; baseUrl: string; verified: boolean }) {
  const [addingTruck, setAddingTruck] = useState(false);
  const [addingDriver, setAddingDriver] = useState(false);
  const [msg, setMsg] = useState('');

  if (!verified) {
    return (
      <div className="wrap" style={{ maxWidth: 720 }}>
        <div style={{ padding: '24px 0 8px' }}><h3 className="sectit">Fleet &amp; drivers</h3></div>
        <div className="card"><p className="note">Complete carrier verification first to manage your fleet here. <a href="/gabung">Complete details →</a></p></div>
      </div>
    );
  }

  return (
    <div className="wrap" style={{ maxWidth: 720 }}>
      <div style={{ padding: '24px 0 8px' }}><h3 className="sectit">Fleet &amp; drivers</h3></div>
      {msg && <div className="hint" style={{ marginBottom: 10 }}>{msg}</div>}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '6px 0' }}>
        <b style={{ fontFamily: 'var(--disp)' }}>Trucks</b>
        {!addingTruck && <button className="btn ghost sm" onClick={() => setAddingTruck(true)}>+ Add truck</button>}
      </div>
      {addingTruck && <TruckForm onClose={() => setAddingTruck(false)} onMsg={setMsg} />}
      {trucks.length === 0 && !addingTruck && <div className="card"><p className="note">No trucks yet.</p></div>}
      {trucks.map((t) => <TruckRow key={t.id} truck={t} onMsg={setMsg} />)}

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '18px 0 6px' }}>
        <b style={{ fontFamily: 'var(--disp)' }}>Driver</b>
        {!addingDriver && <button className="btn ghost sm" onClick={() => setAddingDriver(true)}>+ Add driver</button>}
      </div>
      {addingDriver && <DriverForm trucks={trucks} onClose={() => setAddingDriver(false)} onMsg={setMsg} />}
      {drivers.length === 0 && !addingDriver && <div className="card"><p className="note">No drivers yet.</p></div>}
      {drivers.map((d) => <DriverRow key={d.id} driver={d} trucks={trucks} baseUrl={baseUrl} onMsg={setMsg} />)}
    </div>
  );
}

/* ----------------------------------------------------------------- truck */

function TruckRow({ truck, onMsg }: { truck: Truck; onMsg: (m: string) => void }) {
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState(false);

  function onDelete() {
    if (!confirm(`Remove ${truckName(truck)}?`)) return;
    start(async () => {
      const r = await rosterDeleteTruck(truck.id);
      onMsg(r.ok ? `${truckName(truck)} removed.` : emsg(r.error));
    });
  }

  if (editing) return <TruckForm truck={truck} onClose={() => setEditing(false)} onMsg={onMsg} />;

  return (
    <div className="card" style={{ marginBottom: 8 }}>
      <div className="card-header">
        <h3 className="card-title">{truckName(truck)}</h3>
        {itemBadge(truck.verificationStatus)}
      </div>
      <p className="note" style={{ margin: '4px 0 8px' }}>
        {truck.maxTon != null ? `max ${truck.maxTon} ton` : 'capacity —'} · STNK valid {truck.stnkValidUntil ? truck.stnkValidUntil.slice(0, 10) : '—'} · chassis {truck.nomorRangka || '—'} · KIR {truck.kirNo || '—'}
      </p>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn ghost sm" disabled={pending} onClick={() => setEditing(true)}>Edit</button>
        <button className="btn ghost sm" disabled={pending} onClick={onDelete}>Remove</button>
      </div>
    </div>
  );
}

function TruckForm({ truck, onClose, onMsg }: { truck?: Truck; onClose: () => void; onMsg: (m: string) => void }) {
  const [pending, start] = useTransition();
  const [f, setF] = useState({
    type: truck?.type ?? 'tronton',
    typeCustomName: truck?.typeCustomName ?? '',
    plate: truck?.plate ?? '',
    maxTon: truck?.maxTon != null ? String(truck.maxTon) : '',
    bakP: truck?.bakP != null ? String(truck.bakP) : '',
    bakL: truck?.bakL != null ? String(truck.bakL) : '',
    bakT: truck?.bakT != null ? String(truck.bakT) : '',
    kondisi: truck?.kondisi ?? 'standar',
    catatan: truck?.catatan ?? '',
    stnkValidUntil: truck?.stnkValidUntil ? truck.stnkValidUntil.slice(0, 10) : '',
    stnkPhotoRef: truck?.stnkPhotoRef ?? '',
    nomorRangka: truck?.nomorRangka ?? '',
    enginePhotoRef: truck?.enginePhotoRef ?? '',
    kirNo: truck?.kirNo ?? '',
    kirValidUntil: truck?.kirValidUntil ? truck.kirValidUntil.slice(0, 10) : '',
    frontPhotoRef: truck?.frontPhotoRef ?? '',
    leftPhotoRef: truck?.leftPhotoRef ?? '',
    rightPhotoRef: truck?.rightPhotoRef ?? '',
    rearPhotoRef: truck?.rearPhotoRef ?? '',
  });
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));

  function save() {
    const full = buildTruckInput({ ...f, type: f.type as TruckType });
    // For an edit: if none of the verification-bearing fields (plate/STNK/rangka/engine/KIR)
    // changed, strip them from the payload so updateTruck won't clear the bodong cross-check
    // for a note-only edit (catatan/maxTon/kondisi/dims/photos).
    const vbfChanged = !truck ||
      f.plate !== (truck.plate ?? '') ||
      f.stnkValidUntil !== (truck.stnkValidUntil ? truck.stnkValidUntil.slice(0, 10) : '') ||
      f.stnkPhotoRef !== (truck.stnkPhotoRef ?? '') ||
      f.nomorRangka !== (truck.nomorRangka ?? '') ||
      f.enginePhotoRef !== (truck.enginePhotoRef ?? '') ||
      f.kirNo !== (truck.kirNo ?? '') ||
      f.kirValidUntil !== (truck.kirValidUntil ? truck.kirValidUntil.slice(0, 10) : '');
    const data = vbfChanged ? full : {
      type: full.type, typeCustomName: full.typeCustomName,
      maxTon: full.maxTon, bakP: full.bakP, bakL: full.bakL, bakT: full.bakT,
      kondisi: full.kondisi, catatan: full.catatan,
      frontPhotoRef: full.frontPhotoRef, leftPhotoRef: full.leftPhotoRef,
      rightPhotoRef: full.rightPhotoRef, rearPhotoRef: full.rearPhotoRef,
    };
    start(async () => {
      const r = truck ? await rosterUpdateTruck(truck.id, data) : await rosterCreateTruck(full);
      if (r.ok) { onMsg(truck ? 'Truck updated, waiting for re-verification.' : 'Truck added, waiting for verification.'); onClose(); }
      else onMsg(emsg(r.error));
    });
  }

  return (
    <div className="card" style={{ marginBottom: 8 }}>
      <Field label="Truck type">
        <select value={f.type} onChange={(e) => set('type')(e.target.value)}>
          {TRUCK_TYPE.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </Field>
      <Field label="Custom unit name (optional)"><input value={f.typeCustomName} onChange={(e) => set('typeCustomName')(e.target.value)} placeholder="e.g. Modified 3-axle lowbed" /></Field>
      <Field label="Plate number"><input value={f.plate} onChange={(e) => set('plate')(e.target.value)} placeholder="KT 8123 AB" /></Field>
      <Field label="Max capacity (ton)"><input inputMode="decimal" value={f.maxTon} onChange={(e) => set('maxTon')(e.target.value)} placeholder="30" /></Field>
      <div style={{ display: 'flex', gap: 8 }}>
        <Field label="Bed L (m)"><input inputMode="decimal" value={f.bakP} onChange={(e) => set('bakP')(e.target.value)} /></Field>
        <Field label="W (m)"><input inputMode="decimal" value={f.bakL} onChange={(e) => set('bakL')(e.target.value)} /></Field>
        <Field label="H (m)"><input inputMode="decimal" value={f.bakT} onChange={(e) => set('bakT')(e.target.value)} /></Field>
      </div>
      <Field label="Condition">
        <select value={f.kondisi} onChange={(e) => set('kondisi')(e.target.value)}><option value="standar">Standard</option><option value="modif">Modified</option></select>
      </Field>
      <Field label="STNK valid until *"><input type="date" value={f.stnkValidUntil} onChange={(e) => set('stnkValidUntil')(e.target.value)} /></Field>
      <Field label="Chassis number"><input value={f.nomorRangka} onChange={(e) => set('nomorRangka')(e.target.value)} /></Field>
      <PhotoUpload label="Engine photo *" kind="engine" value={f.enginePhotoRef} onChange={set('enginePhotoRef')} onMsg={onMsg} />
      <PhotoUpload label="STNK photo (optional)" kind="stnk" value={f.stnkPhotoRef} onChange={set('stnkPhotoRef')} onMsg={onMsg} />
      <Field label="KIR number"><input value={f.kirNo} onChange={(e) => set('kirNo')(e.target.value)} /></Field>
      <Field label="KIR valid until"><input type="date" value={f.kirValidUntil} onChange={(e) => set('kirValidUntil')(e.target.value)} /></Field>
      <Field label="Note (optional)"><input value={f.catatan} onChange={(e) => set('catatan')(e.target.value)} placeholder="e.g. tarp available" /></Field>
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button className="btn" disabled={pending} onClick={save}>{truck ? 'Save changes' : 'Add truck'}</button>
        <button className="btn ghost" disabled={pending} onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------- driver */

function DriverRow({ driver, trucks, baseUrl, onMsg }: { driver: Driver; trucks: Truck[]; baseUrl: string; onMsg: (m: string) => void }) {
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState(false);
  const [code, setCode] = useState<string | null>(driver.joinCode);

  const link = code ? `${baseUrl}${driverJoinPath(code)}` : null;
  function onCopy() { if (link) navigator.clipboard?.writeText(link).then(() => onMsg('Link copied.')).catch(() => onMsg('Copy manually.')); }
  function onRegen() { start(async () => { const r = await regenerateJoinCode(driver.id); if (r.ok) { setCode(r.data.code); onMsg('New code created. The old link no longer works.'); } else onMsg('Could not create code.'); }); }
  function onRevoke() { start(async () => { const r = await revokeJoinCode(driver.id); if (r.ok) { setCode(null); onMsg('Link disabled.'); } else onMsg('Failed.'); }); }
  function onDelete() {
    if (!confirm(`Remove driver ${driver.name}?`)) return;
    start(async () => { const r = await rosterDeleteDriver(driver.id); onMsg(r.ok ? `${driver.name} removed.` : emsg(r.error)); });
  }

  if (editing) return <DriverForm driver={driver} trucks={trucks} onClose={() => setEditing(false)} onMsg={onMsg} />;

  return (
    <div className="card" style={{ marginBottom: 8 }}>
      <div className="card-header">
        <h3 className="card-title">{driver.name}</h3>
        {itemBadge(driver.verificationStatus)}
      </div>
      <p className="note" style={{ margin: '4px 0 8px' }}>
        KTP {driver.ktpNo || '—'}{driver.ktpPhotoRef ? ' 📷' : ''} · SIM {driver.simType || '—'}{driver.simPhotoRef ? ' 📷' : ''}{driver.simValidUntil ? ` (valid ${driver.simValidUntil.slice(0, 10)})` : ''} · Responsible person {driver.penanggungJawabName || '—'}
      </p>
      <div className="field" style={{ marginBottom: 8 }}>
        <label>Driver link (no login)</label>
        {code
          ? <div style={{ fontFamily: 'var(--mono)', fontSize: 12, wordBreak: 'break-all', color: 'var(--muted)' }}>code <b style={{ color: 'var(--ink)' }}>{code}</b>{link ? ` · ${link}` : ''}</div>
          : <div className="note">Code disabled. Create a new code to share again.</div>}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn ghost sm" disabled={!link} onClick={onCopy}>Copy link</button>
        <button className="btn ghost sm" disabled={pending} onClick={onRegen}>Change code</button>
        {code && <button className="btn ghost sm" disabled={pending} onClick={onRevoke}>Disable</button>}
        <button className="btn ghost sm" disabled={pending} onClick={() => setEditing(true)}>Edit</button>
        <button className="btn ghost sm" disabled={pending} onClick={onDelete}>Remove</button>
      </div>
    </div>
  );
}

function DriverForm({ driver, trucks, onClose, onMsg }: { driver?: Driver; trucks: Truck[]; onClose: () => void; onMsg: (m: string) => void }) {
  const [pending, start] = useTransition();
  const [f, setF] = useState({
    name: driver?.name ?? '', phone: driver?.phone ?? '', ktpNo: driver?.ktpNo ?? '',
    ktpPhotoRef: driver?.ktpPhotoRef ?? '',
    simType: driver?.simType ?? 'B2 Umum',
    simValidUntil: driver?.simValidUntil ? driver.simValidUntil.slice(0, 10) : '',
    simPhotoRef: driver?.simPhotoRef ?? '',
    penanggungJawabName: driver?.penanggungJawabName ?? '',
    defaultTruckId: driver?.defaultTruckId ?? '',
  });
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));

  function save() {
    const data = {
      name: f.name || '', phone: f.phone || null, ktpNo: f.ktpNo || null,
      ktpPhotoRef: f.ktpPhotoRef || null,
      simType: f.simType || null,
      simValidUntil: f.simValidUntil ? new Date(f.simValidUntil) : null,
      simPhotoRef: f.simPhotoRef || null,
      penanggungJawabName: f.penanggungJawabName || null, defaultTruckId: f.defaultTruckId || null,
    };
    start(async () => {
      const r = driver ? await rosterUpdateDriver(driver.id, data) : await rosterCreateDriver(data);
      if (r.ok) { onMsg(driver ? 'Driver updated, waiting for re-verification.' : 'Driver added, waiting for verification.'); onClose(); }
      else onMsg(emsg(r.error));
    });
  }

  return (
    <div className="card" style={{ marginBottom: 8 }}>
      <Field label="Driver name"><input value={f.name} onChange={(e) => set('name')(e.target.value)} /></Field>
      <Field label="Driver phone (optional)"><input inputMode="tel" value={f.phone} onChange={(e) => set('phone')(e.target.value)} placeholder="0812..." /></Field>
      <Field label="KTP number (16 digits)"><input inputMode="numeric" value={f.ktpNo} onChange={(e) => set('ktpNo')(e.target.value)} /></Field>
      <PhotoUpload label="KTP photo (optional)" kind="ktp" value={f.ktpPhotoRef} onChange={set('ktpPhotoRef')} onMsg={onMsg} />
      <Field label="SIM"><input value={f.simType} onChange={(e) => set('simType')(e.target.value)} placeholder="B2 Umum" /></Field>
      <Field label="SIM valid until (optional)"><input type="date" value={f.simValidUntil} onChange={(e) => set('simValidUntil')(e.target.value)} /></Field>
      <PhotoUpload label="SIM photo (optional)" kind="sim" value={f.simPhotoRef} onChange={set('simPhotoRef')} onMsg={onMsg} />
      <Field label="Driver responsible person"><input value={f.penanggungJawabName} onChange={(e) => set('penanggungJawabName')(e.target.value)} /></Field>
      <Field label="Primary truck (optional)">
        <select value={f.defaultTruckId} onChange={(e) => set('defaultTruckId')(e.target.value)}>
          <option value="">—</option>
          {trucks.map((t) => <option key={t.id} value={t.id}>{truckName(t)}</option>)}
        </select>
      </Field>
      <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
        <button className="btn" disabled={pending} onClick={save}>{driver ? 'Save changes' : 'Add driver'}</button>
        <button className="btn ghost" disabled={pending} onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field" style={{ marginBottom: 8, flex: 1 }}>
      <label>{label}</label>
      {children}
    </div>
  );
}
