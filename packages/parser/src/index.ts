/**
 * Free-text pricing parser — ported verbatim (logic-wise) from the dispatcher
 * onboarding mock `demo/logistic.html` (`readMoney` / `classify` / `parseToItems`),
 * stripped of all DOM/global-state coupling so it is pure and testable.
 *
 * This is the strongest on-strategy feature for low-literacy dispatchers: they
 * write prices the way they'd explain them in a chat, and Lintas structures them
 * into categorized tariff/surcharge/rule rows with confidence flags.
 *
 * The classifier is intentionally keyword-based and synchronous; an LLM upgrade
 * (DECISIONS 2.9) can replace the body later without changing the signature.
 */

export type PriceCategory = 'tariff' | 'surcharge' | 'rule';

/** A fleet unit the dispatcher registered (for linking a tariff to a truck). */
export interface KnownUnit {
  id: string;
  label: string;
}

export interface MoneyRead {
  amount: number | null;
  hi: number | null;
  hadUnit: boolean;
  isRange: boolean;
  count: number;
  nego: boolean;
}

export interface PriceItem {
  id: string;
  category: PriceCategory;
  label: string;
  amount: number | null;
  suf: string;
  nego: boolean;
  unitId: string | null;
  unitLabel: string | null;
  route: { a: string; b: string } | null;
  basis: string;
  per: string | null;
  kind: string | null;
  hi: number | null;
  source: string;
  confidence: 'high' | 'low';
  flags: string[];
  notes: string[];
}

const TYPE_KW: ReadonlyArray<readonly [string, string]> = [
  ['lowbed', 'Lowbed'], ['self loader', 'Self-loader'], ['self-loader', 'Self-loader'],
  ['trailer 40', 'Trailer 40ft'], ['40ft', 'Trailer 40ft'], ['trailer 20', 'Trailer 20ft'],
  ['20ft', 'Trailer 20ft'], ['trailer', 'Trailer'], ['tronton', 'Tronton'], ['wingbox', 'Wingbox'],
  ['wing', 'Wingbox'], ['fuso long', 'Fuso Long'], ['fuso', 'Fuso'], ['cdd long', 'CDD Long'], ['cdd', 'CDD'],
];

/** Read a money amount from one fragment + the signals we use to flag it. */
export function readMoney(fr: string): MoneyRead | null {
  const lc = fr.toLowerCase();
  const nego = /\bnego\b|tergantung|sesuai kesepakatan/.test(lc);
  // drop thousand-dots ("13.000.000" → "13000000"), treat decimal comma as point
  const s = lc.replace(/\.(?=\d{3}(\D|$))/g, '').replace(/,(?=\d)/g, '.');

  // a range ("13-15 juta", "13 sampai 15 jt") → take the low bound, then flag it
  const rg = s.match(/(\d+(?:\.\d+)?)\s*(?:[-–—]|sampai|s\/d|hingga)\s*(\d+(?:\.\d+)?)\s*(juta|jt|ribu|rb|k)/);
  if (rg) {
    const u = rg[3]!.startsWith('j') ? 1e6 : 1e3;
    return { amount: Math.round(+rg[1]! * u), hi: Math.round(+rg[2]! * u), hadUnit: true, isRange: true, count: 2, nego };
  }

  // numbers with a currency unit (most trusted)
  const ur = /(\d+(?:\.\d+)?)\s*(juta|jt|ribu|rb|k)\b/g;
  let m: RegExpExecArray | null;
  const hits: number[] = [];
  while ((m = ur.exec(s))) hits.push(Math.round(m[2]!.startsWith('j') ? +m[1]! * 1e6 : +m[1]! * 1e3));
  if (hits.length) return { amount: hits[0]!, hi: null, hadUnit: true, isRange: false, count: hits.length, nego };

  // bare numbers (skip ton/km/ft/etc.) — low confidence
  const br = /(\d+(?:\.\d+)?)\s*([a-z%/]*)/g;
  const bare: number[] = [];
  while ((m = br.exec(s))) {
    if (/^(ton|kg|km|ft|m|axle|hari|unit|%|x|orang|jam)/.test(m[2]!)) continue;
    bare.push(+m[1]!);
  }
  if (bare.length) {
    const v = bare[0]!;
    return { amount: v >= 1000 ? Math.round(v) : Math.round(v * 1e6), hi: null, hadUnit: false, isRange: false, count: bare.length, nego };
  }
  return nego ? { amount: null, hi: null, hadUnit: false, isRange: false, count: 0, nego: true } : null;
}

