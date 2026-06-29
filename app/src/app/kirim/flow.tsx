'use client';

import { useState, useTransition, useEffect, type CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { CARGO_MODE, type CargoMode, formatIDR } from '@lintas/types';
import { classForMode, type TruckClassKey } from '@lintas/classifier';
import { WhoBlock } from '@/components/WhoBlock';
import { AppHeader } from '@/components/AppHeader';
import { classify, source, confirmSelection, routeDistance, type OfferRow } from './actions';
import { loadRequirements, suggestedTrucksNeeded } from '@/lib/cargo-requirements';
import type { CargoItemsPayload } from '@/lib/customer-repo';
import { PROVINCES, kabupatenByProv, kabupatenById } from '@/lib/wilayah';
import dynamic from 'next/dynamic';
import type { LatLng } from '@/components/MapPinPicker';

// Leaflet touches `window`, so the pin-picker is loaded client-only (D6).
const MapPinPicker = dynamic(() => import('@/components/MapPinPicker'), {
  ssr: false,
  loading: () => <div style={{ height: 220, borderRadius: 11, border: '1px solid var(--line)', background: 'var(--surface-2)' }} />,
});
const FALLBACK_CENTER: LatLng = { lat: -1.27, lng: 116.83 }; // Balikpapan-ish (Kalimantan)

/** Per-item unit cargo (the design's cargo rows). Strings while editing; parsed on submit. */
type CargoItem = { nama: string; jenis: string; qty: string; weightKg: string; p: string; l: string; t: string; ukur: 'berat' | 'dimensi' };
const JENIS_OPTS = ['Unit', 'Set', 'Piece', 'Pallet', 'Container'] as const;
const BLANK_ITEM: CargoItem = { nama: '', jenis: 'Unit', qty: '1', weightKg: '', p: '', l: '', t: '', ukur: 'berat' };
const NUM_ITEM_KEYS = new Set(['qty', 'weightKg', 'p', 'l', 't']); // nama / jenis / ukur stay as string
/** Approximate size buckets for "Tidak tahu ukurannya?" (dimensi mode, in cm). */
const SIZE_BUCKETS: Record<'kecil' | 'sedang' | 'besar', { p: string; l: string; t: string }> = {
  kecil:  { p: '60',  l: '40',  t: '40'  },
  sedang: { p: '120', l: '80',  t: '80'  },
  besar:  { p: '200', l: '150', t: '120' },
};
// Inline "link" button (the dimensi↔berat measure escapes in the cargo step, B2).
const linkBtnStyle: CSSProperties = { background: 'none', border: 'none', color: 'var(--amber)', cursor: 'pointer', padding: 0, font: 'inherit', textDecoration: 'underline' };
// Per-mode measure fields (the design's MODE_DEF): P/L/T matters only for `unit`; the other
// modes use tonnage/volume/length. `req` fields gate "Cari armada".
const MEASURE_FIELDS: Record<Exclude<CargoMode, 'unit'>, { key: string; label: string; req: boolean; unit?: string[] }[]> = {
  berat: [{ key: 'beratTon', label: 'Total weight (ton)', req: true }, { key: 'beratKoli', label: 'Package / sack count', req: false }],
  volume: [{ key: 'volVal', label: 'Total volume', req: true, unit: ['m³', 'liter'] }, { key: 'volBerat', label: 'Estimated weight (ton)', req: false }],
  panjang: [{ key: 'panjangM', label: 'Length per piece (m)', req: true }, { key: 'panjangQty', label: 'Number of pieces', req: true }, { key: 'panjangBerat', label: 'Total weight (ton)', req: false }],
  curah: [{ key: 'bulkTon', label: 'Total tonnage (ton)', req: true }, { key: 'bulkVol', label: 'Volume (m³)', req: false }],
};

const CLASS_LABEL: Record<TruckClassKey, string> = {
  lowbed: 'Lowbed / multi-axle trailer', trailer_panjang: 'Long trailer', tronton: 'Tronton',
  tronton_dump: 'Tronton dump', dump_truck: 'Dump truck', fuso: 'Fuso', pickup: 'Pickup',
  flatbed: 'Flatbed', tangki: 'Tanker truck',
};
const MODE_LABEL: Record<CargoMode, string> = {
  unit: 'Unit', berat: 'Weight', volume: 'Volume', panjang: 'Length', curah: 'Bulk',
};
const STEPS = ['Route', 'Cargo', 'Sourcing', 'Choose'] as const;

// Client-side haversine × 1.4 road-factor estimate (same factor as the maps stub).
function haversineKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinH = (x: number) => Math.sin(x / 2);
  const a2 = sinH(dLat) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinH(dLng) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a2), Math.sqrt(1 - a2)) * 1.4);
}
// Inline ETA hint — same ceil/250 max as server `estimateEtaDays`; min uses ceil/450 to match.
function roughEtaDays(km: number): { min: number; max: number } {
  const min = Math.max(1, Math.ceil(km / 450));
  const max = Math.max(min + 1, Math.ceil(km / 250) + 1);
  return { min, max };
}
// Pin WITA so server-render and client-hydration agree (same pattern as fmtTime in status.tsx).
function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { timeZone: 'Asia/Makassar', day: 'numeric', month: 'short', year: 'numeric' });
}

