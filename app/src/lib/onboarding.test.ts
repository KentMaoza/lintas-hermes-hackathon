import { describe, it, expect } from 'vitest';
import {
  isValidNpwp, isValidNib, isValidKtp,
  companyMissing, truckMissing, driverMissing,
  readyToSubmit, passesBodongGate, evaluateGate,
  canTransition, nextStatus, generateJoinCode, normalizeJoinCode,
  type CompanyFields, type TruckFields, type DriverFields,
} from './onboarding';
import { buildTruckInput, type FleetFormState } from './onboarding-form';
import { TRUCK_TYPE } from '@lintas/types';

const FUTURE = new Date('2027-01-01');
const NOW = new Date('2026-05-31');

const goodCompany: CompanyFields = {
  companyName: 'CV Karya Trans',
  npwp: '12.345.678.9-012.000', // 15 digits
  nib: '1234567890123', // 13 digits
  payoutBankName: 'BCA',
  payoutBankAcctNo: '1234567890',
  payoutBankAcctName: 'CV Karya Trans',
  termsAcceptedAt: FUTURE, // Wave 5 / D5: dispatcher agreed to the cooperation terms
};
const goodTruck: TruckFields = {
  id: 'trk_1', maxTon: 30, plate: 'KT 8123 XX', stnkValidUntil: FUTURE, nomorRangka: 'MHF12345',
  enginePhotoRef: 'file_engine_1', stnkPhotoRef: 'file_stnk_1',
  frontPhotoRef: 'file_front_1', leftPhotoRef: 'file_left_1', rightPhotoRef: 'file_right_1', rearPhotoRef: 'file_rear_1',
  kirNo: 'KIR-1', kirValidUntil: FUTURE, bodongRangkaMatchesStnk: true,
};
const goodDriver: DriverFields = {
  id: 'drv_1', name: 'Asis Saputra', ktpNo: '7371000000000001', simType: 'B2 Umum',
  ktpPhotoRef: 'file_ktp_1', simPhotoRef: 'file_sim_1', penanggungJawabName: 'Pak Hendra',
};

describe('field validators', () => {
  it('NPWP accepts 15 or 16 digits, rejects others', () => {
    expect(isValidNpwp('123456789012345')).toBe(true);
    expect(isValidNpwp('1234567890123456')).toBe(true);
    expect(isValidNpwp('123')).toBe(false);
    expect(isValidNpwp(null)).toBe(false);
  });
  it('NIB requires 13 digits; KTP requires 16', () => {
    expect(isValidNib('1234567890123')).toBe(true);
    expect(isValidNib('123')).toBe(false);
    expect(isValidKtp('7371000000000001')).toBe(true);
    expect(isValidKtp('123')).toBe(false);
  });
});

describe('completeness', () => {
  it('a fully-filled company has nothing missing', () => {
    expect(companyMissing(goodCompany)).toEqual([]);
  });
  it('flags each missing company field', () => {
    expect(companyMissing({}).length).toBe(6);
  });
  it('truck requires rangka + engine photo + valid STNK + valid KIR + capacity', () => {
    expect(truckMissing(goodTruck, NOW)).toEqual([]);
    expect(truckMissing({ ...goodTruck, nomorRangka: null }, NOW)).toContain('Chassis number');
    expect(truckMissing({ ...goodTruck, enginePhotoRef: null }, NOW)).toContain('Engine photo');
    expect(truckMissing({ ...goodTruck, stnkValidUntil: null }, NOW))
      .toContain('Valid STNK expiry');
    expect(truckMissing({ ...goodTruck, stnkValidUntil: new Date('2020-01-01') }, NOW))
      .toContain('Valid STNK expiry');
    expect(truckMissing({ ...goodTruck, kirValidUntil: new Date('2020-01-01') }, NOW))
      .toContain('Valid KIR expiry');
    expect(truckMissing({ ...goodTruck, maxTon: null }, NOW)).toContain('Max capacity (ton)');
  });
  it('truck requires ALL vehicle photos (P-4)', () => {
    expect(truckMissing({ ...goodTruck, stnkPhotoRef: null }, NOW)).toContain('STNK photo');
    expect(truckMissing({ ...goodTruck, frontPhotoRef: null }, NOW)).toContain('Front photo');
    expect(truckMissing({ ...goodTruck, leftPhotoRef: null }, NOW)).toContain('Left photo');
    expect(truckMissing({ ...goodTruck, rightPhotoRef: null }, NOW)).toContain('Right photo');
    expect(truckMissing({ ...goodTruck, rearPhotoRef: null }, NOW)).toContain('Rear photo');
  });
  it('driver requires KTP + SIM + penanggung jawab + both photos (P-4)', () => {
    expect(driverMissing(goodDriver)).toEqual([]);
    expect(driverMissing({ ...goodDriver, penanggungJawabName: null })).toContain('Driver responsible person');
    expect(driverMissing({ ...goodDriver, ktpPhotoRef: null })).toContain('KTP photo');
    expect(driverMissing({ ...goodDriver, simPhotoRef: null })).toContain('SIM photo');
  });
});

