'use client';

import { useState, useTransition, useRef, useEffect, useCallback, type ReactNode } from 'react';
import {
  saveCompany, createTruck, editTruck, deleteTruck, createDriver, editDriver, deleteDriver, submitOnboarding, acceptTerms,
} from './actions';
import { readyToSubmit, type SubmitReadiness } from '@/lib/onboarding';
import { buildTruckInput, type FleetFormState, buildDriverInput, type DriverFormState } from '@/lib/onboarding-form';
import { WhoBlock } from '@/components/WhoBlock';
import { AppHeader } from '@/components/AppHeader';
import { RateCardEditor, type StoredItem } from '@/app/dashboard/harga';
import { TRUCK_TYPE } from '@lintas/types';

/* ---- minimal shapes mirroring the serialized Prisma rows ---- */
interface Truck {
  id: string; type: string; typeCustomName: string | null; plate: string | null;
  stnkValidUntil: string | null; stnkPhotoRef: string | null;
  nomorRangka: string | null; enginePhotoRef: string | null; kirNo: string | null;
  kirValidUntil: string | null; maxTon: number | null; bakP: number | null; bakL: number | null;
  bakT: number | null; kondisi: string | null; catatan: string | null;
  frontPhotoRef: string | null; leftPhotoRef: string | null; rightPhotoRef: string | null; rearPhotoRef: string | null;
  verificationStatus: string;
}
interface Driver {
  id: string; name: string; phone: string | null;
  ktpNo: string | null; ktpPhotoRef: string | null;
  simType: string | null; simValidUntil: string | null; simPhotoRef: string | null;
  penanggungJawabName: string | null; joinCode: string | null; verificationStatus: string;
}

/** Per-item verification badge (mirrors the dashboard roster) so an added truck/driver shows its
 *  state — "Menunggu verifikasi" reassures the dispatcher the add worked (WS4). */
function itemBadge(s: string) {
  return s === 'verified' ? <span className="pill">Visible</span>
    : s === 'rejected' ? <span className="tag" style={{ color: 'var(--stop)' }}>Declined</span>
      : <span className="tag">Waiting for verification</span>;
}

/** Count the photos still missing on a truck (all are required, P-4) — shown so the dispatcher
 *  knows an added-but-incomplete truck needs editing before it can pass verification. */
function truckPhotosLeft(tr: Truck): number {
  return [tr.enginePhotoRef, tr.stnkPhotoRef, tr.frontPhotoRef, tr.leftPhotoRef, tr.rightPhotoRef, tr.rearPhotoRef]
    .filter((r) => !r || !r.trim()).length;
}
interface Carrier {
  id: string; status: string; companyName: string; npwp: string | null; nib: string | null;
  payoutBankName: string | null; payoutBankAcctNo: string | null; payoutBankAcctName: string | null;
  picName: string | null; picPhone: string | null; rejectionReason: string | null;
  termsAcceptedAt: string | null; // Wave 5 / D5: ISO string from JSON round-trip; truthy = agreed
  trucks: Truck[]; drivers: Driver[];
}

const STEPS = ['Company', 'Fleet', 'Prices', 'Driver', 'Contract', 'Review'] as const;

/** Stable error codes from the server actions → Bahasa (mirrors masuk/login). */
const ERRORS: Record<string, string> = {
  carrier_not_submittable: 'Cannot submit yet. Complete the data first.',
  // Phase 0 field-scoped editability (D7).
  field_locked: 'Company identity (name / NPWP / NIB) cannot be changed after verification.',
  bank_locked: 'Payment bank account cannot be changed directly. Contact Lintas admin to change it.',
  truck_in_use: 'This truck is currently used by an order and cannot be removed.',
  driver_in_use: 'This driver is currently on a task and cannot be removed.',
  duplicate: 'This data is already registered.',
  save_failed: 'Failed to save. Try again shortly.',
  unauthenticated: 'Session expired. Sign in again.',
};
const errMsg = (code: string): string => ERRORS[code] ?? 'Could not save. Try again.';

