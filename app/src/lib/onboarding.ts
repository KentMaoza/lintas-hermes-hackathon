/**
 * Onboarding + verification domain logic (pure, DB-free, unit-tested).
 *
 * Encodes the carrier verification gate from DATA-MODEL.md §2:
 *   draft ─submit─▶ submitted ─Lintas confirms─▶ verified ─▶ visible in sourcing
 *                       │ any check fails
 *                       ▼ rejected ─▶ back to draft (with reasons)
 *
 * Gate checks (DATA-MODEL.md:225): NIB/NPWP/bank valid; each truck's nomor_rangka
 * matches its STNK (bodong gate, invariant #7); KIR valid; driver KTP/SIM valid.
 * The OPEN DP edge (verified→active requires dp_status=paid, DECISIONS 1.9) is
 * deliberately NOT implemented.
 */
import type { CarrierStatus } from '@lintas/types';

/* ---------- shapes (subset of the Prisma models the rules read) ---------- */
export interface CompanyFields {
  companyName?: string | null;
  npwp?: string | null;
  nib?: string | null;
  payoutBankName?: string | null;
  payoutBankAcctNo?: string | null;
  payoutBankAcctName?: string | null;
  /** Wave 5 / D5: set once when the dispatcher agrees to the cooperation terms. */
  termsAcceptedAt?: Date | string | null;
}
export interface TruckFields {
  id: string;
  maxTon?: number | null;
  plate?: string | null;
  stnkValidUntil?: Date | string | null;
  nomorRangka?: string | null;
  enginePhotoRef?: string | null;
  stnkPhotoRef?: string | null;
  frontPhotoRef?: string | null;
  leftPhotoRef?: string | null;
  rightPhotoRef?: string | null;
  rearPhotoRef?: string | null;
  kirNo?: string | null;
  kirValidUntil?: Date | string | null;
  bodongRangkaMatchesStnk?: boolean | null;
}
export interface DriverFields {
  id: string;
  name?: string | null;
  ktpNo?: string | null;
  simType?: string | null;
  ktpPhotoRef?: string | null;
  simPhotoRef?: string | null;
  penanggungJawabName?: string | null;
}

/* ---------- field validators ---------- */
/** NPWP: 15 or 16 digits (Indonesia moved 15→16). Ignores punctuation. */
export function isValidNpwp(npwp: string | null | undefined): boolean {
  if (!npwp) return false;
  const d = npwp.replace(/\D/g, '');
  return d.length === 15 || d.length === 16;
}
/** NIB: 13-digit business id. */
export function isValidNib(nib: string | null | undefined): boolean {
  if (!nib) return false;
  return nib.replace(/\D/g, '').length === 13;
}
/** KTP: 16-digit national id. */
export function isValidKtp(ktp: string | null | undefined): boolean {
  if (!ktp) return false;
  return ktp.replace(/\D/g, '').length === 16;
}
function nonEmpty(s: string | null | undefined): boolean {
  return typeof s === 'string' && s.trim().length > 0;
}
function notExpired(d: Date | string | null | undefined, now: Date): boolean {
  if (!d) return false;
  const t = typeof d === 'string' ? new Date(d) : d;
  return !Number.isNaN(t.getTime()) && t.getTime() >= now.getTime();
}

