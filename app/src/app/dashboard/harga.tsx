'use client';

import { useState, useTransition } from 'react';
import { TRUCK_CLASS_KEYS } from '@lintas/classifier';
import { CLASS_TO_TRUCK_TYPES } from '@/lib/sourcing';
import { WILAYAH, kabupatenById, laneKey, splitLaneKey } from '@/lib/wilayah';
import { saveRateCardAction, parseRateCardText } from './actions';

/** The fleet shape the editor needs to surface the carrier's actual trucks per class. */
type TruckLite = { type: string; typeCustomName?: string | null; plate?: string | null };

/** One price row = a flat price for ONE class on ONE lane (origin→dest). Route is required (P-1). */
interface RowItem { cls: string; originKabId: string; destKabId: string; amountIDR: string; opsFlagged?: boolean; rawSource?: string }
/** A parsed free-text tariff whose class isn't in the fleet — flagged, never coerced/saved (bug #2). */
interface OrphanRow { cls: string; amountIDR: string; rawSource: string; guessed?: boolean }
export interface StoredItem { cls: string; routeKey: string | null; amountIDR: number; basis: string; opsFlagged: boolean }

const CLASS_LABEL: Record<string, string> = {
  lowbed: 'Lowbed', trailer_panjang: 'Long trailer', tronton: 'Tronton', tronton_dump: 'Tronton dump',
  dump_truck: 'Dump truck', fuso: 'Fuso', pickup: 'Pickup', flatbed: 'Flatbed', tangki: 'Tanker',
};
const clsLabel = (c: string) => CLASS_LABEL[c] ?? c;
const kabLabel = (id: string) => kabupatenById(id)?.kab ?? '';

/**
 * Each owned truck TYPE maps to ONE canonical pricing class, so a carrier prices the trucks they
 * actually own — exactly one card per type. The sourcing map `CLASS_TO_TRUCK_TYPES` fans a class out
 * to EVERY type that can serve it (e.g. `tronton_dump → [dump, tronton]`), which over-generates here:
 * a plain Tronton owner would otherwise also get a redundant "Tronton dump" card. Pricing uses this
 * tighter map; sourcing/matching still uses the generous one.
 */
const TYPE_TO_PRICING_CLASS: Record<string, string> = {
  lowbed: 'lowbed', tronton: 'tronton', fuso: 'fuso', dump: 'dump_truck',
  flatbed: 'flatbed', tangki: 'tangki', trailer_panjang: 'trailer_panjang',
};

/** The pricing classes this fleet owns (one per owned truck type), plus any class already priced. */
function ownedClasses(trucks: TruckLite[] | undefined, existingCls?: string[]): string[] {
  if (!trucks) return [...TRUCK_CLASS_KEYS];
  const owned = new Set(trucks.map((t) => TYPE_TO_PRICING_CLASS[t.type]).filter(Boolean));
  const matched = [...TRUCK_CLASS_KEYS].filter((c) => owned.has(c)); // canonical order, deduped
  const extra = (existingCls ?? []).filter((c) => !(matched as string[]).includes(c));
  return [...matched, ...extra];
}

/** Member-truck labels for a class caption (plate ▸ custom name ▸ type). The "auto-detect added vehicle". */
function trucksForClass(cls: string, trucks: TruckLite[]): string[] {
  const types = (CLASS_TO_TRUCK_TYPES as Record<string, string[]>)[cls] ?? [];
  return trucks.filter((t) => types.includes(t.type)).map((t) => t.plate || t.typeCustomName || t.type);
}

/** Seed rows from the saved items (each carries an origin→dest lane). */
function seedRows(initialItems: StoredItem[]): RowItem[] {
  return initialItems.map((it) => {
    const sp = splitLaneKey(it.routeKey);
    return { cls: it.cls, originKabId: sp?.originKabId ?? '', destKabId: sp?.destKabId ?? '', amountIDR: String(it.amountIDR), opsFlagged: it.opsFlagged };
  });
}