export function OnboardingFlow({ initial, rateItems = [] }: { initial: Carrier; rateItems?: StoredItem[] }) {
  const [carrier, setCarrier] = useState<Carrier>(initial);
  const [step, setStep] = useState(0);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState('');
  // The company step (step 0) registers a "flush before leaving" handler here so that tapping
  // Lanjut SAVES the filled form before advancing — it used to silently discard it (D1).
  const leaveStep0 = useRef<null | (() => Promise<boolean>)>(null);
  const registerLeave = useCallback((fn: (() => Promise<boolean>) | null) => { leaveStep0.current = fn; }, []);
  const [leaving, setLeaving] = useState(false);

  const submitted = carrier.status !== 'draft';

  function reload(next: Carrier) {
    setCarrier(next);
  }

  async function goNext() {
    // Flush step 0's form first; a failed save keeps the user on the step (handler shows the error).
    if (step === 0 && leaveStep0.current) {
      setLeaving(true);
      let ok = false;
      try { ok = await leaveStep0.current(); } finally { setLeaving(false); }
      if (!ok) return;
    }
    setStep(step + 1);
  }

  if (submitted) return <SubmittedView carrier={carrier} />;

  return (
    <>
      <Header />
      <div className="wrap" style={{ maxWidth: 780 }}>
        <Progress step={step} />
        {carrier.rejectionReason && (
          <div className="err" style={{ marginBottom: 16 }}>
            <b>Needs fixing:</b> {carrier.rejectionReason}
          </div>
        )}
        {step === 0 && <CompanyStep carrier={carrier} reload={reload} setMsg={setMsg} registerLeave={registerLeave} />}
        {step === 1 && <FleetStep carrier={carrier} pending={pending} start={start} reload={reload} setMsg={setMsg} />}
        {step === 2 && <HargaStep rateItems={rateItems} trucks={carrier.trucks} />}
        {step === 3 && <DriverStep carrier={carrier} pending={pending} start={start} reload={reload} setMsg={setMsg} />}
        {step === 4 && <ContractStep carrier={carrier} pending={pending} start={start} reload={reload} setMsg={setMsg} />}
        {step === 5 && <ReviewStep carrier={carrier} hasRateCard={rateItems.length > 0} pending={pending} start={start} reload={reload} setMsg={setMsg} setStep={setStep} />}
        {msg && <div className="hint" style={{ marginTop: 14 }}>{msg}</div>}
        <Nav step={step} setStep={setStep} onNext={goNext} nextBusy={leaving} />
      </div>
    </>
  );
}

/* ---------- chrome ---------- */
function Header() {
  return (
    <AppHeader sub="For carriers & logistics" action={<WhoBlock role="carrier" />} />
  );
}
function Progress({ step }: { step: number }) {
  return (
    <div style={{ display: 'flex', gap: 7, alignItems: 'center', margin: '14px 0 22px' }}>
      {STEPS.map((label, i) => (
        <div key={label} style={{ flex: 1, textAlign: 'center' }}>
          <div style={{
            height: 6, borderRadius: 20,
            background: i < step ? 'var(--go)' : i === step ? 'var(--amber)' : 'var(--line-soft)',
          }} />
          <div className="note" style={{ marginTop: 5, fontSize: 10, color: i === step ? 'var(--ink)' : 'var(--faint)' }}>{label}</div>
        </div>
      ))}
    </div>
  );
}
function Nav({ step, setStep, onNext, nextBusy }: { step: number; setStep: (n: number) => void; onNext: () => void; nextBusy: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 22, gap: 12 }}>
      <button className="btn ghost" disabled={step === 0 || nextBusy} onClick={() => setStep(step - 1)}>← Back</button>
      {step < STEPS.length - 1 && <button className="btn" disabled={nextBusy} onClick={onNext}>{nextBusy ? 'Saving...' : 'Next →'}</button>}
    </div>
  );
}

/* ---------- shared field helpers ---------- */
interface StepProps {
  carrier: Carrier;
  pending: boolean;
  start: (cb: () => void) => void;
  reload: (c: Carrier) => void;
  setMsg: (m: string) => void;
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="field"><label>{label}</label>{children}</div>;
}
/** An in-UI replacement for a native confirm() unsaved-changes guard. `guard(proceed)` runs
 *  `proceed` immediately when the form is clean; when dirty it surfaces an inline strip
 *  (`confirmEl`) so the user discards or stays — no jarring OS dialog. Shared by the fleet +
 *  driver steps. */
function useDirtyGuard(isDirty: boolean) {
  const [proceedFn, setProceedFn] = useState<null | (() => void)>(null);
  const guard = useCallback((proceed: () => void) => {
    if (!isDirty) { proceed(); return; }
    setProceedFn(() => proceed);
  }, [isDirty]);
  // Auto-dismiss the strip if the form goes clean out-of-band while it's open (the main
  // "+ Tambah / Simpan" button saves+resets, or the user reverts fields to baseline) — else a
  // stale `proceed` could fire "Buang & lanjut" against a now-clean form.
  useEffect(() => { if (!isDirty) setProceedFn(null); }, [isDirty]);
  const confirmEl = proceedFn ? (
    <div className="err" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
      <span style={{ flex: 1, minWidth: 150 }}>Some fields have not been saved. Discard those changes?</span>
      <button type="button" className="btn ghost sm" style={{ color: 'var(--stop)', borderColor: 'var(--stop)' }}
        onClick={() => { const fn = proceedFn; setProceedFn(null); fn(); }}>Discard &amp; continue</button>
      <button type="button" className="btn ghost sm" onClick={() => setProceedFn(null)}>Stay here</button>
    </div>
  ) : null;
  return { guard, confirmEl };
}

/** The lighter sub-label inside a group (Ukuran bak, Foto unit) — distinct from GroupHead's
 *  bordered group TITLE. Shared so the two uses can't drift (callers spread + add their own margin). */