/* ---------- completeness checks (what onboarding must fill to SUBMIT) ---------- */
export function companyMissing(c: CompanyFields): string[] {
  const m: string[] = [];
  if (!nonEmpty(c.companyName)) m.push('Company name (PT/CV)');
  if (!isValidNpwp(c.npwp)) m.push('NPWP (15-16 digit)');
  if (!isValidNib(c.nib)) m.push('NIB (13 digit)');
  if (!nonEmpty(c.payoutBankName)) m.push('Nama bank');
  if (!nonEmpty(c.payoutBankAcctNo)) m.push('Nomor rekening');
  if (!nonEmpty(c.payoutBankAcctName)) m.push('Nama pemilik rekening');
  return m;
}
export function truckMissing(t: TruckFields, now: Date = new Date()): string[] {
  const m: string[] = [];
  if (!nonEmpty(t.plate)) m.push('Plate number');
  if (!notExpired(t.stnkValidUntil, now)) m.push('Valid STNK expiry');
  if (!nonEmpty(t.nomorRangka)) m.push('Chassis number');
  if (!nonEmpty(t.kirNo)) m.push('KIR number');
  if (!notExpired(t.kirValidUntil, now)) m.push('Valid KIR expiry');
  // Capacity is required: sourcing filters `maxTon >= weightTon`, so a null-capacity truck
  // can never be matched. Gating here stops a verified-but-unsourceable truck (the P0 bug).
  if (t.maxTon == null || !(t.maxTon > 0)) m.push('Max capacity (ton)');
  // All vehicle photos are required (P-4) — trust data for the bodong / roadworthiness review.
  if (!nonEmpty(t.enginePhotoRef)) m.push('Engine photo');
  if (!nonEmpty(t.stnkPhotoRef)) m.push('STNK photo');
  if (!nonEmpty(t.frontPhotoRef)) m.push('Front photo');
  if (!nonEmpty(t.leftPhotoRef)) m.push('Left photo');
  if (!nonEmpty(t.rightPhotoRef)) m.push('Right photo');
  if (!nonEmpty(t.rearPhotoRef)) m.push('Rear photo');
  return m;
}
export function driverMissing(d: DriverFields): string[] {
  const m: string[] = [];
  if (!nonEmpty(d.name)) m.push('Driver name');
  if (!isValidKtp(d.ktpNo)) m.push('No. KTP (16 digit)');
  if (!nonEmpty(d.simType)) m.push('SIM');
  if (!nonEmpty(d.penanggungJawabName)) m.push('Driver responsible person');
  // Driver photos are required (P-4) — identity + licence proof.
  if (!nonEmpty(d.ktpPhotoRef)) m.push('KTP photo');
  if (!nonEmpty(d.simPhotoRef)) m.push('SIM photo');
  return m;
}

/* ---------- can this carrier be submitted for review? ---------- */
export interface SubmitReadiness {
  ok: boolean;
  company: string[];
  trucks: { id: string; label: string; missing: string[] }[];
  drivers: { id: string; label: string; missing: string[] }[];
  /** true if there is at least one truck and one driver registered */
  hasFleet: boolean;
  hasDriver: boolean;
  /** true when the dispatcher has agreed to the cooperation terms (Wave 5 / D5) */
  termsAccepted: boolean;
}
export function readyToSubmit(
  company: CompanyFields,
  trucks: TruckFields[],
  drivers: DriverFields[],
  now: Date = new Date(),
): SubmitReadiness {
  const companyM = companyMissing(company);
  const trucksM = trucks.map((t) => ({ id: t.id, label: t.plate ?? t.id, missing: truckMissing(t, now) })).filter((x) => x.missing.length);
  const driversM = drivers.map((d) => ({ id: d.id, label: d.name ?? d.id, missing: driverMissing(d) })).filter((x) => x.missing.length);
  const hasFleet = trucks.length > 0;
  const hasDriver = drivers.length > 0;
  // truthy whether termsAcceptedAt is a Date or an ISO string (the client sees JSON-serialized ISO)
  const termsAccepted = !!company.termsAcceptedAt;
  return {
    ok: companyM.length === 0 && trucksM.length === 0 && driversM.length === 0 && hasFleet && hasDriver && termsAccepted,
    company: companyM,
    trucks: trucksM,
    drivers: driversM,
    hasFleet,
    hasDriver,
    termsAccepted,
  };
}

/* ---------- the Lintas verification gate ---------- */
/** Bodong gate (invariant #7): a truck verifies only if rangka↔STNK confirmed true. */
export function passesBodongGate(t: Pick<TruckFields, 'bodongRangkaMatchesStnk'>): boolean {
  return t.bodongRangkaMatchesStnk === true;
}

