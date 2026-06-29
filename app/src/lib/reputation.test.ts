import { describe, it, expect } from 'vitest';
import {
  DELTA_BY_TYPE, computeScore, scoreFromSums, scorePercentLabel, assessTimeliness, assessTracking, reputationEventLabel,
  SCORE_BASELINE, SCORE_MAX, SCORE_MIN, POSITIVE_HEADROOM,
} from './reputation';
import { REPUTATION_EVENT_TYPE } from '@lintas/types';

const ev = (type: keyof typeof DELTA_BY_TYPE) => ({ delta: DELTA_BY_TYPE[type] });

describe('DELTA_BY_TYPE', () => {
  it('defines a delta for every reputation event type (formula is complete)', () => {
    for (const t of REPUTATION_EVENT_TYPE) expect(typeof DELTA_BY_TYPE[t]).toBe('number');
  });
  it('positives reward, negatives penalize; cancel is the harshest', () => {
    expect(DELTA_BY_TYPE.on_time).toBeGreaterThan(0);
    expect(DELTA_BY_TYPE.milestones_complete).toBeGreaterThan(0);
    expect(DELTA_BY_TYPE.dispute_resolved).toBeGreaterThan(0);
    expect(DELTA_BY_TYPE.late).toBeLessThan(0);
    expect(DELTA_BY_TYPE.data_gap).toBeLessThan(0);
    expect(DELTA_BY_TYPE.dispute_opened).toBeLessThan(0);
    expect(DELTA_BY_TYPE.cancelled_by_carrier).toBeLessThanOrEqual(Math.min(...Object.values(DELTA_BY_TYPE)));
  });
  it('resolving a dispute recovers most of the opened hit, but not all', () => {
    const net = DELTA_BY_TYPE.dispute_opened + DELTA_BY_TYPE.dispute_resolved;
    expect(net).toBeLessThan(0); // some residual friction
    expect(net).toBeGreaterThan(DELTA_BY_TYPE.dispute_opened); // but better than leaving it open
  });
});

describe('computeScore', () => {
  it('is null with no history ("Baru — belum ada riwayat")', () => {
    expect(computeScore([])).toBeNull();
  });
  it('a single clean completed load sits at/above baseline', () => {
    const score = computeScore([ev('on_time'), ev('milestones_complete')]);
    expect(score).toBe(SCORE_BASELINE + DELTA_BY_TYPE.on_time + DELTA_BY_TYPE.milestones_complete);
  });
  it('is order-independent (a pure sum)', () => {
    const a = computeScore([ev('on_time'), ev('late'), ev('milestones_complete')]);
    const b = computeScore([ev('late'), ev('milestones_complete'), ev('on_time')]);
    expect(a).toBe(b);
  });
  it('caps positive climb at HEADROOM (a perfect record reaches 100, not beyond)', () => {
    const manyGood = Array.from({ length: 50 }, () => ev('on_time'));
    expect(computeScore(manyGood)).toBe(SCORE_MAX); // 80 + min(100, 20) = 100
  });
  it('keeps the score responsive: a late load pulls a maxed-out veteran down', () => {
    const veteran = Array.from({ length: 50 }, () => ev('on_time'));
    const maxed = computeScore(veteran)!;
    const afterLate = computeScore([...veteran, ev('late')])!;
    expect(maxed).toBe(SCORE_MAX);
    // positives capped at HEADROOM, negative uncapped → drops by |late| from the cap
    expect(afterLate).toBe(SCORE_MAX - Math.abs(DELTA_BY_TYPE.late));
  });
  it('clamps to [0, 100] — a string of failures floors at 0, never negative', () => {
    const awful = Array.from({ length: 20 }, () => ev('dispute_opened'));
    expect(computeScore(awful)).toBe(SCORE_MIN);
  });
  it('rounds to a whole percentage', () => {
    expect(Number.isInteger(computeScore([{ delta: 1.4 }, { delta: 0.3 }])!)).toBe(true);
  });
});

describe('scoreFromSums (the DB-aggregate path shares this with computeScore)', () => {
  it('is null when the carrier has no events', () => {
    expect(scoreFromSums(0, 0, false)).toBeNull();
  });
  it('matches computeScore for the same deltas (in-memory vs aggregate agree)', () => {
    const events = [ev('on_time'), ev('on_time'), ev('late'), ev('dispute_opened')];
    const pos = events.filter((e) => e.delta >= 0).reduce((s, e) => s + e.delta, 0);
    const neg = events.filter((e) => e.delta < 0).reduce((s, e) => s + e.delta, 0);
    expect(scoreFromSums(pos, neg, true)).toBe(computeScore(events));
  });
  it('caps positives at HEADROOM and clamps to [0,100]', () => {
    expect(scoreFromSums(999, 0, true)).toBe(SCORE_MAX);
    expect(scoreFromSums(0, -999, true)).toBe(SCORE_MIN);
  });
});

describe('scorePercentLabel', () => {
  it('renders "Baru" for null and a whole percent otherwise', () => {
    expect(scorePercentLabel(null)).toBe('Baru');
    expect(scorePercentLabel(83)).toBe('83%');
    expect(scorePercentLabel(76.4)).toBe('76%');
  });
});

describe('assessTimeliness', () => {
  const loadedAt = new Date('2026-06-01T08:00:00Z');
  it('returns null when there is no ETA to judge against', () => {
    expect(assessTimeliness({ loadedAt, deliveredAt: new Date(), etaMaxDays: null })).toBeNull();
  });
  it('returns null when the load time is unknown', () => {
    expect(assessTimeliness({ loadedAt: null, deliveredAt: new Date(), etaMaxDays: 3 })).toBeNull();
  });
  it('on_time when delivered within the max ETA (+ grace)', () => {
    const deliveredAt = new Date('2026-06-04T08:00:00Z'); // exactly 3 days
    expect(assessTimeliness({ loadedAt, deliveredAt, etaMaxDays: 3 })).toBe('on_time');
  });
  it('a few hours over the last day is still on_time (grace)', () => {
    const deliveredAt = new Date('2026-06-04T16:00:00Z'); // 3.33 days, within 3 + 0.5 grace
    expect(assessTimeliness({ loadedAt, deliveredAt, etaMaxDays: 3 })).toBe('on_time');
  });
  it('late when well past the max ETA + grace', () => {
    const deliveredAt = new Date('2026-06-06T08:00:00Z'); // 5 days vs 3
    expect(assessTimeliness({ loadedAt, deliveredAt, etaMaxDays: 3 })).toBe('late');
  });
});

describe('assessTracking', () => {
  it('milestones_complete when the load produced ≥1 tracking ping', () => {
    expect(assessTracking(1)).toBe('milestones_complete');
    expect(assessTracking(8)).toBe('milestones_complete');
  });
  it('data_gap only when the load went entirely dark (zero pings)', () => {
    expect(assessTracking(0)).toBe('data_gap');
  });
});

describe('reputationEventLabel', () => {
  it('is Bahasa and defined for every event type', () => {
    for (const t of REPUTATION_EVENT_TYPE) {
      expect(reputationEventLabel(t)).toBeTruthy();
      expect(reputationEventLabel(t)).not.toBe(t); // a real label, not the raw enum
    }
  });
});

describe('headroom invariant', () => {
  it('POSITIVE_HEADROOM ties baseline to the max (a clean record can reach 100)', () => {
    expect(SCORE_BASELINE + POSITIVE_HEADROOM).toBe(SCORE_MAX);
  });
});