const subLabelStyle = { fontFamily: 'var(--disp)', fontSize: 13, letterSpacing: '.6px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 600 } as const;

/** A small uppercase group divider used to chunk a long form into digestible sections.
 *  `first` suppresses the top rule/padding when the group sits right under an existing divider. */
function GroupHead({ children, first }: { children: ReactNode; first?: boolean }) {
  return (
    <div style={{ fontFamily: 'var(--disp)', fontSize: 12, letterSpacing: '.8px', textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 700, margin: first ? '2px 0 10px' : '18px 0 10px', paddingTop: first ? 0 : 14, borderTop: first ? undefined : '1px solid var(--line-soft)' }}>
      {children}
    </div>
  );
}

/* ---------- step 1: company ---------- */
function CompanyStep({ carrier, reload, setMsg, registerLeave }:
{ carrier: Carrier; reload: (c: Carrier) => void; setMsg: (m: string) => void; registerLeave: (fn: (() => Promise<boolean>) | null) => void }) {
  const initial = {
    companyName: carrier.companyName ?? '', npwp: carrier.npwp ?? '', nib: carrier.nib ?? '',
    payoutBankName: carrier.payoutBankName ?? '', payoutBankAcctNo: carrier.payoutBankAcctNo ?? '',
    payoutBankAcctName: carrier.payoutBankAcctName ?? '', picName: carrier.picName ?? '', picPhone: carrier.picPhone ?? '',
  };
  const [f, setF] = useState(initial);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  // Register a flush-on-leave handler so Lanjut SAVES before advancing (D1 — no more silent loss).
  // Reads the latest form via a ref; the baseline is the values persisted when this step mounted.
  const fRef = useRef(f); fRef.current = f;
  const baseline = useRef(JSON.stringify(initial)).current;
  useEffect(() => {
    registerLeave(async () => {
      const cur = fRef.current;
      const blank = Object.values(cur).every((v) => !v.trim());
      const dirty = JSON.stringify(cur) !== baseline;
      if (blank || !dirty) return true; // nothing worth saving → just advance
      const r = await saveCompany(cur);
      if (r.ok) { reload({ ...carrier, ...cur }); return true; }
      setMsg(errMsg(r.error));
      return false; // stay on the step so the data isn't lost
    });
    return () => registerLeave(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registerLeave]);

  return (
    <div className="card">
      <div className="eyebrow">Join · step 1</div>
      <h2 className="title">Company information</h2>
      <p className="lede">Legal identity and payment account details. Lintas must verify them before your fleet appears to customers. Press <b>Next</b> and the data saves automatically.</p>
      <Field label="Company name (PT / CV)"><input value={f.companyName} onChange={set('companyName')} placeholder="e.g. CV Karya Trans" /></Field>
      <div className="grid2" style={{ gap: 14 }}>
        <Field label="NPWP"><input value={f.npwp} onChange={set('npwp')} placeholder="15-16 digit" /></Field>
        <Field label="NIB"><input value={f.nib} onChange={set('nib')} placeholder="13 digit" /></Field>
      </div>
      <Field label="Bank name"><input value={f.payoutBankName} onChange={set('payoutBankName')} placeholder="e.g. BCA" /></Field>
      <div className="grid2" style={{ gap: 14 }}>
        <Field label="Account number"><input value={f.payoutBankAcctNo} onChange={set('payoutBankAcctNo')} /></Field>
        <Field label="Account holder name"><input value={f.payoutBankAcctName} onChange={set('payoutBankAcctName')} /></Field>
      </div>
    </div>
  );
}

/* ---------- step 2: fleet ---------- */
const BLANK_TRUCK: FleetFormState = {
  type: TRUCK_TYPE[0], typeCustomName: '', maxTon: '', bakP: '', bakL: '', bakT: '',
  kondisi: 'standar', catatan: '', plate: '',
  stnkValidUntil: '', stnkPhotoRef: '',
  nomorRangka: '', kirNo: '', kirValidUntil: '', enginePhotoRef: '',
  frontPhotoRef: '', leftPhotoRef: '', rightPhotoRef: '', rearPhotoRef: '',
};

/** Convert a saved Truck row back to the fleet form state (symmetric to buildTruckInput). */
function truckToFormState(tr: Truck): FleetFormState {
  return {
    type: tr.type as FleetFormState['type'],
    typeCustomName: tr.typeCustomName ?? '',
    maxTon: tr.maxTon != null ? String(tr.maxTon) : '',
    bakP: tr.bakP != null ? String(tr.bakP) : '',
    bakL: tr.bakL != null ? String(tr.bakL) : '',
    bakT: tr.bakT != null ? String(tr.bakT) : '',
    kondisi: tr.kondisi ?? 'standar',
    catatan: tr.catatan ?? '',
    plate: tr.plate ?? '',
    // *ValidUntil arrives as ISO datetime string ("2027-12-31T00:00:00.000Z") or "YYYY-MM-DD"; slice to date.
    stnkValidUntil: tr.stnkValidUntil ? tr.stnkValidUntil.slice(0, 10) : '',
    stnkPhotoRef: tr.stnkPhotoRef ?? '',
    nomorRangka: tr.nomorRangka ?? '',
    kirNo: tr.kirNo ?? '',
    kirValidUntil: tr.kirValidUntil ? tr.kirValidUntil.slice(0, 10) : '',
    enginePhotoRef: tr.enginePhotoRef ?? '',
    frontPhotoRef: tr.frontPhotoRef ?? '',
    leftPhotoRef: tr.leftPhotoRef ?? '',
    rightPhotoRef: tr.rightPhotoRef ?? '',
    rearPhotoRef: tr.rearPhotoRef ?? '',
  };
}

function FleetStep({ carrier, pending, start, reload, setMsg }: StepProps) {
  const [t, setT] = useState<FleetFormState>(BLANK_TRUCK);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [baseline, setBaseline] = useState<FleetFormState>(BLANK_TRUCK);
  const set = (k: keyof FleetFormState) => (e: { target: { value: string } }) => setT({ ...t, [k]: e.target.value });
  // Capacity is required so no unsourceable (null-maxTon) truck is ever created.
  const canSave = !!t.plate.trim() && parseFloat(t.maxTon) > 0;
  const isDirty = JSON.stringify(t) !== JSON.stringify(baseline);
  // Live count for the collapsible "Foto unit" group header (all 6 required to pass verification).
  const photosDone = [t.enginePhotoRef, t.stnkPhotoRef, t.frontPhotoRef, t.leftPhotoRef, t.rightPhotoRef, t.rearPhotoRef]
    .filter((r) => r && r.trim()).length;

  const { guard, confirmEl } = useDirtyGuard(isDirty);
  function startEdit(tr: Truck) {
    guard(() => {
      const s = truckToFormState(tr);
      setT(s); setBaseline(s); setEditingId(tr.id);
    });
  }
  function cancelEdit() {
    guard(() => { setT(BLANK_TRUCK); setBaseline(BLANK_TRUCK); setEditingId(null); });
  }
  function add() {
    start(async () => {
      const r = await createTruck(buildTruckInput(t));
      if (r.ok) {
        setMsg('Truck added to the list above. Status: waiting for Lintas verification.');
        const fresh = await reloadCarrier();
        if (fresh) reload(fresh);
        setT(BLANK_TRUCK); setBaseline(BLANK_TRUCK);
      } else setMsg(errMsg(r.error));
    });
  }
  function save() {
    start(async () => {
      const r = await editTruck(editingId!, buildTruckInput(t));
      if (r.ok) {
        setMsg('Truck updated. Waiting for re-verification.');
        const fresh = await reloadCarrier();
        if (fresh) reload(fresh);
        setT(BLANK_TRUCK); setBaseline(BLANK_TRUCK); setEditingId(null);
      } else setMsg(errMsg(r.error));
    });
  }
  function remove(id: string) {
    start(async () => {
      await deleteTruck(id);
      if (editingId === id) { setT(BLANK_TRUCK); setBaseline(BLANK_TRUCK); setEditingId(null); }
      const fresh = await reloadCarrier();
      if (fresh) reload(fresh);
    });
  }
  return (
    <div className="card">
      <div className="eyebrow">Join · step 2</div>
      <h2 className="title">Fleet</h2>
      <p className="lede">Add each truck with its capacity and size. Lintas uses this to match cargo. Chassis number and engine photo are used to verify the unit is genuine.</p>
      {confirmEl}
      {carrier.trucks.map((tr) => {
        const left = truckPhotosLeft(tr);
        return (
        <div key={tr.id} className="hint row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span><b>{tr.typeCustomName || tr.type}</b> · max {tr.maxTon ?? '—'} ton · {tr.plate || '(plate?)'}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {itemBadge(tr.verificationStatus)}
              {left > 0
                ? <span className="note" style={{ color: 'var(--stop)' }}>{left} photos incomplete — tap Edit</span>
                : <span className="note">📷 photos complete</span>}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12 }} disabled={pending} onClick={() => startEdit(tr)}>Edit</button>
            <button className="btn ghost" aria-label="Remove truck" style={{ padding: '4px 10px', fontSize: 12 }} disabled={pending} onClick={() => remove(tr.id)}>✕</button>
          </div>
        </div>
        );
      })}
      <div style={{ borderTop: '1px solid var(--line-soft)', margin: '14px 0', paddingTop: 14 }}>
        {editingId && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <b style={{ fontSize: 14 }}>Edit truck data</b>
            <button className="btn ghost" style={{ fontSize: 12, padding: '4px 10px' }} onClick={cancelEdit}>← Cancel</button>
          </div>
        )}

        {/* Group 1 — identity & capacity (the minimum to create a sourceable truck: plate + maxTon). */}
        <GroupHead first>1 · Identity &amp; capacity</GroupHead>
        <div className="grid2" style={{ gap: 14 }}>
          <Field label="Closest truck type">
            <select value={t.type} onChange={set('type')}>{TRUCK_TYPE.map((x) => <option key={x} value={x}>{x}</option>)}</select>
          </Field>
          <Field label="Condition">
            <select value={t.kondisi} onChange={set('kondisi')}><option value="standar">Standard</option><option value="modif">Modified</option></select>
          </Field>
        </div>
        <Field label="Unit name (if modified / custom, optional)"><input value={t.typeCustomName} onChange={set('typeCustomName')} placeholder="e.g. Modified 40ft lowbed trailer" /></Field>
        <div className="grid2" style={{ gap: 14 }}>
          <Field label="Plate number *"><input value={t.plate} onChange={set('plate')} placeholder="KT 8123 XX" /></Field>
          <Field label="Max ton *"><input inputMode="decimal" value={t.maxTon} onChange={(e) => setT({ ...t, maxTon: e.target.value.replace(/[^\d.]/g, '') })} placeholder="e.g. 30" /></Field>
        </div>
        <div style={{ ...subLabelStyle, margin: '2px 0 6px' }}>Bed size (meters, optional)</div>
        <div className="grid3" style={{ gap: 10 }}>
          <Field label="Length"><input inputMode="decimal" value={t.bakP} onChange={(e) => setT({ ...t, bakP: e.target.value.replace(/[^\d.]/g, '') })} placeholder="P" /></Field>
          <Field label="Width"><input inputMode="decimal" value={t.bakL} onChange={(e) => setT({ ...t, bakL: e.target.value.replace(/[^\d.]/g, '') })} placeholder="L" /></Field>
          <Field label="Height"><input inputMode="decimal" value={t.bakT} onChange={(e) => setT({ ...t, bakT: e.target.value.replace(/[^\d.]/g, '') })} placeholder="T" /></Field>
        </div>

        {/* Group 2 — documents & legality. */}
        <GroupHead>2 · Documents &amp; legality</GroupHead>
        <div className="grid2" style={{ gap: 14 }}>
          <Field label="STNK valid until *"><input type="date" value={t.stnkValidUntil} onChange={set('stnkValidUntil')} /></Field>
          <Field label="KIR valid until *"><input type="date" value={t.kirValidUntil} onChange={set('kirValidUntil')} /></Field>
        </div>
        <div className="grid2" style={{ gap: 14 }}>
          <Field label="Chassis number"><input value={t.nomorRangka} onChange={set('nomorRangka')} /></Field>
          <Field label="KIR number"><input value={t.kirNo} onChange={set('kirNo')} /></Field>
        </div>
        <Field label="Note (optional)"><input value={t.catatan} onChange={set('catatan')} placeholder="e.g. tarp available, can carry over-dimensional cargo" /></Field>

        {/* Group 3 — photos: collapsible, with a live x/6 count so the long upload list doesn't
            swamp the form yet its required-ness stays legible (all 6 needed to pass verification). */}
        <details open style={{ borderTop: '1px solid var(--line-soft)', marginTop: 14, paddingTop: 12 }}>
          <summary style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <span style={subLabelStyle}>3 · Unit photos</span>
            <span className="note" style={{ color: photosDone === 6 ? 'var(--go)' : 'var(--stop)' }}>{photosDone}/6 uploaded</span>
          </summary>
          <div style={{ marginTop: 12 }}>
            <UploadStub label="Engine photo *" kind="engine" value={t.enginePhotoRef} onUploaded={(ref) => setT({ ...t, enginePhotoRef: ref })} setMsg={setMsg} />
            <UploadStub label="STNK photo *" kind="stnk" value={t.stnkPhotoRef} onUploaded={(ref) => setT({ ...t, stnkPhotoRef: ref })} setMsg={setMsg} />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <UploadStub label="Front photo *" kind="truck-front" value={t.frontPhotoRef} onUploaded={(ref) => setT({ ...t, frontPhotoRef: ref })} setMsg={setMsg} />
              <UploadStub label="Left photo *" kind="truck-left" value={t.leftPhotoRef} onUploaded={(ref) => setT({ ...t, leftPhotoRef: ref })} setMsg={setMsg} />
              <UploadStub label="Right photo *" kind="truck-right" value={t.rightPhotoRef} onUploaded={(ref) => setT({ ...t, rightPhotoRef: ref })} setMsg={setMsg} />
              <UploadStub label="Rear photo *" kind="truck-rear" value={t.rearPhotoRef} onUploaded={(ref) => setT({ ...t, rearPhotoRef: ref })} setMsg={setMsg} />
            </div>
          </div>
        </details>

        <button className="btn" style={{ marginTop: 16 }} disabled={pending || !canSave} onClick={editingId ? save : add}>
          {pending ? (editingId ? 'Saving...' : 'Adding...') : editingId ? 'Save changes' : '+ Add truck'}
        </button>
        {!canSave && <p className="note" style={{ marginTop: 6 }}>Enter at least plate number and max capacity (ton).</p>}
      </div>
    </div>
  );
}

