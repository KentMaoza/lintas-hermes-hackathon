/**
 * Pure, client-safe builder for the onboarding fleet-form payload.
 *
 * Extracted from gabung/flow.tsx so a unit test can assert that a fully-filled fleet form
 * yields a truck that PASSES the submit gate (`truckMissing` in ./onboarding). This is the
 * regression guard for the onboarding blocker where the form silently dropped `kirValidUntil`
 * (a gate-required field): every form-added truck was flagged "Masa berlaku KIR" forever, so no
 * carrier could ever submit. Any field the gate requires MUST be carried through here.
 *
 * The `TruckInput` import is type-only (erased at build), so this module never pulls the
 * server/prisma graph into the client onboarding bundle.
 */
import type { TruckType } from '@lintas/types';
import type { TruckInput, DriverInput } from './carrier-repo';

/** The onboarding fleet-step form state (all string-typed inputs; `<input type="date">` → "YYYY-MM-DD"). */
export interface FleetFormState {
  type: TruckType;
  typeCustomName: string;
  maxTon: string;
  bakP: string;
  bakL: string;
  bakT: string;
  kondisi: string;
  catatan: string;
  plate: string;
  stnkValidUntil: string;   // '' when unset; gate-required (not-expired)
  stnkPhotoRef: string;     // stub ref or '' (optional at submit, D6)
  nomorRangka: string;
  kirNo: string;
  kirValidUntil: string;    // '' when unset
  enginePhotoRef: string;
  frontPhotoRef: string;    // 4-side photos — optional at submit (D6)
  leftPhotoRef: string;
  rightPhotoRef: string;
  rearPhotoRef: string;
}

const numOrNull = (s: string): number | null => {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
};

/** The onboarding driver-step form state (all string-typed inputs). */
export interface DriverFormState {
  name: string;
  phone: string;          // optional; '' when unset
  ktpNo: string;
  ktpPhotoRef: string;    // stub ref or '' (optional at submit, D6)
  simType: string;
  simValidUntil: string;  // '' when unset; optional (not gate-required)
  simPhotoRef: string;    // stub ref or '' (optional at submit, D6)
  penanggungJawabName: string;
}

/** Build the `addDriver` / `editDriver` payload from the driver-form state. Phone + photos optional. */
export function buildDriverInput(d: DriverFormState): DriverInput {
  return {
    name: d.name,
    phone: d.phone || null,
    ktpNo: d.ktpNo || null,
    ktpPhotoRef: d.ktpPhotoRef || null,
    simType: d.simType || null,
    simValidUntil: d.simValidUntil ? new Date(d.simValidUntil) : null,
    simPhotoRef: d.simPhotoRef || null,
    penanggungJawabName: d.penanggungJawabName || null,
    defaultTruckId: null,
  };
}

/** Build the `addTruck` payload from the fleet-form state — parses numerics + the STNK/KIR expiry dates. */
export function buildTruckInput(t: FleetFormState): TruckInput {
  return {
    type: t.type,
    typeCustomName: t.typeCustomName.trim() || null,
    maxTon: numOrNull(t.maxTon),
    bakP: numOrNull(t.bakP),
    bakL: numOrNull(t.bakL),
    bakT: numOrNull(t.bakT),
    kondisi: t.kondisi || null,
    catatan: t.catatan.trim() || null,
    plate: t.plate,
    stnkValidUntil: t.stnkValidUntil ? new Date(t.stnkValidUntil) : null,
    stnkPhotoRef: t.stnkPhotoRef || null,
    nomorRangka: t.nomorRangka,
    enginePhotoRef: t.enginePhotoRef || null,
    kirNo: t.kirNo,
    kirValidUntil: t.kirValidUntil ? new Date(t.kirValidUntil) : null,
    frontPhotoRef: t.frontPhotoRef || null,
    leftPhotoRef: t.leftPhotoRef || null,
    rightPhotoRef: t.rightPhotoRef || null,
    rearPhotoRef: t.rearPhotoRef || null,
  };
}
