import { describe, it, expect } from 'vitest';
import {
  uidForRole, computeDurationSec, callDurationLabel, callSummaryLabel,
  isCallActive, isCallOutcome, callErrorMessage,
} from './call';

describe('call (pure)', () => {
  it('uidForRole is stable + distinct per role (no collision in any 1:1 thread)', () => {
    expect(uidForRole('carrier')).toBe(1);
    expect(uidForRole('driver')).toBe(2);
    expect(uidForRole('customer')).toBe(3);
    // carrier↔driver → {1,2}; carrier↔customer → {1,3}: the two parties never share a uid
    expect(uidForRole('carrier')).not.toBe(uidForRole('driver'));
    expect(uidForRole('carrier')).not.toBe(uidForRole('customer'));
  });

  it('computeDurationSec needs both timestamps, never negative', () => {
    const a = new Date('2026-06-06T10:00:00Z');
    expect(computeDurationSec(a, new Date('2026-06-06T10:01:30Z'))).toBe(90);
    expect(computeDurationSec(null, new Date())).toBeNull();
    expect(computeDurationSec(a, null)).toBeNull();
    // clock skew (endedAt before answeredAt) clamps to 0, never negative
    expect(computeDurationSec(new Date('2026-06-06T10:01:00Z'), a)).toBe(0);
  });

  it('callDurationLabel: English, compact', () => {
    expect(callDurationLabel(45)).toBe('45 sec');
    expect(callDurationLabel(180)).toBe('3 min');
    expect(callDurationLabel(3600)).toBe('1 hr');
    expect(callDurationLabel(3900)).toBe('1 hr 5 min');
    expect(callDurationLabel(null)).toBe('');
    expect(callDurationLabel(-5)).toBe('');
  });

  it('callSummaryLabel: connected shows duration, terminal outcomes are distinct', () => {
    expect(callSummaryLabel('ended', 180)).toBe('📞 Voice call · 3 min');
    expect(callSummaryLabel('ended', null)).toBe('📞 Voice call');
    expect(callSummaryLabel('missed', null)).toBe('📞 Missed');
    expect(callSummaryLabel('declined', null)).toBe('📞 Declined');
    expect(callSummaryLabel('failed', null)).toBe('📞 Call failed');
  });

  it('isCallActive: only ringing/answered occupy the thread', () => {
    expect(isCallActive('ringing')).toBe(true);
    expect(isCallActive('answered')).toBe(true);
    expect(isCallActive('ended')).toBe(false);
    expect(isCallActive('missed')).toBe(false);
  });

  it('isCallOutcome guards the endCall outcome', () => {
    expect(isCallOutcome('declined')).toBe(true);
    expect(isCallOutcome('ended')).toBe(true);
    expect(isCallOutcome('ringing')).toBe(false);
    expect(isCallOutcome('whatever')).toBe(false);
  });

  it('callErrorMessage maps known codes to English, falls back gracefully', () => {
    expect(callErrorMessage('call_in_progress')).toMatch(/active call/);
    expect(callErrorMessage('thread_closed')).toMatch(/closed/);
    expect(callErrorMessage('totally_unknown')).toMatch(/Could not call/);
  });
});