/* ---------- step 3: harga (pricing) — soft / optional (P2 / D-PRICE-3) ---------- */
function HargaStep({ rateItems, trucks }: { rateItems: StoredItem[]; trucks: { type: string; typeCustomName?: string | null; plate?: string | null }[] }) {
  return (
    <div className="card">
      <div className="eyebrow">Join · step 3</div>
      <h2 className="title">Prices (optional)</h2>
      <p className="lede">
        Enter prices by truck class. Customers see <b>your carrier price</b> when choosing. You can skip this: if empty, customers see &quot;Price pending&quot; and you can set prices later in the dashboard.
      </p>
      <RateCardEditor initialItems={rateItems} trucks={trucks} />
    </div>
  );
}

/* ---------- step 4: drivers ---------- */
const BLANK_DRIVER: DriverFormState = {
  name: '', phone: '', ktpNo: '', ktpPhotoRef: '',
  simType: '', simValidUntil: '', simPhotoRef: '',
  penanggungJawabName: '',
};

function DriverStep({ carrier, pending, start, reload, setMsg }: StepProps) {
  const [d, setD] = useState<DriverFormState>(BLANK_DRIVER);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [baseline, setBaseline] = useState<DriverFormState>(BLANK_DRIVER);
  const set = (k: keyof DriverFormState) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });
  const isDirty = JSON.stringify(d) !== JSON.stringify(baseline);

  const { guard, confirmEl } = useDirtyGuard(isDirty);
  function startEdit(dr: Driver) {
    guard(() => {
      const s: DriverFormState = {
        name: dr.name, phone: dr.phone ?? '',
        ktpNo: dr.ktpNo ?? '', ktpPhotoRef: dr.ktpPhotoRef ?? '',
        simType: dr.simType ?? '',
        simValidUntil: dr.simValidUntil ? dr.simValidUntil.slice(0, 10) : '',
        simPhotoRef: dr.simPhotoRef ?? '',
        penanggungJawabName: dr.penanggungJawabName ?? '',
      };
      setD(s); setBaseline(s); setEditingId(dr.id);
    });
  }
  function cancelEdit() {
    guard(() => { setD(BLANK_DRIVER); setBaseline(BLANK_DRIVER); setEditingId(null); });
  }
  function add() {
    start(async () => {
      const r = await createDriver(buildDriverInput(d));
      if (r.ok) {
        setMsg('Driver added to the list above. Join code and status appear there.');
        const fresh = await reloadCarrier();
        if (fresh) reload(fresh);
        setD(BLANK_DRIVER); setBaseline(BLANK_DRIVER);
      } else setMsg(errMsg(r.error));
    });
  }
  function save() {
    start(async () => {
      const r = await editDriver(editingId!, buildDriverInput(d));
      if (r.ok) {
        setMsg('Driver updated. Waiting for re-verification.');
        const fresh = await reloadCarrier();
        if (fresh) reload(fresh);
        setD(BLANK_DRIVER); setBaseline(BLANK_DRIVER); setEditingId(null);
      } else setMsg(errMsg(r.error));
    });
  }
  function remove(id: string) {
    start(async () => {
      await deleteDriver(id);
      if (editingId === id) { setD(BLANK_DRIVER); setBaseline(BLANK_DRIVER); setEditingId(null); }
      const fresh = await reloadCarrier();
      if (fresh) reload(fresh);
    });
  }
  return (
    <div className="card">
      <div className="eyebrow">Join · step 4</div>
      <h2 className="title">Driver</h2>
      <p className="lede">Each driver has a responsible person who vouches for them. Each driver receives a join code for the no-login app.</p>
      <p className="note" style={{ marginTop: -6, marginBottom: 10 }}>This data is safe and used only for verification and internal coordination. It is not shared with customers.</p>
      {confirmEl}
      {carrier.drivers.map((dr) => (
        <div key={dr.id} className="hint row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span><b>{dr.name}</b> · KTP {dr.ktpNo || '—'} · PJ {dr.penanggungJawabName || '—'}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              {itemBadge(dr.verificationStatus)}
              {dr.joinCode
                ? <span className="pill">Driver code: <b>{dr.joinCode}</b></span>
                : <span className="note">Driver code is created after verification</span>}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn ghost" style={{ padding: '4px 10px', fontSize: 12 }} disabled={pending} onClick={() => startEdit(dr)}>Edit</button>
            <button className="btn ghost" aria-label="Remove driver" style={{ padding: '4px 10px', fontSize: 12 }} disabled={pending} onClick={() => remove(dr.id)}>✕</button>
          </div>
        </div>
      ))}
      <div style={{ borderTop: '1px solid var(--line-soft)', margin: '14px 0', paddingTop: 14 }}>
        {editingId && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <b style={{ fontSize: 14 }}>Edit driver data</b>
            <button className="btn ghost" style={{ fontSize: 12, padding: '4px 10px' }} onClick={cancelEdit}>← Cancel</button>
          </div>
        )}
        <Field label="Driver name"><input value={d.name} onChange={set('name')} placeholder="e.g. Asis Saputra" /></Field>
        <Field label="Driver phone (optional)"><input inputMode="tel" value={d.phone} onChange={set('phone')} placeholder="0812..." /></Field>
        <div className="grid2" style={{ gap: 14 }}>
          <Field label="KTP number"><input value={d.ktpNo} onChange={set('ktpNo')} placeholder="16 digit" /></Field>
          <Field label="SIM"><input value={d.simType} onChange={set('simType')} placeholder="e.g. B2 Umum" /></Field>
        </div>
        <Field label="SIM valid until (optional)"><input type="date" value={d.simValidUntil} onChange={set('simValidUntil')} /></Field>
        <Field label="Driver responsible person"><input value={d.penanggungJawabName} onChange={set('penanggungJawabName')} /></Field>
        <UploadStub label="KTP photo *" kind="ktp" value={d.ktpPhotoRef} onUploaded={(ref) => setD({ ...d, ktpPhotoRef: ref })} setMsg={setMsg} />
        <UploadStub label="SIM photo *" kind="sim" value={d.simPhotoRef} onUploaded={(ref) => setD({ ...d, simPhotoRef: ref })} setMsg={setMsg} />
        <button className="btn" disabled={pending || !d.name} onClick={editingId ? save : add}>
          {pending ? (editingId ? 'Saving...' : 'Adding...') : editingId ? 'Save changes' : '+ Add driver'}
        </button>
      </div>
    </div>
  );
}