/** Cascade-free kab picker (flat list of all kabupaten/kota). */
function KabSelect({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}
      style={{ flex: '1 1 120px', minWidth: 96, fontSize: 12.5, padding: '6px 8px', border: '1px solid var(--line-soft)', borderRadius: 8, background: 'var(--surface)' }}>
      <option value="">{placeholder}</option>
      {WILAYAH.map((k) => <option key={k.id} value={k.id}>{k.kab}</option>)}
    </select>
  );
}

/**
 * The reusable rate-card editor — fleet-anchored, flat price per (class, route) (WS2 / P-1, P-2).
 * One card per owned class, captioned with its member trucks; each price row is an origin→dest lane
 * + a flat Rp. No per-km/ton/m³ — weight/volume drive matching only, never the price. Free text fills
 * a card (best-effort lane); a parsed class the carrier doesn't own is FLAGGED (never coerced). Used by
 * BOTH the dashboard `HargaPanel` and the gabung "Harga" step; pricing is free self-serve (D1/D7).
 */
export function RateCardEditor({ initialItems, trucks }: { initialItems: StoredItem[]; trucks?: TruckLite[] }) {
  const fleet = trucks ?? [];
  const clsOptions = ownedClasses(trucks, initialItems.map((i) => i.cls));
  const [pending, start] = useTransition();
  const [rows, setRows] = useState<RowItem[]>(() => seedRows(initialItems));
  const [orphans, setOrphans] = useState<OrphanRow[]>([]);
  const [raw, setRaw] = useState('');
  const [msg, setMsg] = useState('');

  const setRow = (idx: number, k: keyof RowItem) => (v: string) => setRows((s) => s.map((r, i) => (i === idx ? { ...r, [k]: v } : r)));
  const addRowFor = (cls: string) => setRows((s) => [...s, { cls, originKabId: '', destKabId: '', amountIDR: '' }]);
  const removeRow = (idx: number) => setRows((s) => s.filter((_, i) => i !== idx));
  const filledCount = rows.filter((r) => r.amountIDR.trim() !== '' && r.originKabId && r.destKabId && r.originKabId !== r.destKabId).length;

  function onParse() {
    if (!raw.trim()) return;
    start(async () => {
      const r = await parseRateCardText(raw);
      if (!r.ok) { setMsg('Could not read the text.'); return; }
      const parsed = r.data.rows;
      if (parsed.length === 0) { setMsg('No rates were detected. Enter prices directly in the truck cards below.'); return; }
      const owned = parsed.filter((p) => clsOptions.includes(p.cls));
      const unowned = parsed.filter((p) => !clsOptions.includes(p.cls));
      setRows((prev) => {
        const next = [...prev];
        for (const p of owned) {
          const sp = splitLaneKey(p.routeKey);
          next.push({ cls: p.cls, originKabId: sp?.originKabId ?? '', destKabId: sp?.destKabId ?? '', amountIDR: String(p.amountIDR), rawSource: p.rawSource });
        }
        return next;
      });
      if (unowned.length) {
        setOrphans((o) => {
          const seen = new Set(o.map((x) => `${x.cls}|${x.rawSource}`));
          const fresh = unowned
            .filter((p) => !seen.has(`${p.cls}|${p.rawSource}`))
            .map((p) => ({ cls: p.cls, amountIDR: String(p.amountIDR), rawSource: p.rawSource, guessed: p.classGuessed }));
          return [...o, ...fresh];
        });
      }
      setRaw('');
      const needRoute = owned.some((p) => !p.routeKey);
      const tail = owned.length === 0 ? 'Enter prices directly in the truck cards below.'
        : needRoute ? 'Complete the origin and destination for each rate, then save.' : 'Review and save.';
      setMsg(`${owned.length} rates detected${unowned.length ? `, ${unowned.length} do not match your fleet` : ''}. ${tail}`);
    });
  }

  function onSave() {
    // Dedupe by (class, lane). Only complete rows (route + amount) save; incomplete rows are reported.
    const byKey = new Map<string, { cls: string; amountIDR: number; basis: string; routeKey: string }>();
    let incomplete = 0;
    for (const r of rows) {
      if (r.amountIDR.trim() === '') continue;
      if (!r.originKabId || !r.destKabId || r.originKabId === r.destKabId) { incomplete++; continue; }
      const rk = laneKey(r.originKabId, r.destKabId);
      byKey.set(`${r.cls}|${rk}`, { cls: r.cls, amountIDR: Number(r.amountIDR), basis: 'flat', routeKey: rk });
    }
    const payload = [...byKey.values()];
    start(async () => {
      const r = await saveRateCardAction(payload);
      if (!r.ok) { setMsg('Failed to save.'); return; }
      const { saved, flagged, rejected } = r.data;
      let m = `Prices saved (${saved} rates).`;
      if (flagged) m += ` ${flagged} marked far from average (ops review).`;
      if (rejected) m += ` ${rejected} rejected (unreasonable value).`;
      if (incomplete) m += ` ${incomplete} incomplete (choose origin and destination), not saved.`;
      if (orphans.length) m += ` ${orphans.length} rates not saved (do not match your fleet).`;
      setMsg(m);
    });
  }

  return (
    <>
      <div className="field" style={{ marginBottom: 8 }}>
        <label>Write freely, one truck, route, and price per line, for example &quot;Tronton Banjarmasin Banjarbaru 3 million&quot;. We will fill the truck cards below.</label>
        <textarea value={raw} onChange={(e) => setRaw(e.target.value)} rows={2} style={{ width: '100%', fontFamily: 'var(--mono)', fontSize: 13 }} />
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <button className="btn ghost sm" disabled={pending} onClick={onParse}>Turn text into rates →</button>
        <span className="note">Or enter prices directly in the truck cards below. That is the safest way.</span>
      </div>

      {msg && <div className="hint" style={{ margin: '10px 0' }}>{msg}</div>}

      {orphans.length > 0 && (
        <div className="hint" style={{ display: 'block', margin: '10px 0', borderColor: 'var(--stop)' }}>
          <b style={{ color: 'var(--stop)' }}>⚠ Does not match fleet</b>
          {orphans.map((o, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 6, fontSize: 13 }}>
              <span>
                {o.guessed
                  ? <>Rate &quot;{o.rawSource}&quot; is unclear about which truck it uses. Safest path: enter the price directly in the truck cards below.</>
                  : <>You wrote <b>{clsLabel(o.cls)}</b> (&quot;{o.rawSource}&quot;), but there is no {clsLabel(o.cls)} truck in your fleet. Add the truck in the Fleet step, or ignore it.</>}
              </span>
              <button className="btn ghost sm" aria-label="Ignore" onClick={() => setOrphans((s) => s.filter((_, j) => j !== i))}>✕</button>
            </div>
          ))}
        </div>
      )}

      <div style={{ marginTop: 14 }}>
        <div className="card-header" style={{ marginBottom: 10 }}>
          <h3 className="sectit" style={{ margin: 0 }}>✦ Price per route</h3>
          {filledCount > 0 && <span className="pill">{filledCount} rates</span>}
        </div>
        {clsOptions.length === 0 && <p className="note">No trucks yet. Add trucks in the Fleet step first, or leave this blank so customers see &quot;Price pending&quot;.</p>}
        {clsOptions.map((cls) => {
          const caption = trucksForClass(cls, fleet);
          const group = rows.map((r, i) => ({ r, i })).filter((x) => x.r.cls === cls);
          return (
            <div key={cls} className="card" style={{ marginBottom: 10, padding: '14px 16px' }}>
              <div style={{ fontFamily: 'var(--disp)', fontWeight: 700, fontSize: 17 }}>{clsLabel(cls)}</div>
              <div className="note" style={{ marginTop: 2 }}>Your trucks: {caption.length ? caption.join(', ') : <span style={{ color: 'var(--stop)' }}>(no trucks in this class yet)</span>}</div>
              {group.length === 0 && <p className="note" style={{ marginTop: 8 }}>No route prices yet. Add one below.</p>}
              {group.map(({ r, i }) => {
                const sameKab = !!r.originKabId && r.originKabId === r.destKabId;
                const complete = !!r.originKabId && !!r.destKabId && !sameKab && r.amountIDR.trim() !== '';
                const status = r.opsFlagged
                  ? <span className="tag" style={{ color: 'var(--stop)', borderColor: 'var(--stop)' }}>needs review</span>
                  : !complete ? <span className="tag">incomplete</span>
                    : r.rawSource ? <span className="pill">auto-detected</span> : null;
                return (
                  <div key={i} style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 10, marginTop: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <KabSelect value={r.originKabId} onChange={setRow(i, 'originKabId')} placeholder="— origin —" />
                      <span style={{ color: 'var(--muted)' }}>→</span>
                      <KabSelect value={r.destKabId} onChange={setRow(i, 'destKabId')} placeholder="— destination —" />
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                      <span style={{ fontFamily: 'var(--mono)', fontSize: 12, color: 'var(--muted)' }}>Rp</span>
                      <input inputMode="numeric" value={r.amountIDR ? Number(r.amountIDR).toLocaleString('id-ID') : ''} onChange={(e) => setRow(i, 'amountIDR')(e.target.value.replace(/[^\d]/g, ''))} placeholder="0" style={{ width: 150, textAlign: 'right', fontFamily: 'var(--mono)', fontSize: 18, fontWeight: 700, padding: '6px 10px', border: '1px solid var(--line)', borderRadius: 9, color: 'var(--ink)' }} />
                      <span className="note" style={{ marginLeft: 2 }}>per truck</span>
                      <button className="btn ghost sm" aria-label="Remove rate" onClick={() => removeRow(i)} style={{ marginLeft: 'auto', padding: '4px 8px' }}>✕</button>
                    </div>
                    {sameKab && <p className="note" style={{ color: 'var(--stop)', marginTop: 6 }}>Origin and destination cannot be the same.</p>}
                    {(status || r.rawSource) && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 7, flexWrap: 'wrap' }}>
                        {status}
                        {r.rawSource && <span className="note">from your text: &quot;{r.rawSource}&quot;</span>}
                      </div>
                    )}
                  </div>
                );
              })}
              <div style={{ marginTop: 12 }}>
                <button className="btn ghost sm" onClick={() => addRowFor(cls)}>+ Add route &amp; price</button>
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <button className="btn" disabled={pending} onClick={onSave}>Save prices</button>
      </div>
    </>
  );
}

/**
 * Always-open "Harga" panel (Phase P1, D1) — the carrier authors per-lane prices customers see.
 * Free self-serve, no admin gate. No matching tariff for a lane → the customer sees "Harga menyusul"
 * (P2 / D-PRICE-2) and the carrier is nudged to set a price; the Lintas estimate is an internal
 * ops sanity reference only, never a customer-facing guessed number.
 */
export function HargaPanel({ items, verified, trucks }: { items: StoredItem[]; verified: boolean; trucks?: TruckLite[] }) {
  if (!verified) return null; // pricing surfaces once the carrier is live (onboarding uses the gabung Harga step)
  return (
    <div className="wrap" style={{ maxWidth: 720 }}>
      <div style={{ padding: '24px 0 8px' }}><h3 className="sectit">Prices</h3></div>
      <div className="card">
        <p className="note" style={{ margin: '0 0 10px' }}>
          Enter prices per route (origin → destination). Customers see <b>your carrier price</b> when choosing. Routes without rates show <b>&quot;Price pending&quot;</b>.
        </p>
        <RateCardEditor initialItems={items} trucks={trucks} />
      </div>
    </div>
  );
}