/** Words in a fragment → category + basis. */
export function classify(lc: string): { category: PriceCategory; per: string | null; basis: string; kind: string | null } {
  if (/minimal|minimum|\bmin\b/.test(lc)) return { category: 'rule', kind: 'min_order', basis: 'Minimum order', per: null };
  if (/inap|nunggu|tunggu|menginap|per hari|\/hari/.test(lc)) return { category: 'surcharge', per: 'hari', basis: 'Biaya tunggu', kind: null };
  if (/tambah|lebih|over|kelebihan/.test(lc)) return { category: 'surcharge', per: /per ton|\/ton/.test(lc) ? 'ton' : 'flat', basis: 'Tambahan', kind: null };
  let basis = 'Tarif';
  if (/per\s*km|\/km|perkm/.test(lc)) basis = 'Per km';
  else if (/per\s*ton|\/ton/.test(lc)) basis = 'Per ton';
  else if (/dalam kota/.test(lc)) basis = 'Dalam kota';
  else if (/luar kota/.test(lc)) basis = 'Luar kota';
  else if (/mulai|start/.test(lc)) basis = 'Mulai dari';
  return { category: 'tariff', basis, per: null, kind: null };
}

/** Link a tariff to a unit the dispatcher already registered. */
function matchFleetUnit(lc: string, knownUnits: KnownUnit[]): { unitId: string | null; unitLabel: string | null } {
  const ty = TYPE_KW.find(([k]) => lc.includes(k));
  if (!ty) return { unitId: null, unitLabel: null };
  const first = ty[1].toLowerCase().split(/[\s-]/)[0]!;
  const u = knownUnits.find((x) => x.label.toLowerCase().includes(first));
  return { unitId: u ? u.id : null, unitLabel: ty[1] };
}

/**
 * Parse the free-text price blob into categorized rows.
 * @param txt        the dispatcher's free text
 * @param knownUnits fleet units from onboarding step 1 (optional), for linking
 */
export function parseToItems(txt: string, knownUnits: KnownUnit[] = []): PriceItem[] {
  // split per sentence; a decimal point ("1.5 juta") must not split
  const frags = txt.split(/[\n;]+|[.,](?=\s*[A-Za-z])/).map((x) => x.trim()).filter(Boolean);
  const items: PriceItem[] = [];
  let n = 0;
  for (const fr of frags) {
    const lc = fr.toLowerCase();
    const money = readMoney(fr);
    if (!money) continue;
    const cl = classify(lc);
    const u = cl.category === 'tariff' ? matchFleetUnit(lc, knownUnits) : { unitId: null, unitLabel: null };
    const rm = fr.match(/([A-Z][a-zà-ÿ]+)\s*[–-]\s*([A-Z][a-zà-ÿ]+)/);
    const route = rm ? { a: rm[1]!, b: rm[2]! } : null;

    let label: string;
    if (cl.category === 'surcharge') label = cl.basis;
    else if (cl.category === 'rule') label = 'Minimum order';
    else {
      label = (u.unitLabel || '') + (route ? (u.unitLabel ? ' · ' : '') + route.a + '–' + route.b : '');
      if (!label) label = 'Tarif umum';
    }

    let suf = '';
    if (cl.basis === 'Per km') suf = '/km';
    else if (cl.basis === 'Per ton' || cl.per === 'ton') suf = '/ton';
    else if (cl.per === 'hari') suf = '/hari';

    const flags: string[] = [];
    const notes: string[] = [];
    if (money.amount === null) flags.push('harga belum kebaca');
    else {
      if (!money.hadUnit) flags.push('angka tanpa satuan (rb/juta?)');
      if (money.isRange) flags.push('kisaran harga, pilih satu');
      if (money.count > 1) flags.push('ada lebih dari satu angka');
    }
    if (cl.category === 'tariff' && !u.unitLabel && !route) notes.push('jenis/rute belum jelas');
    if (cl.category === 'tariff' && u.unitLabel && !u.unitId) notes.push('unit ini belum didaftarkan di langkah 1');

    items.push({
      id: 'p' + ++n,
      category: cl.category,
      label,
      amount: money.amount,
      suf,
      nego: money.nego,
      unitId: u.unitId,
      unitLabel: u.unitLabel,
      route,
      basis: cl.basis,
      per: cl.per,
      kind: cl.kind,
      hi: money.hi,
      source: fr,
      confidence: flags.length ? 'low' : 'high',
      flags,
      notes,
    });
  }
  return items;
}
