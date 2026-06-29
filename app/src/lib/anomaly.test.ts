import { describe, it, expect } from 'vitest';
import {
  assessShipmentHealth, anomalyMessage,
  SILENT_HOURS, NOT_LOADED_HOURS, OVERDUE_GRACE_DAYS,
  type ShipmentHealthInput,
} from './anomaly';

const NOW = new Date('2026-06-01T12:00:00Z');
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

/** A healthy in-transit baseline; override per case. */
function base(over: Partial<ShipmentHealthInput> = {}): ShipmentHealthInput {
  return {
    state: 'in_transit',
    now: NOW,
    assignedAt: daysAgo(1),
    shipDate: null,
    loadedAt: hoursAgo(2),
    lastLocatingPingAt: hoursAgo(1),
    etaMaxDays: 3,
    ...over,
  };
}

describe('assessShipmentHealth', () => {
  it('healthy in-transit with a recent ping → no anomaly', () => {
    expect(assessShipmentHealth(base()).reason).toBeNull();
  });

  it('delivered is never anomalous', () => {
    expect(assessShipmentHealth(base({ state: 'delivered', lastLocatingPingAt: daysAgo(5), loadedAt: daysAgo(9) })).reason).toBeNull();
  });

  describe('silent', () => {
    it('flags when the last locating ping is older than SILENT_HOURS', () => {
      const r = assessShipmentHealth(base({ lastLocatingPingAt: hoursAgo(SILENT_HOURS + 1) }));
      expect(r.reason).toBe('silent');
      expect(r.sinceHours).toBe(SILENT_HOURS + 1);
    });

    it('does NOT flag just under the threshold', () => {
      expect(assessShipmentHealth(base({ lastLocatingPingAt: hoursAgo(SILENT_HOURS - 1) })).reason).toBeNull();
    });

    it('a recent ping keeps the clock fresh — a dead-zone ping counts as engagement', () => {
      // Dead-zone pings live in lastLocatingPingAt (they reset the clock); a recent one
      // means the driver is engaging, so expected dead-zone silence does not alarm.
      expect(assessShipmentHealth(base({ lastLocatingPingAt: hoursAgo(2), etaMaxDays: null })).reason).toBeNull();
    });

    it('a STALE last ping is silent even if it was a dead-zone ping (no infinite suppression)', () => {
      // Regression guard: a dead-zone ping must NOT suppress the alarm forever — once it
      // goes stale past SILENT_HOURS we have genuinely lost contact.
      expect(assessShipmentHealth(base({ lastLocatingPingAt: hoursAgo(SILENT_HOURS + 8), etaMaxDays: null })).reason).toBe('silent');
    });

    it('measures silence from loadedAt when there is no ping yet', () => {
      expect(assessShipmentHealth(base({ lastLocatingPingAt: null, loadedAt: hoursAgo(SILENT_HOURS + 2) })).reason).toBe('silent');
    });

    it('only applies in transit, not while still loading', () => {
      expect(assessShipmentHealth(base({ state: 'loading', loadedAt: null, lastLocatingPingAt: null })).reason).not.toBe('silent');
    });
  });

  describe('not_loaded', () => {
    it('flags an assigned shipment that never loaded past NOT_LOADED_HOURS', () => {
      const r = assessShipmentHealth(base({ state: 'assigned', loadedAt: null, lastLocatingPingAt: null, assignedAt: hoursAgo(NOT_LOADED_HOURS + 1), etaMaxDays: null }));
      expect(r.reason).toBe('not_loaded');
    });

    it('does NOT flag a freshly-assigned shipment', () => {
      expect(assessShipmentHealth(base({ state: 'assigned', loadedAt: null, lastLocatingPingAt: null, assignedAt: hoursAgo(3), etaMaxDays: null })).reason).toBeNull();
    });

    it('does NOT flag when the planned ship date is still in the future', () => {
      // Booked well before pickup: assigned long ago, but shipDate is a week out → not due.
      expect(assessShipmentHealth(base({
        state: 'assigned', loadedAt: null, lastLocatingPingAt: null,
        assignedAt: hoursAgo(NOT_LOADED_HOURS + 10), shipDate: daysAgo(-7), etaMaxDays: null,
      })).reason).toBeNull();
    });
  });

  describe('overdue', () => {
    it('flags a load past its max ETA + grace while still in transit', () => {
      const eta = 2;
      const r = assessShipmentHealth(base({ etaMaxDays: eta, loadedAt: daysAgo(eta + OVERDUE_GRACE_DAYS + 1) }));
      expect(r.reason).toBe('overdue');
    });

    it('does NOT flag within the grace window', () => {
      const eta = 2;
      expect(assessShipmentHealth(base({ etaMaxDays: eta, loadedAt: daysAgo(eta) })).reason).toBeNull();
    });

    it('overdue outranks silent (most urgent wins)', () => {
      // late AND no ping for a long time → the badge should say overdue.
      const r = assessShipmentHealth(base({ etaMaxDays: 1, loadedAt: daysAgo(5), lastLocatingPingAt: hoursAgo(SILENT_HOURS + 30) }));
      expect(r.reason).toBe('overdue');
    });

    it('cannot judge overdue without an ETA', () => {
      expect(assessShipmentHealth(base({ etaMaxDays: null, loadedAt: daysAgo(9), lastLocatingPingAt: hoursAgo(1) })).reason).toBeNull();
    });
  });
});

describe('anomalyMessage', () => {
  it('renders hours under a day and days beyond', () => {
    expect(anomalyMessage('silent', 5)).toContain('5 hours');
    expect(anomalyMessage('silent', 36)).toContain('1 days');
    expect(anomalyMessage('overdue', 48)).toContain('2 days');
  });
  it('covers every reason', () => {
    for (const reason of ['overdue', 'silent', 'not_loaded'] as const) {
      expect(anomalyMessage(reason, 13).length).toBeGreaterThan(0);
    }
  });
});
