/**
 * Cargo classifier — ported from the customer mock `demo/consumer.html`
 * (`classifyCargo` + its keyword tables). Plain cargo description → measurement
 * mode (unit/berat/volume/panjang/curah) + a suggested truck class.
 *
 * Async by design (DECISIONS 2.9): the keyword body can be swapped for an LLM
 * call later without touching callers.
 */
import type { CargoMode } from '@lintas/types';

/** The truck-class keys the classifier can suggest. `as const` so it's both the
 *  runtime set (used to validate an LLM suggestion, M8) and the type union. */
export const TRUCK_CLASS_KEYS = [
  'lowbed', 'tronton', 'fuso', 'pickup', 'dump_truck',
  'tronton_dump', 'flatbed', 'tangki', 'trailer_panjang',
] as const;
export type TruckClassKey = (typeof TRUCK_CLASS_KEYS)[number];

export interface Classification {
  mode: CargoMode;
  suggestedClass: TruckClassKey;
}

const CARGO_RULES: ReadonlyArray<{ kw: readonly string[]; cls: TruckClassKey | 'auto' }> = [
  { kw: ['excavator', 'exca', 'pc', 'beko', 'bego'], cls: 'lowbed' },
  { kw: ['bulldozer', 'dozer', 'buldoser'], cls: 'lowbed' },
  { kw: ['loader', 'wheel loader'], cls: 'lowbed' },
  { kw: ['crane', 'derek'], cls: 'lowbed' },
  { kw: ['grader', 'motor grader'], cls: 'lowbed' },
  { kw: ['dump', 'dumptruck', 'adt'], cls: 'lowbed' },
  { kw: ['genset', 'generator', 'trafo', 'transformer'], cls: 'auto' },
  { kw: ['kontainer', 'container', 'peti kemas', '40ft', '20ft'], cls: 'tronton' },
  { kw: ['pipa', 'baja', 'besi', 'plat', 'steel', 'beam', 'h-beam'], cls: 'tronton' },
  { kw: ['mesin', 'machine', 'unit'], cls: 'auto' },
];

const MODE_KW: Record<Exclude<CargoMode, 'unit'>, readonly string[]> = {
  panjang: ['pipa', 'kabel', 'hollow', 'kayu', 'balok', 'tiang', 'beam', 'h-beam', 'girder', 'gelagar', 'rel', 'batang'],
  volume: ['minyak', 'solar', 'oli', 'bensin', 'cpo', 'cair', 'liquid', 'bbm', 'kimia', 'chemical', 'aspal'],
  curah: ['pasir', 'batu', 'kerikil', 'split', 'batubara', 'coal', 'curah', 'tanah', 'ore', 'gandum', 'jagung', 'sawit', 'biji'],
  berat: ['scrap', 'baja', 'besi', 'plat', 'steel', 'semen', 'cement', 'beras', 'pupuk', 'karung', 'ingot', 'billet'],
};

const MODE_CLASS: Record<CargoMode, TruckClassKey | ((name: string) => TruckClassKey)> = {
  unit: (name) => unitClass(name),
  berat: 'flatbed',
  volume: 'tangki',
  panjang: 'trailer_panjang',
  curah: 'tronton_dump',
};

function unitClass(name: string): TruckClassKey {
  const lc = (name || '').toLowerCase();
  const r = CARGO_RULES.find((x) => x.kw.some((k) => lc.includes(k)));
  return r && r.cls !== 'auto' ? r.cls : 'tronton';
}

function clsForMode(mode: CargoMode, name: string): TruckClassKey {
  const c = MODE_CLASS[mode];
  return typeof c === 'function' ? c(name) : c;
}

/**
 * The suggested truck class for a (mode, name). Exported so the customer intake UI can
 * re-derive the class when the user corrects the auto-detected mode — the class stays a
 * function of the classifier, never a manual customer pick (the class selector is hidden).
 */
export function classForMode(mode: CargoMode, name: string): TruckClassKey {
  return clsForMode(mode, name);
}

/**
 * Classify a cargo description.
 * Priority: panjang → volume → curah → berat → unit (first keyword hit wins).
 */
export async function classifyCargo(name: string): Promise<Classification> {
  const lc = (name || '').toLowerCase();
  let mode: CargoMode = 'unit';
  for (const m of ['panjang', 'volume', 'curah', 'berat'] as const) {
    if (MODE_KW[m].some((k) => lc.includes(k))) {
      mode = m;
      break;
    }
  }
  return { mode, suggestedClass: clsForMode(mode, name) };
}