describe('buildTruckInput → truckMissing (onboarding form must cover every gate field)', () => {
  // Regression guard for the onboarding blocker: the fleet form once dropped `kirValidUntil`
  // (no input, hardcoded null) while `truckMissing` requires it, so every form-added truck was
  // flagged forever and no carrier could submit. This ties the form payload to the gate.
  const filled: FleetFormState = {
    type: TRUCK_TYPE[0], typeCustomName: '', maxTon: '30', bakP: '', bakL: '', bakT: '',
    kondisi: 'standar', catatan: '', plate: 'KT 8888 UT',
    stnkValidUntil: '2027-12-31', stnkPhotoRef: 'stub://stnk/x',
    nomorRangka: 'MHF123',
    kirNo: 'KIR-1', kirValidUntil: '2027-12-31', enginePhotoRef: 'stub://engine/x',
    frontPhotoRef: 'stub://front/x', leftPhotoRef: 'stub://left/x', rightPhotoRef: 'stub://right/x', rearPhotoRef: 'stub://rear/x',
  };
  it('a fully-filled fleet form yields a SUBMITTABLE truck (nothing missing)', () => {
    expect(truckMissing({ id: 't', ...buildTruckInput(filled) }, NOW)).toEqual([]);
  });
  it('leaving KIR expiry blank reproduces the exact gate failure that blocked onboarding', () => {
    expect(truckMissing({ id: 't', ...buildTruckInput({ ...filled, kirValidUntil: '' }) }, NOW))
      .toContain('Valid KIR expiry');
  });
  it('leaving STNK expiry blank fails the STNK gate (D2)', () => {
    expect(truckMissing({ id: 't', ...buildTruckInput({ ...filled, stnkValidUntil: '' }) }, NOW))
      .toContain('Valid STNK expiry');
  });
});

describe('readyToSubmit', () => {
  it('ok when company + ≥1 valid truck + ≥1 valid driver + terms accepted', () => {
    const r = readyToSubmit(goodCompany, [goodTruck], [goodDriver], NOW);
    expect(r.ok).toBe(true);
    expect(r.termsAccepted).toBe(true);
  });
  it('not ok with no fleet or no driver', () => {
    expect(readyToSubmit(goodCompany, [], [goodDriver], NOW).ok).toBe(false);
    expect(readyToSubmit(goodCompany, [goodTruck], [], NOW).ok).toBe(false);
  });
  it('not ok when terms have not been accepted (Wave 5 / D5)', () => {
    // null termsAcceptedAt → the terms row is unticked → submit is blocked
    const r = readyToSubmit({ ...goodCompany, termsAcceptedAt: null }, [goodTruck], [goodDriver], NOW);
    expect(r.ok).toBe(false);
    expect(r.termsAccepted).toBe(false);
    // an ISO string (the JSON-serialized form from the client) is treated as truthy
    const r2 = readyToSubmit({ ...goodCompany, termsAcceptedAt: FUTURE.toISOString() }, [goodTruck], [goodDriver], NOW);
    expect(r2.ok).toBe(true);
    expect(r2.termsAccepted).toBe(true);
  });
});

describe('bodong gate (invariant #7)', () => {
  it('passes only when rangka↔STNK explicitly confirmed true', () => {
    expect(passesBodongGate({ bodongRangkaMatchesStnk: true })).toBe(true);
    expect(passesBodongGate({ bodongRangkaMatchesStnk: false })).toBe(false);
    expect(passesBodongGate({ bodongRangkaMatchesStnk: null })).toBe(false);
  });
  it('gate fails a submitted carrier whose truck is not bodong-checked', () => {
    const g = evaluateGate(goodCompany, [{ ...goodTruck, bodongRangkaMatchesStnk: null }], [goodDriver], NOW);
    expect(g.pass).toBe(false);
    expect(g.reasons.some((r) => r.includes('chassis number has not been matched with STNK'))).toBe(true);
  });
  it('gate passes a fully valid + bodong-checked carrier', () => {
    expect(evaluateGate(goodCompany, [goodTruck], [goodDriver], NOW).pass).toBe(true);
  });
});

describe('carrier status transitions', () => {
  it('follows the DATA-MODEL gate', () => {
    expect(nextStatus('draft', 'submit')).toBe('submitted');
    expect(nextStatus('submitted', 'confirm')).toBe('verified');
    expect(nextStatus('submitted', 'reject')).toBe('draft');
    expect(nextStatus('verified', 'suspend')).toBe('suspended');
  });
  it('rejects illegal transitions', () => {
    expect(canTransition('draft', 'confirm')).toBe(false);
    expect(canTransition('verified', 'submit')).toBe(false);
    expect(nextStatus('draft', 'confirm')).toBeNull();
  });
  it('has NO path to an `active` status (OPEN DP edge not implemented)', () => {
    const all = (['draft', 'submitted', 'verified', 'suspended'] as const).flatMap((s) =>
      (['submit', 'confirm', 'reject', 'suspend', 'reopen'] as const).map((a) => nextStatus(s, a)),
    );
    expect(all).not.toContain('active');
  });
});

describe('join code', () => {
  it('matches XXX-XXXX with no ambiguous chars', () => {
    const code = generateJoinCode(() => 0.5);
    expect(code).toMatch(/^[A-Z2-9]{3}-[A-Z2-9]{4}$/);
    expect(code).not.toMatch(/[IO01]/);
  });
});

describe('normalizeJoinCode (P3 driver entry)', () => {
  it('upper-cases and inserts the dash for 7 alphanumerics (any format the driver types)', () => {
    expect(normalizeJoinCode('k7p2qxm')).toBe('K7P-2QXM');
    expect(normalizeJoinCode('K7P-2QXM')).toBe('K7P-2QXM');
    expect(normalizeJoinCode('  k7p 2qxm ')).toBe('K7P-2QXM');
    // round-trips a generated code regardless of case/spacing
    const gen = generateJoinCode(() => 0.5);
    expect(normalizeJoinCode(gen.toLowerCase().replace('-', ' '))).toBe(gen);
  });
  it('returns the trimmed upper-cased text (no forced dash) when it is not 7 alphanumerics', () => {
    expect(normalizeJoinCode('k7p')).toBe('K7P');
    expect(normalizeJoinCode('   ')).toBe('');
    expect(normalizeJoinCode('toolongcode123')).toBe('TOOLONGCODE123');
  });
});
