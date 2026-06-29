import { describe, it, expect } from 'vitest';
import {
  shipmentNext, isShipmentTerminal, orderExecutionNext,
  isValidException, isPlausibleTonnage, PRE_TRANSIT_STATES, EXCEPTION_TYPES,
  truckStateLabel, readinessReasonLabel, readinessErrorMessage,
  downWindowUntil, unavailableUntilLabel, DEFAULT_DOWN_WINDOW,
} from './execution';

describe('shipment state machine', () => {
  it('assigned → loading / in_transit', () => {
    expect(shipmentNext('assigned', 'start_loading')).toBe('loading');
    expect(shipmentNext('assigned', 'confirm_loaded')).toBe('in_transit');
  });
  it('loading → in_transit', () => {
    expect(shipmentNext('loading', 'confirm_loaded')).toBe('in_transit');
  });
  it('in_transit → delivered', () => {
    expect(shipmentNext('in_transit', 'deliver')).toBe('delivered');
  });
  it('delivered is terminal; illegal transitions are null', () => {
    expect(isShipmentTerminal('delivered')).toBe(true);
    expect(shipmentNext('delivered', 'deliver')).toBeNull();
    expect(shipmentNext('assigned', 'deliver')).toBeNull(); // can't deliver before transit
    expect(shipmentNext('in_transit', 'confirm_loaded')).toBeNull();
  });
  it('PRE_TRANSIT_STATES is assigned + loading', () => {
    expect([...PRE_TRANSIT_STATES]).toEqual(['assigned', 'loading']);
  });
});

describe('order execution transitions', () => {
  it('dispatched → in_transit on load; in_transit → delivered on POD', () => {
    expect(orderExecutionNext('dispatched', 'confirm_loaded')).toBe('in_transit');
    expect(orderExecutionNext('in_transit', 'deliver')).toBe('delivered');
  });
  it('rejects out-of-order transitions', () => {
    expect(orderExecutionNext('dispatched', 'deliver')).toBeNull();
    expect(orderExecutionNext('delivered', 'deliver')).toBeNull();
    expect(orderExecutionNext('in_transit', 'confirm_loaded')).toBeNull();
  });
});

describe('exceptions', () => {
  it('validates known types only', () => {
    for (const t of EXCEPTION_TYPES) expect(isValidException(t)).toBe(true);
    expect(isValidException('nonsense')).toBe(false);
    expect(isValidException('')).toBe(false);
  });
});

describe('tonnage plausibility', () => {
  it('accepts null/undefined and sane values, rejects nonsense', () => {
    expect(isPlausibleTonnage(null)).toBe(true);
    expect(isPlausibleTonnage(undefined)).toBe(true);
    expect(isPlausibleTonnage(28)).toBe(true);
    expect(isPlausibleTonnage(0)).toBe(false);
    expect(isPlausibleTonnage(-5)).toBe(false);
    expect(isPlausibleTonnage(999)).toBe(false);
    expect(isPlausibleTonnage(Number.NaN)).toBe(false);
  });
});

describe('readiness labels (Phase READINESS)', () => {
  it('truckStateLabel maps every state, passes unknown through', () => {
    expect(truckStateLabel('available')).toBe('Ready');
    expect(truckStateLabel('offline')).toBe('Resting');
    expect(truckStateLabel('pending')).toBe('Locked by order');
    expect(truckStateLabel('on_job')).toBe('On the road');
    expect(truckStateLabel('weird')).toBe('weird');
  });
  it('readinessReasonLabel maps chips, null→null, unknown passthrough', () => {
    expect(readinessReasonLabel('servis')).toBe('Service / repair');
    expect(readinessReasonLabel('supir')).toBe('Driver off');
    expect(readinessReasonLabel(null)).toBeNull();
    expect(readinessReasonLabel(undefined)).toBeNull();
    expect(readinessReasonLabel('xyz')).toBe('xyz');
  });
  it('readinessErrorMessage gives English per code, generic fallback', () => {
    expect(readinessErrorMessage('truck_busy')).toMatch(/being used/);
    expect(readinessErrorMessage('carrier_not_verified')).toMatch(/not verified/);
    expect(readinessErrorMessage('???')).toBe('Failed. Try again.');
  });
});

describe('down-window date math (WITA, UTC+8)', () => {
  it('manual → null (never auto-returns); default is besok', () => {
    expect(downWindowUntil('manual', new Date('2026-06-08T03:00:00Z'))).toBeNull();
    expect(DEFAULT_DOWN_WINDOW).toBe('besok');
  });
  it('today → start of tomorrow WITA; besok → tomorrow 06:00 WITA', () => {
    const now = new Date('2026-06-08T03:00:00Z'); // 11:00 WITA, Jun 8
    expect(downWindowUntil('today', now)?.toISOString()).toBe('2026-06-08T16:00:00.000Z'); // Jun 9 00:00 WITA
    expect(downWindowUntil('besok', now)?.toISOString()).toBe('2026-06-08T22:00:00.000Z'); // Jun 9 06:00 WITA
  });
  it('rolls the WITA date over when UTC is already past WITA midnight', () => {
    const now = new Date('2026-06-08T17:00:00Z'); // 01:00 WITA on Jun 9 (UTC still Jun 8)
    expect(downWindowUntil('today', now)?.toISOString()).toBe('2026-06-09T16:00:00.000Z'); // Jun 10 00:00 WITA
    expect(downWindowUntil('besok', now)?.toISOString()).toBe('2026-06-09T22:00:00.000Z'); // Jun 10 06:00 WITA
  });
  it('unavailableUntilLabel renders WITA wall-clock; null → reactivation copy', () => {
    expect(unavailableUntilLabel(null)).toMatch(/reactivate/);
    expect(unavailableUntilLabel(new Date('2026-06-08T22:00:00Z'))).toBe('until 9/6 06:00 WITA');
    expect(unavailableUntilLabel('not-a-date')).toMatch(/reactivate/);
  });
});
