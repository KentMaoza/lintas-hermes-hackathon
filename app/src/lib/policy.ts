/**
 * Field-scoped editability policy (pure, DB-free, unit-tested).
 *
 * Phase 0 (BUILD-PLAN-CARRIER-SIDE §4, decision D7) replaces the single binary
 * `assertEditable(status==='draft')` chokepoint with a per-FIELD-GROUP matrix, so a
 * VERIFIED carrier can change the things it's allowed to (contact, and — through their
 * own repos — pricing/readiness/fleet) WITHOUT unlocking the money-routing field
 * (1.12) or the locked legal-identity fields.
 *
 * The governing matrix (§1.1):
 *   | Field group        | Fields                                              | Editability                 |
 *   |--------------------|-----------------------------------------------------|-----------------------------|
 *   | Legal identity     | companyName, npwp, nib                              | LOCKED post-draft           |
 *   | Money routing      | payoutBankName, payoutBankAcctNo, payoutBankAcctName | LOCKED, ops-only (1.12)     |
 *   | Contact            | picName, picPhone                                   | EDITABLE any status (D7)    |
 *
 * Draft is the onboarding phase, so legal + money are open then (the carrier is filling
 * them in); they lock the instant the carrier leaves `draft`. Contact is open in every
 * status (display/notification data, not money or legal). An unknown/unmanaged key is
 * never writable through this path.
 */
import type { CarrierStatus } from '@lintas/types';

/** Which governance lane a company field belongs to. */
export type CompanyFieldLane = 'legal' | 'money' | 'contact';

/**
 * The decision for one field at one status: `open` = writable; otherwise the STABLE
 * error code the caller throws (mapped to Bahasa in the gabung client). `bank_locked`
 * and `field_locked` are distinct so the dispatcher gets the right explanation (ops can
 * fix the bank; legal identity is fixed for good).
 */
export type EditDecision = 'open' | 'field_locked' | 'bank_locked';

/**
 * The single source of truth for which company field sits in which lane. Mirrors the
 * `CompanyInput` Pick in carrier-repo — keep the two in sync (a field added to
 * `CompanyInput` without a lane here is treated as locked, the safe default).
 */
export const COMPANY_FIELD_LANES: Record<string, CompanyFieldLane> = {
  companyName: 'legal',
  npwp: 'legal',
  nib: 'legal',
  payoutBankName: 'money',
  payoutBankAcctNo: 'money',
  payoutBankAcctName: 'money',
  picName: 'contact',
  picPhone: 'contact',
};

/** The lane a field belongs to, or null if it isn't a managed company field. */
export function companyFieldLane(field: string): CompanyFieldLane | null {
  return COMPANY_FIELD_LANES[field] ?? null;
}

/**
 * May this company field be written for a carrier in this status? Returns `open` or the
 * stable lock code to throw. Unknown fields are denied (`field_locked`) — this path only
 * ever writes managed company fields.
 */
export function canEditCompanyField(field: string, status: CarrierStatus): EditDecision {
  const lane = companyFieldLane(field);
  if (!lane) return 'field_locked'; // unknown / unmanaged field → never writable here
  if (lane === 'contact') return 'open'; // D7: contact editable in any status
  if (status === 'draft') return 'open'; // onboarding: legal + money are open while drafting
  if (lane === 'money') return 'bank_locked'; // 1.12: money routing locks post-draft (ops-only fix)
  return 'field_locked'; // legal identity locks post-draft
}

/**
 * Validate a whole company-edit payload against the policy. Returns the first lock code
 * encountered (so the caller can `throw new Error(code)`), or null if every field is
 * writable. Pure — the caller supplies the carrier's current status.
 */
export function checkCompanyEdit(fields: Iterable<string>, status: CarrierStatus): EditDecision | null {
  for (const field of fields) {
    const decision = canEditCompanyField(field, status);
    if (decision !== 'open') return decision;
  }
  return null;
}