/* ---------- step 5: contract ---------- */
function ContractStep({ carrier, pending, start, reload, setMsg }: StepProps) {
  const accepted = !!carrier.termsAcceptedAt;
  function agree() {
    start(async () => {
      const r = await acceptTerms();
      if (!r.ok) { setMsg(errMsg(r.error)); return; }
      const fresh = await reloadCarrier();
      if (fresh) reload(fresh);
    });
  }
  return (
    <div className="card">
      <div className="eyebrow">Join · step 5</div>
      <h2 className="title">Partnership terms</h2>
      <p className="lede">Read the points, check agree, then continue to review.</p>
      <div className="hint" style={{ display: 'block' }}>
        <h4 style={{ margin: '0 0 4px', fontFamily: 'var(--disp)' }}>1. How it works</h4>
        <p style={{ margin: '0 0 12px' }}>Lintas sends customer requests to matching fleet. You receive orders that fit the trucks and rates you registered.</p>

        <h4 style={{ margin: '0 0 4px', fontFamily: 'var(--disp)' }}>2. Payment</h4>
        <p style={{ margin: '0 0 12px' }}>The customer pays a <b>50% deposit upfront and the balance when cargo arrives</b>. Lintas passes payment to you after the customer settles and delivery is confirmed.</p>

        <h4 style={{ margin: '0 0 4px', fontFamily: 'var(--disp)' }}>3. Commission</h4>
        <p style={{ margin: '0 0 12px' }}>Lintas takes an <b>8% commission</b> per completed order. There is no registration fee and no monthly fee.</p>

        <h4 style={{ margin: '0 0 4px', fontFamily: 'var(--disp)' }}>4. Assurance &amp; data</h4>
        <p style={{ margin: '0 0 12px' }}>Company data (PT, NPWP, NIB, bank account), trucks (including <b>chassis number</b> &amp; KIR), and drivers (including <b>responsible person</b>) must be valid. Unilateral cancellation or unexplained delay lowers your fleet score.</p>

        <h4 style={{ margin: '0 0 4px', fontFamily: 'var(--disp)' }}>5. Score &amp; reputation</h4>
        <p style={{ margin: 0 }}>Every completed order contributes to your reliability score. The higher the score, the more often customers see your fleet recommended.</p>
      </div>

      {accepted ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 0' }}>
          <span style={{ color: 'var(--go)', fontWeight: 700, fontSize: 16 }}>✓</span>
          <span style={{ fontSize: 13 }}>You have agreed to the partnership terms.</span>
        </div>
      ) : (
        <label style={{ display: 'flex', gap: 10, padding: '12px 0', cursor: 'pointer', alignItems: 'flex-start' }}>
          <input type="checkbox" onChange={agree} disabled={pending} style={{ marginTop: 2, flexShrink: 0 }} />
          <span style={{ fontSize: 13 }}>
            I, <b>{carrier.companyName}</b>, agree to the partnership terms above and confirm the provided data is correct.
          </span>
        </label>
      )}
    </div>
  );
}