export function KirimFlow() {
  const router = useRouter();
  const [step, setStep] = useState(0);
  // Step 0 is split into 3 progressive-disclosure sub-stages (B1): route → pickup map → dropoff map.
  const [routeStage, setRouteStage] = useState<'rute' | 'jemput' | 'antar'>('rute');
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState('');
  // Gates the per-field red-outline + data-invalid UX; set on a failed goSourcing(), cleared on success.
  const [showErrors, setShowErrors] = useState(false);

  // route — cascading Provinsi → Kabupaten/Kota → Kecamatan (optional, free-text) (K3)
  const [originProv, setOriginProv] = useState(PROVINCES[0] ?? '');
  const [originKabId, setOriginKabId] = useState(() => kabupatenByProv(PROVINCES[0] ?? '')[0]?.id ?? '');
  const [originKec, setOriginKec] = useState('');
  const [destProv, setDectProv] = useState(PROVINCES[0] ?? '');
  const [destKabId, setDectKabId] = useState(
    () => kabupatenByProv(PROVINCES[0] ?? '')[1]?.id ?? kabupatenByProv(PROVINCES[0] ?? '')[0]?.id ?? '',
  );
  const [destKec, setDectKec] = useState('');
  const [distanceKm, setDistanceKm] = useState<number | null>(null);
  const [shipDate, setShipDate] = useState('');

  // precise pickup / drop-off (optional): a map pin + a landmark note.
  const [pickupPin, setPickupPin] = useState<{ lat: number; lng: number } | null>(null);
  const [pickupNote, setPickupNote] = useState('');
  const [dropoffPin, setDropoffPin] = useState<{ lat: number; lng: number } | null>(null);
  const [dropoffNote, setDropoffNote] = useState('');
  const [pinMsg, setPinMsg] = useState('');

  function pinLocation(which: 'pickup' | 'dropoff') {
    if (typeof navigator === 'undefined' || !navigator.geolocation) { setPinMsg('This device cannot get your location. Add a landmark or address instead.'); return; }
    setPinMsg('Getting location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const pin = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (which === 'pickup') setPickupPin(pin); else setDropoffPin(pin);
        setPinMsg(which === 'pickup' ? 'Pickup point saved ✓' : 'Drop-off point saved ✓');
      },
      () => setPinMsg('Failed to get location. Add a landmark or address below instead.'),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 },
    );
  }

  // cargo
  const [cargoDesc, setCargoDecc] = useState('');
  const [mode, setMode] = useState<CargoMode>('unit');
  const [cls, setCls] = useState<TruckClassKey>('tronton');
  const [classifiedFor, setClassifiedFor] = useState(''); // trimmed cargoDesc that mode/cls currently reflect
  const [items, setItems] = useState<CargoItem[]>([{ ...BLANK_ITEM }]);
  const [item0NameDirty, setItem0NameDirty] = useState(false); // user edited item[0].nama → stop the cargoDesc mirror (1.4)
  const [measures, setMeasures] = useState<Record<string, string>>({ volUnit: 'm³' });
  const [trucksNeeded, setTrucksNeeded] = useState('1');

  const [trucksTouched, setTrucksTouched] = useState(false);

  // sourcing
  const [offers, setOffers] = useState<OfferRow[]>([]);
  const [chosen, setChosen] = useState<OfferRow | null>(null);

  const num = (s: string | undefined) => parseFloat(s ?? '') || 0;
  const setItem = <K extends keyof CargoItem>(i: number, k: K, v: CargoItem[K]) => {
    // A manual edit to the first item's name stops the cargoDesc→name mirror (Wave 1.4).
    if (i === 0 && k === 'nama') setItem0NameDirty(true);
    setItems(items.map((it, j) => (j === i ? { ...it, [k]: NUM_ITEM_KEYS.has(k) ? (v as string).replace(/[^\d.]/g, '') : v } as CargoItem : it)));
  };
  const setMeasure = (k: string, v: string) => setMeasures({ ...measures, [k]: k === 'volUnit' ? v : v.replace(/[^\d.]/g, '') });

  // weightTon is DERIVED from the per-mode cargo — sourcing filters maxTon >= weightTon.
  function derivedWeightTon(): number {
    if (mode === 'unit') return items.reduce((s, it) => s + num(it.qty) * num(it.weightKg), 0) / 1000;
    const k = { berat: 'beratTon', volume: 'volBerat', panjang: 'panjangBerat', curah: 'bulkTon' }[mode];
    return num(measures[k]);
  }
  function weightLabel(): string {
    const w = derivedWeightTon();
    return w > 0 ? `${w.toLocaleString('en-US', { maximumFractionDigits: 1 })} ton` : 'Weight not specified';
  }
  function volumeLabelM3(): string | null {
    if (mode === 'unit') {
      const v = items.reduce((s, it) => s + (num(it.qty) * num(it.p) * num(it.l) * num(it.t)) / 1e6, 0);
      return v > 0 ? `${v.toLocaleString('en-US', { maximumFractionDigits: 2 })} m³` : null;
    }
    if (mode === 'volume') {
      const v = num(measures.volVal);
      const u = measures.volUnit ?? 'm³';
      return v > 0 ? `${v.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${u}` : null;
    }
    return null;
  }
  function koliLabel(): string | null {
    if (mode !== 'unit') return null;
    const total = items.reduce((s, it) => s + num(it.qty), 0);
    return total > 0 ? `${Math.round(total)} unit` : null;
  }
  function cargoValid(): boolean {
    if (mode === 'unit') return items.length > 0 && items.every((it) => {
      if (num(it.qty) <= 0) return false;
      if (it.ukur === 'berat') return num(it.weightKg) > 0;
      return num(it.p) > 0 && num(it.l) > 0 && num(it.t) > 0;
    });
    return MEASURE_FIELDS[mode].filter((f) => f.req).every((f) => num(measures[f.key]) > 0);
  }
  function cargoPayload(): CargoItemsPayload {
    if (mode === 'unit') return { mode: 'unit', items: items.map((it) => ({ nama: it.nama || undefined, jenis: it.jenis, ukur: it.ukur, qty: num(it.qty), weightKg: num(it.weightKg), p: num(it.p), l: num(it.l), t: num(it.t) })) };
    const ms: Record<string, number | string> = {};
    for (const f of MEASURE_FIELDS[mode]) ms[f.key] = num(measures[f.key]);
    if (mode === 'volume') ms.volUnit = measures.volUnit ?? 'm³';
    return { mode, measures: ms };
  }

  const originKab = kabupatenById(originKabId);
  const destKab = kabupatenById(destKabId);
  const originCenter: LatLng = originKab ? { lat: originKab.lat, lng: originKab.lng } : FALLBACK_CENTER;
  const destCenter: LatLng = destKab ? { lat: destKab.lat, lng: destKab.lng } : FALLBACK_CENTER;

  // B1: route stage → pickup stage. Compute the real road distance here (the natural point once both
  // kab are chosen); the later sub-stages just collect map pins. OSRM-backed with a haversine fallback.
  function goToJemput() {
    if (!originKab || !destKab || originKabId === destKabId) return;
    start(async () => {
      const r = await routeDistance(originKabId, destKabId);
      const km = r.ok ? r.data.distanceKm : haversineKm(originCenter, destCenter);
      setDistanceKm(km);
      setRouteStage('jemput');
      setMsg('');
    });
  }
  // The truck class is AI-owned. Re-classify shortly after the cargo name settles so the chip
  // reflects the CURRENT text, never a stale default (debounced to avoid hitting the server on
  // every keystroke). `classifiedFor` = which text the current mode/cls reflect.
  useEffect(() => {
    const desc = cargoDesc.trim();
    if (!desc || desc === classifiedFor) return;
    let cancelled = false;
    const id = setTimeout(async () => {
      const r = await classify(desc);
      if (cancelled || !r.ok) return;
      setMode(r.data.mode); setCls(r.data.suggestedClass); setClassifiedFor(desc);
    }, 450);
    return () => { cancelled = true; clearTimeout(id); };
  }, [cargoDesc, classifiedFor]);
  // Prefill the FIRST item's name from the top "Nama barang" field so the common single-item
  // case isn't typed twice (Wave 1.4). Mirrors cargoDesc into items[0].nama until the user
  // edits that field (item0NameDirty, set in setItem); a user edit then wins. Single-item only.
  useEffect(() => {
    if (item0NameDirty) return;
    const d = cargoDesc.trim();
    setItems((prev) => (prev.length === 1 && prev[0]!.nama !== d ? [{ ...prev[0]!, nama: d }] : prev));
  }, [cargoDesc, item0NameDirty]);
  // Rebook prefill (D3): a settled order's "Ship lagi rute ini" links here with ?o=&d=&cargo=.
  // Read once on mount via window.location.search (avoids the useSearchParams CSR bail-out).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const cargo = q.get('cargo'), o = q.get('o'), d = q.get('d');
    if (cargo) setCargoDecc(cargo);
    const ok = o ? kabupatenById(o) : undefined;
    if (ok) { setOriginProv(ok.prov); setOriginKabId(ok.id); }
    const dk = d ? kabupatenById(d) : undefined;
    if (dk) { setDectProv(dk.prov); setDectKabId(dk.id); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The customer corrects the auto-detected MODE; the truck class re-derives from it.
  function correctMode(m: CargoMode) { setMode(m); setCls(classForMode(m, cargoDesc)); }
  function goSourcing() {
    if (!cargoValid()) {
      setShowErrors(true);
      setMsg('Complete the cargo details first. Required fields are marked in red.');
      setTimeout(() => document.querySelector('[data-invalid]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 100);
      return;
    }
    const reqs = loadRequirements(cargoPayload());  // K5: snapshot cargo requirements before async
    start(async () => {
      let useCls = cls;
      const desc = cargoDesc.trim();
      if (desc && desc !== classifiedFor) {
        const c = await classify(desc);
        if (c.ok) { setMode(c.data.mode); setCls(c.data.suggestedClass); setClassifiedFor(desc); useCls = c.data.suggestedClass; }
      }
      // K2: AI-suggested truck count from class-typical capacities; user override always respected.
      const aiN = suggestedTrucksNeeded(reqs, useCls);
      const userN = Math.max(1, parseInt(trucksNeeded, 10) || 1);
      const n = trucksTouched ? userN : Math.max(aiN, 1);
      if (!trucksTouched) setTrucksNeeded(String(n));
      const r = await source(useCls, derivedWeightTon(), distanceKm ?? 0, n, reqs.volumeM3, reqs.maxPieceLengthM, originKabId, destKabId);
      if (r.ok) { setOffers(r.data.offers); setChosen(null); setStep(2); setMsg(''); setShowErrors(false); }
      else setMsg(`Failed sourcing: ${r.error}`);
    });
  }
  function choose(o: OfferRow) { setChosen(o); setStep(3); }
  function confirm() {
    if (!chosen || !originKab || !destKab) return;
    const n = Math.max(1, parseInt(trucksNeeded, 10) || 1);
    start(async () => {
      const r = await confirmSelection({
        origin: { prov: originKab.prov, kab: originKab.kab, kota: originKab.kota, kec: originKec.trim() || null, lat: originKab.lat, lng: originKab.lng },
        dest:   { prov: destKab.prov,   kab: destKab.kab,   kota: destKab.kota,   kec: destKec.trim()   || null, lat: destKab.lat,   lng: destKab.lng   },
        originKabId, destKabId,
        routeType: 'land', distanceKm: distanceKm ?? 0,
        cargoDesc, cargoMode: mode, truckClass: cls, weightTon: derivedWeightTon(),
        cargoItems: cargoPayload(), trucksNeeded: n,
        chosenCarrierId: chosen.carrierId,
        allInPriceIDR: (chosen.priceIDR ?? 0) * n, // display-only; server re-resolves the binding price
        shipDateISO: shipDate || undefined,
        pickup: { lat: pickupPin?.lat ?? null, lng: pickupPin?.lng ?? null, note: pickupNote },
        dropoff: { lat: dropoffPin?.lat ?? null, lng: dropoffPin?.lng ?? null, note: dropoffNote },
      });
      if (r.ok) router.push(`/kirim/${r.data.orderId}`);
      else if (r.error === 'truck_unavailable' || r.error === 'truck_not_available' || r.error === 'carrier_unavailable') {
        setMsg('This unit was just taken by another order. Choose a different carrier.');
        setStep(2);
      } else setMsg(`Failed: ${r.error}`);
    });
  }

  const today = new Date().toISOString().slice(0, 10);
  // Live haversine estimate on the route step (no server call needed; the server resolves the
  // binding distance when the user taps "Lanjut: barang →").
  const estKm = (originKab && destKab && originKabId !== destKabId) ? haversineKm(originCenter, destCenter) : 0;
  const routeEta = estKm > 0 ? roughEtaDays(estKm) : null;

  // K2 / K5: AI-suggested truck count from class-typical capacities (pilot-tunable, 1.10 family).
  const aiSuggestedN = cargoValid() ? suggestedTrucksNeeded(loadRequirements(cargoPayload()), cls) : 1;

  // Per-field invalid helpers (gated on showErrors so fields don't go red before the user tries).
  const itemInvalid = (it: CargoItem) => {
    if (!showErrors) return false;
    if (num(it.qty) <= 0) return true;
    if (it.ukur === 'berat') return num(it.weightKg) <= 0;
    return num(it.p) <= 0 || num(it.l) <= 0 || num(it.t) <= 0;
  };
  const measureInvalid = (key: string) => showErrors && num(measures[key]) <= 0;
  const invalidInputStyle = { outline: '2px solid var(--stop)', outlineOffset: 2 } as const;

  return (
    <>
      <Header />
      <div className="wrap" style={{ maxWidth: 780 }}>
        <Progress step={step} />

        {step === 0 && (
          <div className="card">
            <div className="eyebrow">Step 1 · {routeStage === 'rute' ? '1/3 Route' : routeStage === 'jemput' ? '2/3 Pickup point' : '3/3 Drop-off point'}</div>

            {/* Stage 1 — kota → kota + estimate (B1). Kecamatan moved to the optional expander in stage 3. */}
            {routeStage === 'rute' && (
              <>
                <h2 className="title">Where are you shipping?</h2>
                <p className="lede">Choose the origin and destination cities. Lintas estimates the route distance.</p>
                <div className="grid2">
                  <div className="field"><label>Origin province</label>
                    <select value={originProv} onChange={(e) => { setOriginProv(e.target.value); setOriginKabId(kabupatenByProv(e.target.value)[0]?.id ?? ''); }}>
                      {PROVINCES.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </div>
                  <div className="field"><label>Destination province</label>
                    <select value={destProv} onChange={(e) => { setDectProv(e.target.value); setDectKabId(kabupatenByProv(e.target.value)[0]?.id ?? ''); }}>
                      {PROVINCES.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </div>
                </div>
                <div className="grid2">
                  <div className="field"><label>Origin city / regency</label>
                    <select value={originKabId} onChange={(e) => setOriginKabId(e.target.value)}>
                      {kabupatenByProv(originProv).map((k) => <option key={k.id} value={k.id}>{k.kab}</option>)}
                    </select>
                  </div>
                  <div className="field"><label>Destination city / regency</label>
                    <select value={destKabId} onChange={(e) => setDectKabId(e.target.value)}>
                      {kabupatenByProv(destProv).map((k) => <option key={k.id} value={k.id}>{k.kab}</option>)}
                    </select>
                  </div>
                </div>
                {routeEta && (
                  <div className="hint" style={{ marginBottom: 14, fontSize: 13.5 }}>
                    📏 Estimated distance: <b>±{estKm} km</b> · estimated arrival: <b>±{routeEta.min}-{routeEta.max} days</b>
                  </div>
                )}
                <button className="btn" disabled={pending || !originKabId || !destKabId || originKabId === destKabId} onClick={goToJemput}>
                  {pending ? 'Calculating route...' : 'Next →'}
                </button>
                {originKabId && destKabId && originKabId === destKabId && <p className="note" style={{ marginTop: 8 }}>Origin and destination cannot be the same.</p>}
              </>
            )}

            {/* Stage 2 — pickup map alone, landmark-forward (B1). */}
            {routeStage === 'jemput' && (
              <>
                <h2 className="title">Where should the driver pick up?</h2>
                <p className="lede">Move the map to the exact pickup point so the driver reaches the right gate. Optional.</p>
                <MapPinPicker value={pickupPin} onChange={(p) => setPickupPin(p)} center={originCenter} onUseAddress={(text) => setPickupNote(text)} searchCollapsed />
                <div style={{ marginTop: 6 }}>
                  <button type="button" className="btn ghost" style={{ padding: '6px 12px', fontSize: 12 }} onClick={() => pinLocation('pickup')}>📍 Use my phone location</button>
                </div>
                <input style={{ marginTop: 8 }} value={pickupNote} onChange={(e) => setPickupNote(e.target.value)} placeholder="Pickup landmark, e.g. Warehouse B, next to the gas station (optional)" />
                {pinMsg && <p className="note" style={{ marginTop: 6 }}>{pinMsg}</p>}
                <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
                  <button className="btn ghost" onClick={() => setRouteStage('rute')}>← Route</button>
                  <button className="btn" onClick={() => setRouteStage('antar')}>Looks right →</button>
                </div>
              </>
            )}

            {/* Stage 3 — dropoff map + ship date + the optional detail (kecamatan) expander (B1). */}
            {routeStage === 'antar' && (
              <>
                <h2 className="title">Where exactly is the drop-off?</h2>
                <p className="lede">Move the map to the destination point, then add a shipping date if needed. Optional.</p>
                <MapPinPicker value={dropoffPin} onChange={(p) => setDropoffPin(p)} center={destCenter} onUseAddress={(text) => setDropoffNote(text)} searchCollapsed />
                <div style={{ marginTop: 6 }}>
                  <button type="button" className="btn ghost" style={{ padding: '6px 12px', fontSize: 12 }} onClick={() => pinLocation('dropoff')}>📍 Use my phone location</button>
                </div>
                <input style={{ marginTop: 8 }} value={dropoffNote} onChange={(e) => setDropoffNote(e.target.value)} placeholder="Drop-off landmark (optional)" />
                <div className="field" style={{ marginTop: 12 }}><label>Shipping date (optional)</label>
                  <input type="date" value={shipDate} min={today} onChange={(e) => setShipDate(e.target.value)} />
                </div>
                <details style={{ marginTop: 4 }}>
                  <summary style={{ cursor: 'pointer', fontSize: 13, color: 'var(--muted)' }}>+ More address detail (optional)</summary>
                  <div className="grid2" style={{ marginTop: 10 }}>
                    <div className="field"><label>Origin district</label>
                      <input value={originKec} onChange={(e) => setOriginKec(e.target.value)} placeholder="cth. Balikpapan Utara" />
                    </div>
                    <div className="field"><label>Destination district</label>
                      <input value={destKec} onChange={(e) => setDectKec(e.target.value)} placeholder="cth. Loa Janan" />
                    </div>
                  </div>
                </details>
                {pinMsg && <p className="note" style={{ marginTop: 6 }}>{pinMsg}</p>}
                <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
                  <button className="btn ghost" onClick={() => setRouteStage('jemput')}>← Pickup</button>
                  <button className="btn" disabled={pending} onClick={() => setStep(1)}>Continue: cargo →</button>
                </div>
              </>
            )}
          </div>
        )}

        {step === 1 && (
          <div className="card">
            <div className="eyebrow">Step 2</div>
            <h2 className="title">What are you moving?</h2>
            <p className="lede">Enter the cargo name. Lintas identifies the load type and the fleet class you need.</p>
            <div className="field"><label>Cargo name / type</label>
              <input value={cargoDesc} onChange={(e) => setCargoDecc(e.target.value)}
                placeholder="e.g. Excavator, genset, sand, coal, steel pipe..." />
            </div>
            {cargoDesc.trim() && (classifiedFor === cargoDesc.trim() ? (
              <div className="hint" style={{ display: 'block', marginBottom: 14 }}>
                {/* Outcome language (B2): name the customer's item + the practical result (which truck),
                    not the internal mode classification ("muatan Unit"). */}
                <div style={{ fontSize: 13.5 }}>
                  ✓ Lintas recognized: <b>{cargoDesc.trim()}</b> · matching fleet: <b>{CLASS_LABEL[cls]}</b>
                </div>
                <label className="note" style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
                  Not right? Correct the load type:
                  <select value={mode} onChange={(e) => correctMode(e.target.value as CargoMode)} style={{ width: 'auto' }}>
                    {CARGO_MODE.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
                  </select>
                </label>
              </div>
            ) : (
              <div className="hint" style={{ display: 'block', marginBottom: 14 }}>
                <div className="note" style={{ fontSize: 13.5 }}>Recognizing load type...</div>
              </div>
            ))}
            {mode === 'unit' ? (
              <div style={{ marginBottom: 4 }}>
                <label className="note" style={{ display: 'block', fontSize: 11, letterSpacing: 1, textTransform: 'uppercase', color: 'var(--muted)', fontWeight: 600, marginBottom: 6 }}>Cargo details</label>
                {items.map((it, i) => {
                  const inv = itemInvalid(it);
                  const weightMissing = showErrors && it.ukur === 'berat' && num(it.weightKg) <= 0;
                  const dimMissing = (k: 'p' | 'l' | 't') => showErrors && it.ukur === 'dimensi' && num(it[k]) <= 0;
                  return (
                    <div key={i}
                      data-invalid={inv ? '' : undefined}
                      style={{ border: `1px solid ${inv ? 'var(--stop)' : 'var(--line-soft)'}`, borderRadius: 10, padding: '12px 14px', marginBottom: 8 }}>
                      {/* Header: number badge (row identity) + Nama + Jumlah + Delete */}
                      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginBottom: 10 }}>
                        <span aria-hidden style={{ flexShrink: 0, width: 26, height: 26, borderRadius: '50%', background: 'var(--amber-soft, #f7ddd0)', color: 'var(--amber)', fontWeight: 700, fontSize: 13, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 3 }}>{i + 1}</span>
                        <div className="field" style={{ margin: 0, flex: 1 }}><label>Cargo name</label>
                          <input value={it.nama} onChange={(e) => setItem(i, 'nama', e.target.value)} placeholder="e.g. Steel pipe, genset" />
                        </div>
                        <div className="field" style={{ margin: 0 }}><label>Quantity</label>
                          <input inputMode="numeric" value={it.qty} onChange={(e) => setItem(i, 'qty', e.target.value)}
                            style={{ width: 64, ...(showErrors && num(it.qty) <= 0 ? invalidInputStyle : {}) }} />
                        </div>
                        {items.length > 1 &&
                          <button className="btn ghost" aria-label="Remove cargo" style={{ padding: '8px 10px', marginBottom: 2 }} onClick={() => setItems(items.filter((_, j) => j !== i))}>✕</button>}
                      </div>

                      {it.ukur === 'berat' ? (
                        /* Default: weight is the primary required measure; dimensions collapse under an
                           optional expander (B2). Volume-governed cargo escapes to the dimensi path below. */
                        <>
                          <div className="field" style={{ margin: '0 0 4px' }}><label>Weight per unit (kg) *</label>
                            <input inputMode="decimal" value={it.weightKg} onChange={(e) => setItem(i, 'weightKg', e.target.value)}
                              style={weightMissing ? invalidInputStyle : undefined} placeholder="e.g. 1500" />
                          </div>
                          {weightMissing && <p className="note" style={{ color: 'var(--stop)', margin: '0 0 6px' }}>Enter cargo weight to continue.</p>}
                          <details style={{ marginTop: 4 }}>
                            <summary style={{ cursor: 'pointer', fontSize: 13, color: 'var(--muted)' }}>+ Size &amp; details (optional)</summary>
                            <div style={{ marginTop: 10 }}>
                              <div className="field" style={{ margin: '0 0 8px', maxWidth: 220 }}><label>Packaging type</label>
                                <select value={it.jenis} onChange={(e) => setItem(i, 'jenis', e.target.value)}>
                                  {JENIS_OPTS.map((o) => <option key={o} value={o}>{o}</option>)}
                                </select>
                              </div>
                              <div className="grid3" style={{ gap: 8 }}>
                                <div className="field" style={{ margin: 0 }}><label>Length (cm)</label>
                                  <input inputMode="decimal" value={it.p} onChange={(e) => setItem(i, 'p', e.target.value)} placeholder="—" />
                                </div>
                                <div className="field" style={{ margin: 0 }}><label>Width (cm)</label>
                                  <input inputMode="decimal" value={it.l} onChange={(e) => setItem(i, 'l', e.target.value)} placeholder="—" />
                                </div>
                                <div className="field" style={{ margin: 0 }}><label>Height (cm)</label>
                                  <input inputMode="decimal" value={it.t} onChange={(e) => setItem(i, 't', e.target.value)} placeholder="—" />
                                </div>
                              </div>
                              <p className="note" style={{ marginTop: 8 }}>Large but lightweight cargo where volume matters?{' '}
                                <button type="button" onClick={() => setItem(i, 'ukur', 'dimensi')} style={linkBtnStyle}>Measure by dimensions</button>
                              </p>
                            </div>
                          </details>
                        </>
                      ) : (
                        /* Volume-governed cargo: dimensions are the required measure (keeps bak-fit/length
                           matching working); weight + jenis collapse as optional. */
                        <>
                          <div className="grid3" style={{ gap: 8 }}>
                            <div className="field" style={{ margin: 0 }}><label>Length (cm) *</label>
                              <input inputMode="decimal" value={it.p} onChange={(e) => setItem(i, 'p', e.target.value)}
                                style={dimMissing('p') ? invalidInputStyle : undefined} placeholder="required" />
                            </div>
                            <div className="field" style={{ margin: 0 }}><label>Width (cm) *</label>
                              <input inputMode="decimal" value={it.l} onChange={(e) => setItem(i, 'l', e.target.value)}
                                style={dimMissing('l') ? invalidInputStyle : undefined} placeholder="required" />
                            </div>
                            <div className="field" style={{ margin: 0 }}><label>Height (cm) *</label>
                              <input inputMode="decimal" value={it.t} onChange={(e) => setItem(i, 't', e.target.value)}
                                style={dimMissing('t') ? invalidInputStyle : undefined} placeholder="required" />
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0', flexWrap: 'wrap' }}>
                            <span className="note" style={{ fontSize: 12 }}>Not sure about the size?</span>
                            {(['kecil', 'sedang', 'besar'] as const).map((key) => (
                              <button key={key} type="button" className="btn ghost"
                                style={{ padding: '4px 12px', fontSize: 12 }}
                                onClick={() => setItems(items.map((x, j) => j === i ? { ...x, ...SIZE_BUCKETS[key] } : x))}>
                                {key === 'kecil' ? 'Small' : key === 'sedang' ? 'Medium' : 'Large'}
                              </button>
                            ))}
                          </div>
                          <details>
                            <summary style={{ cursor: 'pointer', fontSize: 13, color: 'var(--muted)' }}>+ Weight &amp; type (optional)</summary>
                            <div style={{ marginTop: 10, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                              <div className="field" style={{ margin: 0, maxWidth: 170 }}><label>Weight per unit (kg)</label>
                                <input inputMode="decimal" value={it.weightKg} onChange={(e) => setItem(i, 'weightKg', e.target.value)} placeholder="—" />
                              </div>
                              <div className="field" style={{ margin: 0, maxWidth: 170 }}><label>Packaging type</label>
                                <select value={it.jenis} onChange={(e) => setItem(i, 'jenis', e.target.value)}>
                                  {JENIS_OPTS.map((o) => <option key={o} value={o}>{o}</option>)}
                                </select>
                              </div>
                            </div>
                          </details>
                          <p className="note" style={{ marginTop: 8 }}>
                            <button type="button" onClick={() => setItem(i, 'ukur', 'berat')} style={linkBtnStyle}>← Measure by weight only</button>
                          </p>
                        </>
                      )}
                    </div>
                  );
                })}
                <button className="btn ghost" style={{ fontSize: 13, padding: '8px 14px' }} onClick={() => setItems([...items, { ...BLANK_ITEM }])}>+ Add cargo row</button>
              </div>
            ) : (
              <div className="grid2" style={{ gap: 14 }}>
                {MEASURE_FIELDS[mode].map((f) => (
                  <div key={f.key} className="field"
                    data-invalid={f.req && measureInvalid(f.key) ? '' : undefined}>
                    <label>{f.label}{f.req ? ' *' : ''}</label>
                    {f.unit ? (
                      <div style={{ display: 'flex', gap: 8 }}>
                        <input inputMode="decimal"
                          style={{ flex: 1, ...(f.req && measureInvalid(f.key) ? invalidInputStyle : {}) }}
                          value={measures[f.key] ?? ''} onChange={(e) => setMeasure(f.key, e.target.value)}
                          placeholder={f.req ? 'required' : 'optional'} />
                        <select style={{ width: 92 }} value={measures.volUnit ?? 'm³'} onChange={(e) => setMeasure('volUnit', e.target.value)}>
                          {f.unit.map((u) => <option key={u} value={u}>{u}</option>)}
                        </select>
                      </div>
                    ) : (
                      <input inputMode="decimal"
                        style={f.req && measureInvalid(f.key) ? invalidInputStyle : undefined}
                        value={measures[f.key] ?? ''} onChange={(e) => setMeasure(f.key, e.target.value)}
                        placeholder={f.req ? 'required' : 'optional'} />
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Cargo totals summary panel */}
            {(derivedWeightTon() > 0 || volumeLabelM3() || koliLabel()) && (
              <div className="hint row" style={{ marginTop: 12, marginBottom: 4, gap: 12, flexWrap: 'wrap', fontSize: 13.5 }}>
                {derivedWeightTon() > 0 && <span>⚖️ {weightLabel()}</span>}
                {volumeLabelM3() && <span>📦 {volumeLabelM3()}</span>}
                {koliLabel() && <span>🔢 {koliLabel()}</span>}
              </div>
            )}

            <div className="grid2" style={{ gap: 14, marginTop: 14 }}>
              <div className="field"><label>Number of trucks</label>
                <input inputMode="numeric" value={trucksNeeded}
                  onChange={(e) => { setTrucksNeeded(e.target.value.replace(/[^\d]/g, '')); setTrucksTouched(true); }}
                  placeholder="1" />
                {aiSuggestedN > 1 && !trucksTouched && (
                  <span className="note" style={{ fontSize: 12, marginTop: 4, display: 'block' }}>
                    AI suggestion: {aiSuggestedN} trucks from cargo weight/volume
                  </span>
                )}
              </div>
              <div className="field"><label>Estimated total weight</label>
                <input value={weightLabel()} readOnly tabIndex={-1} style={{ background: 'var(--surface-2)', color: 'var(--muted)' }} />
              </div>
            </div>
            <p className="note" style={{ marginTop: -4, marginBottom: 12 }}>Need more than one truck? One carrier provides all of them.</p>
            {msg && <div className="hint" style={{ marginBottom: 10, background: 'var(--stop-soft)', color: 'var(--stop)', border: '1px solid rgba(168,51,31,.2)' }}>{msg}</div>}
            <div style={{ display: 'flex', gap: 10 }}>
              <button className="btn ghost" onClick={() => { setStep(0); setRouteStage('rute'); }}>← Route</button>
              <button className="btn" disabled={pending} onClick={goSourcing}>{pending ? 'Searching...' : 'Find fleet →'}</button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="card">
            <div className="eyebrow">Step 3 · {CLASS_LABEL[cls]}</div>
            <h2 className="title">Available carriers</h2>
            <p className="lede">Only Lintas-verified carriers appear here. Prices below are all-in estimates; the final price is locked when the carrier accepts.</p>
            {Number(trucksNeeded) > 1 && (
              <p className="note" style={{ marginTop: -8, marginBottom: 12 }}>
                Need <b>{trucksNeeded} trucks</b>. Prices below are <b>per truck</b> (total = {trucksNeeded}×). Only carriers with at least {trucksNeeded} ready units appear.
              </p>
            )}
            {offers.length === 0 ? (
              <div className="hint">No verified carriers match this class and weight yet. Try changing the fleet class or weight.</div>
            ) : offers.map((o) => (
              <div key={o.truckId} className="hint row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{o.companyName}</div>
                  <div className="note">
                    {o.truckType} · max {o.maxTon ?? '—'} ton
                    {o.bakP != null ? ` · bed ${o.bakP}×${o.bakL ?? '—'}×${o.bakT ?? '—'} m` : ''}
                    {o.trucksNeededForLoad > 1 ? ` · needs ≈${o.trucksNeededForLoad} trucks` : ''}
                    {' · '}{o.reliability}
                  </div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  {o.priceSource === 'carrier' && o.priceIDR != null ? (
                    <>
                      <div style={{ fontFamily: 'var(--mono)', fontWeight: 700 }}>{formatIDR(o.priceIDR)}</div>
                      <div className="note" style={{ fontSize: 10 }}>Carrier price</div>
                    </>
                  ) : (
                    <div className="note" style={{ fontSize: 11, maxWidth: 130, marginLeft: 'auto' }}>Carrier will send price later</div>
                  )}
                  <button className="btn" style={{ padding: '6px 14px', fontSize: 13, marginTop: 6 }} onClick={() => choose(o)}>Choose →</button>
                </div>
              </div>
            ))}
            <button className="btn ghost" style={{ marginTop: 8 }} onClick={() => setStep(1)}>← Cargo</button>
          </div>
        )}

        {step === 3 && chosen && (() => {
          const n = Math.max(1, parseInt(trucksNeeded, 10) || 1);
          const confirmEta = roughEtaDays(distanceKm ?? 0);
          return (
            <div className="card">
              <div className="eyebrow">Step 4</div>
              <h2 className="title">Confirm selection</h2>
              <p className="lede">This booking does not charge anything yet. The carrier accepts and locks the units in the next step.</p>
              <dl className="deflist" style={{ margin: '4px 0 16px' }}>
                <dt className="note">Route</dt>
                <dd>
                  {originKab?.kab ?? '—'}{originKec ? `, ${originKec}` : ''} →{' '}
                  {destKab?.kab ?? '—'}{destKec ? `, ${destKec}` : ''}
                </dd>
                <dt className="note">Cargo</dt><dd>{cargoDesc || '—'} · {weightLabel()} · {MODE_LABEL[mode]}</dd>
                <dt className="note">Class</dt><dd>{CLASS_LABEL[cls]}{n > 1 ? ` · ${n} trucks (1 carrier)` : ''}</dd>
                <dt className="note">Carrier</dt><dd>{chosen.companyName} · {chosen.truckType}</dd>
                {(chosen.bakP != null || chosen.bakL != null || chosen.bakT != null) && (
                  <><dt className="note">Truck bed</dt><dd>{chosen.bakP ?? '—'} × {chosen.bakL ?? '—'} × {chosen.bakT ?? '—'} m (L×W×H)</dd></>
                )}
                <dt className="note">Distance</dt><dd>±{distanceKm} km</dd>
                <dt className="note">Estimated arrival</dt><dd>±{confirmEta.min}-{confirmEta.max} days</dd>
                {shipDate && <><dt className="note">Shipping date</dt><dd>{fmtDate(shipDate)}</dd></>}
                <dt className="note">Price</dt>
                {chosen.priceSource === 'carrier' && chosen.priceIDR != null ? (
                  <dd style={{ fontFamily: 'var(--mono)', fontWeight: 700 }}>
                    {formatIDR(chosen.priceIDR * n)} all-in
                    {n > 1 ? ` (${n} × ${formatIDR(chosen.priceIDR)})` : ''}
                    <span className="note" style={{ fontWeight: 400 }}> · Carrier price</span>
                  </dd>
                ) : (
                  <dd>Carrier will send price later<span className="note" style={{ display: 'block', fontWeight: 400 }}>The carrier sends a price before billing.</span></dd>
                )}
              </dl>
              <div className="hint" style={{ marginBottom: 16 }}>
                {chosen.priceSource === 'carrier' && chosen.priceIDR != null
                  ? <>50% deposit (<b>{formatIDR(Math.round(chosen.priceIDR * n / 2))}</b>) is paid after the carrier accepts. The remaining 50% is paid when the cargo arrives.</>
                  : 'After the carrier accepts, a 50% deposit invoice is sent. The rest is paid when the cargo arrives.'}
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button className="btn ghost" onClick={() => setStep(2)}>← Change</button>
                <button className="btn" disabled={pending} onClick={confirm}>{pending ? 'Saving...' : 'Confirm selection →'}</button>
              </div>
            </div>
          );
        })()}

        {msg && step !== 1 && <div className="hint" style={{ marginTop: 14 }}>{msg}</div>}
      </div>
    </>
  );
}

function Header() {
  return (
    <AppHeader sub="Ship cargo" action={<WhoBlock role="customer" />} />
  );
}
function Progress({ step }: { step: number }) {
  return (
    <div style={{ display: 'flex', gap: 7, alignItems: 'center', margin: '14px 0 22px' }}>
      {STEPS.map((label, i) => (
        <div key={label} style={{ flex: 1, textAlign: 'center' }}>
          <div style={{ height: 6, borderRadius: 20, background: i < step ? 'var(--go)' : i === step ? 'var(--amber)' : 'var(--line-soft)' }} />
          <div className="note" style={{ marginTop: 5, fontSize: 10, color: i === step ? 'var(--ink)' : 'var(--faint)' }}>{label}</div>
        </div>
      ))}
    </div>
  );
}
