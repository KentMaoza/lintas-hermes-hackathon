import { describe, it, expect } from 'vitest';
import {
  isValidMilestoneType, lastKnownLocation, deadZoneActive,
  haversineKm, remainingRoadKm, etaHours, milestoneLabel, MILESTONE_TYPES,
} from './tracking';

describe('milestone types', () => {
  it('validates known types only', () => {
    for (const t of MILESTONE_TYPES) expect(isValidMilestoneType(t)).toBe(true);
    expect(isValidMilestoneType('teleport')).toBe(false);
  });
  it('labels are human-readable, with a fallback', () => {
    expect(milestoneLabel('ferry_handoff')).toBe('Ferry / boat crossing');
    expect(milestoneLabel('gps_ping')).toBe('Latest location');
    expect(milestoneLabel('weird')).toBe('weird');
  });
});

describe('lastKnownLocation', () => {
  it('returns the newest entry with real coords, skipping dead zones', () => {
    const ms = [
      { lat: null, lng: null, isDeadZone: true },
      { lat: -1.0, lng: 116.9, isDeadZone: false },
      { lat: -1.2, lng: 116.8, isDeadZone: false },
    ];
    expect(lastKnownLocation(ms)).toEqual({ lat: -1.0, lng: 116.9, isDeadZone: false });
  });
  it('returns null when there are no fixes', () => {
    expect(lastKnownLocation([{ lat: null, lng: null, isDeadZone: true }])).toBeNull();
    expect(lastKnownLocation([])).toBeNull();
  });
});

describe('deadZoneActive', () => {
  it('is true only when the latest (first) entry is a dead zone', () => {
    expect(deadZoneActive([{ isDeadZone: true }, { isDeadZone: false }])).toBe(true);
    expect(deadZoneActive([{ isDeadZone: false }, { isDeadZone: true }])).toBe(false);
    expect(deadZoneActive([])).toBe(false);
  });
});

describe('distance + eta', () => {
  it('haversine ~0 for the same point, positive across points', () => {
    expect(haversineKm({ lat: -1, lng: 116 }, { lat: -1, lng: 116 })).toBeCloseTo(0);
    expect(haversineKm({ lat: -1.27, lng: 116.8 }, { lat: -0.5, lng: 117.15 })).toBeGreaterThan(50);
  });
  it('remainingRoadKm applies the 1.4 road factor', () => {
    const straight = haversineKm({ lat: -1.27, lng: 116.8 }, { lat: -0.5, lng: 117.15 });
    expect(remainingRoadKm({ lat: -1.27, lng: 116.8 }, { lat: -0.5, lng: 117.15 })).toBe(Math.round(straight * 1.4));
  });
  it('etaHours: ~0 when basically there, positive otherwise', () => {
    expect(etaHours(0)).toBe(0);
    expect(etaHours(1)).toBe(0);
    expect(etaHours(90, 45)).toBe(2);
  });
});