/* ---------- step 6: review + submit ---------- */
function ReviewStep({ carrier, hasRateCard, pending, start, reload, setMsg, setStep }: StepProps & { hasRateCard: boolean; setStep: (n: number) => void }) {
  const readiness: SubmitReadiness = readyToSubmit(
    carrier,
    carrier.trucks.map((t) => ({ ...t, kirValidUntil: t.kirValidUntil })),
    carrier.drivers,
  );
  function submit() {
    start(async () => {
      const r = await submitOnboarding();
      if (r.ok && r.data.submitted) {
        const fresh = await reloadCarrier();
        if (fresh) reload(fresh);
      } else {
        setMsg('Some data is still missing. See the list above.');
      }
    });
  }
  return (
    <div className="card">
      <div className="eyebrow">Join · data review</div>
      <h2 className="title">Review &amp; submit</h2>
      <p className="lede">Check completeness. After submission, Lintas verifies before your fleet appears to customers. Tap any row still marked ✕ to fix it.</p>
      <ReadinessList readiness={readiness} onJump={setStep} />
      {/* Pricing is a SOFT readiness warning (P2 / D-PRICE-3): it does NOT block submit. */}
      {!hasRateCard && (
        <div className="hint" style={{ display: 'block', margin: '0 0 12px' }}>
          <b>⚠ Prices not set.</b> Customers will see &quot;Price pending&quot;. You can still submit now
          and set prices later in the Prices step or dashboard.
        </div>
      )}
      <button className="btn" disabled={pending || !readiness.ok} onClick={submit}>
        {pending ? 'Sending...' : 'Submit for verification →'}
      </button>
      {!readiness.ok && <p className="note" style={{ marginTop: 10 }}>Complete the items above before submitting.</p>}
    </div>
  );
}
/** Steps these checklist rows map to (STEPS index): Perusahaan 0, Armada 1, Driver 3, Kontrak 4. */
function ReadinessList({ readiness, onJump }: { readiness: SubmitReadiness; onJump: (step: number) => void }) {
  const rows: { label: string; ok: boolean; detail?: string; step: number }[] = [
    { label: 'Company data', ok: readiness.company.length === 0, detail: readiness.company.join(', '), step: 0 },
    { label: 'At least 1 truck', ok: readiness.hasFleet, step: 1 },
    { label: 'At least 1 driver', ok: readiness.hasDriver, step: 3 },
    { label: 'Agree to partnership terms', ok: readiness.termsAccepted, step: 4 },
    ...readiness.trucks.map((t) => ({ label: `Truck ${t.label}`, ok: false, detail: t.missing.join(', '), step: 1 })),
    ...readiness.drivers.map((d) => ({ label: `Driver ${d.label}`, ok: false, detail: d.missing.join(', '), step: 3 })),
  ];
  return (
    <div style={{ margin: '6px 0 16px' }}>
      {rows.map((r, i) => (
        // Tap to jump to the owning step to fix it (a low-literacy user shouldn't have to guess
        // that "KTP number" lives in step "Driver"). A ✓ row navigates there too — harmless.
        <button
          key={i}
          type="button"
          onClick={() => onJump(r.step)}
          style={{
            display: 'flex', gap: 10, padding: '7px 0', fontSize: 14, width: '100%', textAlign: 'left',
            background: 'transparent', border: 'none', borderBottom: '1px solid var(--line-soft)',
            cursor: 'pointer', alignItems: 'baseline',
          }}
        >
          <span style={{ color: r.ok ? 'var(--go)' : 'var(--stop)', fontWeight: 700 }}>{r.ok ? '✓' : '✕'}</span>
          <span style={{ flex: 1 }}>{r.label}{r.detail ? <small style={{ color: 'var(--muted)', display: 'block' }}>{r.detail}</small> : null}</span>
          {!r.ok && <span aria-hidden style={{ color: 'var(--muted)' }}>›</span>}
        </button>
      ))}
    </div>
  );
}

