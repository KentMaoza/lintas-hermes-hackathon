import { describe, it, expect } from 'vitest';
import { canEditCompanyField, companyFieldLane, checkCompanyEdit, type EditDecision } from './policy';
import type { CarrierStatus } from '@lintas/types';

const STATUSES: CarrierStatus[] = ['draft', 'submitted', 'verified', 'suspended'];
const LEGAL = ['companyName', 'npwp', 'nib'];
const MONEY = ['payoutBankName', 'payoutBankAcctNo', 'payoutBankAcctName'];
const CONTACT = ['picName', 'picPhone'];

describe('policy: companyFieldLane', () => {
  it('classifies every managed field', () => {
    for (const f of LEGAL) expect(companyFieldLane(f)).toBe('legal');
    for (const f of MONEY) expect(companyFieldLane(f)).toBe('money');
    for (const f of CONTACT) expect(companyFieldLane(f)).toBe('contact');
  });
  it('returns null for an unmanaged field', () => {
    expect(companyFieldLane('reputationScore')).toBeNull();
    expect(companyFieldLane('status')).toBeNull();
    expect(companyFieldLane('')).toBeNull();
  });
});

describe('policy: canEditCompanyField — every field-group × status cell', () => {
  it('draft: legal + money + contact all open (onboarding fills them)', () => {
    for (const f of [...LEGAL, ...MONEY, ...CONTACT]) {
      expect(canEditCompanyField(f, 'draft')).toBe<EditDecision>('open');
    }
  });

  it('post-draft: legal identity locks (field_locked)', () => {
    for (const status of ['submitted', 'verified', 'suspended'] as CarrierStatus[]) {
      for (const f of LEGAL) expect(canEditCompanyField(f, status)).toBe('field_locked');
    }
  });

  it('post-draft: money routing locks (bank_locked, 1.12)', () => {
    for (const status of ['submitted', 'verified', 'suspended'] as CarrierStatus[]) {
      for (const f of MONEY) expect(canEditCompanyField(f, status)).toBe('bank_locked');
    }
  });

  it('contact is editable in EVERY status (D7)', () => {
    for (const status of STATUSES) {
      for (const f of CONTACT) expect(canEditCompanyField(f, status)).toBe('open');
    }
  });

  it('unknown / unmanaged fields are denied in every status', () => {
    for (const status of STATUSES) {
      expect(canEditCompanyField('reputationScore', status)).toBe('field_locked');
      expect(canEditCompanyField('accountId', status)).toBe('field_locked');
    }
  });
});

describe('policy: checkCompanyEdit (payload validation)', () => {
  it('returns null when every field is writable', () => {
    expect(checkCompanyEdit(['picName', 'picPhone'], 'verified')).toBeNull();
    expect(checkCompanyEdit(['companyName', 'npwp', 'payoutBankName'], 'draft')).toBeNull();
    expect(checkCompanyEdit([], 'verified')).toBeNull();
  });
  it('surfaces bank_locked for a money field on a verified carrier', () => {
    expect(checkCompanyEdit(['picName', 'payoutBankAcctNo'], 'verified')).toBe('bank_locked');
  });
  it('surfaces field_locked for a legal field on a verified carrier', () => {
    expect(checkCompanyEdit(['companyName'], 'verified')).toBe('field_locked');
  });
  it('a mixed contact+legal payload on a verified carrier is rejected (legal wins)', () => {
    // contact alone would pass, but the legal field must still lock the whole payload.
    expect(checkCompanyEdit(['picName', 'nib'], 'verified')).toBe('field_locked');
  });
});