export interface GateResult {
  pass: boolean;
  reasons: string[]; // populated when pass === false
}
/** Decide whether a submitted carrier can be confirmed (→ verified). */
export function evaluateGate(
  company: CompanyFields,
  trucks: TruckFields[],
  drivers: DriverFields[],
  now: Date = new Date(),
): GateResult {
  const reasons: string[] = [];
  const ready = readyToSubmit(company, trucks, drivers, now);
  if (ready.company.length) reasons.push('Company data is incomplete: ' + ready.company.join(', '));
  if (!ready.hasFleet) reasons.push('No trucks registered yet');
  if (!ready.hasDriver) reasons.push('No drivers registered yet');
  for (const t of trucks) {
    const tm = truckMissing(t, now);
    if (tm.length) reasons.push(`Truck ${t.plate ?? t.id}: ${tm.join(', ')}`);
    if (!passesBodongGate(t)) reasons.push(`Truck ${t.plate ?? t.id}: chassis number has not been matched with STNK (authenticity gate)`);
  }
  for (const d of drivers) {
    const dm = driverMissing(d);
    if (dm.length) reasons.push(`Driver ${d.name ?? d.id}: ${dm.join(', ')}`);
  }
  return { pass: reasons.length === 0, reasons };
}

/* ---------- carrier status transitions (DATA-MODEL.md §2) ---------- */
export type CarrierAction = 'submit' | 'confirm' | 'reject' | 'suspend' | 'reopen';
const TRANSITIONS: Record<CarrierStatus, Partial<Record<CarrierAction, CarrierStatus>>> = {
  draft: { submit: 'submitted' },
  submitted: { confirm: 'verified', reject: 'draft' },
  verified: { suspend: 'suspended' },
  suspended: { reopen: 'draft' },
};
export function canTransition(from: CarrierStatus, action: CarrierAction): boolean {
  return Boolean(TRANSITIONS[from]?.[action]);
}
export function nextStatus(from: CarrierStatus, action: CarrierAction): CarrierStatus | null {
  return TRANSITIONS[from]?.[action] ?? null;
}

/* ---------- driver join code ---------- */
const JOIN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I,O,0,1

/**
 * Crypto-secure float in [0,1) via the Web Crypto global. Used instead of
 * Math.random for the join code (a security token). Web Crypto is available on
 * both the Node server and the browser, so this module stays importable from the
 * client onboarding form (which imports the validators) — no node:crypto bundle.
 * 2^32 is an exact multiple of the 32-char alphabet, so there is no modulo bias.
 */
function secureRandom(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0]! / 0x1_0000_0000;
}

/**
 * Generate a human-friendly join code (e.g. "K7P-2QXM"). This is the no-login
 * driver's auth token, so the default RNG is crypto-secure, NOT Math.random.
 * Caller must ensure uniqueness against the DB (the column is @unique; retry on
 * collision). `rand` is injectable for deterministic tests.
 */
export function generateJoinCode(rand: () => number = secureRandom): string {
  const pick = (n: number) =>
    Array.from({ length: n }, () => JOIN_ALPHABET[Math.floor(rand() * JOIN_ALPHABET.length)]!).join('');
  return `${pick(3)}-${pick(4)}`;
}

/**
 * Normalize a driver-typed join code to the canonical stored form (P3). The driver may type it
 * lower-case, with/without the dash, or with stray spaces; the column stores "XXX-XXXX" upper-case.
 * When the input has exactly 7 alphanumerics we re-insert the dash (3+4); otherwise we return the
 * trimmed/upper-cased text as-is (it simply won't match → "code tidak berlaku"). Pure + client-safe,
 * so the entry form can auto-format as the driver types.
 */
export function normalizeJoinCode(raw: string): string {
  const upper = raw.trim().toUpperCase();
  const alnum = upper.replace(/[^A-Z0-9]/g, '');
  return alnum.length === 7 ? `${alnum.slice(0, 3)}-${alnum.slice(3)}` : upper;
}