/* ---------- submitted state ---------- */
function SubmittedView({ carrier }: { carrier: Carrier }) {
  const verified = carrier.status === 'verified';
  return (
    <>
      <Header />
      <div className="wrap" style={{ maxWidth: 560 }}>
        <div className="card" style={{ textAlign: 'center', marginTop: 40 }}>
          <div className="status-badge lg" style={{ margin: '0 auto 14px', background: verified ? 'var(--go)' : 'var(--steel)' }}>{verified ? '✓' : '◷'}</div>
          <h2 className="title">{verified ? 'Fleet verified' : 'Waiting for Lintas verification'}</h2>
          <p className="lede" style={{ margin: '6px auto 0' }}>
            {verified
              ? 'Your data has been confirmed. Your fleet can now appear to customers.'
              : 'Your data has been submitted. Lintas will check the company, trucks (including chassis numbers), and drivers before your fleet appears to customers.'}
          </p>
        </div>
      </div>
    </>
  );
}

/* ---------- helpers ---------- */
async function reloadCarrier(): Promise<Carrier | null> {
  const { loadMyCarrier } = await import('./actions');
  const r = await loadMyCarrier();
  return r.ok ? (JSON.parse(JSON.stringify(r.data)) as Carrier) : null;
}

function UploadStub({ label, value, kind, onUploaded, setMsg }:
{ label: string; value: string; kind: string; onUploaded: (ref: string) => void; setMsg: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  async function go(file: File) {
    setBusy(true);
    setMsg('Uploading photo...');
    try {
      const { uploadDoc } = await import('./actions');
      const r = await uploadDoc(kind, file.type);
      if (!r.ok) { setMsg('Failed to upload photo.'); setBusy(false); return; }
      if (r.data.presignedUrl) {
        const res = await fetch(r.data.presignedUrl, {
          method: 'PUT', body: file, headers: { 'Content-Type': file.type },
        });
        if (!res.ok) { setMsg('Failed to upload photo to storage.'); setBusy(false); return; }
      }
      onUploaded(r.data.ref);
      setMsg('Photo uploaded.');
    } catch { setMsg('Failed to upload photo.'); }
    setBusy(false);
  }
  return (
    <div className="field">
      <label>{label}</label>
      <input ref={inputRef} type="file" accept="image/*" capture="environment" style={{ display: 'none' }}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) go(f); e.target.value = ''; }} />
      <button type="button" className="btn ghost" style={{ width: '100%' }} disabled={busy}
        onClick={() => inputRef.current?.click()}>
        {value ? '✓ Uploaded' : busy ? 'Uploading...' : '⊕ Upload photo'}
      </button>
    </div>
  );
}
