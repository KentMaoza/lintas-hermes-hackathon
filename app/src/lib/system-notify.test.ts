import { describe, it, expect } from 'vitest';
import {
  noticeOffer, noticeCustomerPaid, noticePayoutPaid,
  noticeCarrierVerification, noticeTruckVerification, noticeDriverVerification, noticeAnomaly,
} from './system-notify';

const noPhone = (s: string) => !/\+62|[0-9]{9,}/.test(s); // no phone-ish run of digits

describe('system-notify copy (name/ids-only + dedup keys)', () => {
  it('noticeOffer: new vs cascade, truck count, dedup per (order, rank)', () => {
    const a = noticeOffer('ord_1', 'Balikpapan', 'Samarinda', 1, 0);
    expect(a.body).toContain('New order received');
    expect(a.body).toContain('Balikpapan → Samarinda');
    expect(a.body).toContain('1 trucks');
    expect(a.dedupKey).toBe('offer:ord_1:r0');
    const c = noticeOffer('ord_1', 'Balikpapan', 'Samarinda', 3, 2);
    expect(c.body).toContain('cascade');
    expect(c.body).toContain('3 trucks');
    expect(c.dedupKey).toBe('offer:ord_1:r2'); // distinct rank = distinct notifiable event
  });

  it('noticeOffer: null lane → em dashes', () => {
    expect(noticeOffer('ord_x', null, null, 1, 0).body).toContain('— → —');
  });

  it('noticeCustomerPaid: no amount/split disclosed; dedup per order', () => {
    const n = noticeCustomerPaid('ord_2', 'Banjarmasin', 'Batu Licin');
    expect(n.body).toMatch(/has paid/);
    expect(n.body).not.toMatch(/Rp/); // the figure is NOT revealed at customer_paid
    expect(n.dedupKey).toBe('paid:ord_2');
  });

  it('noticePayoutPaid: the carrier OWN figure only, formatted, dedup per order', () => {
    const n = noticePayoutPaid('ord_3', 'A', 'B', 12_000_000n);
    expect(n.body).toContain('Rp 12.000.000');
    expect(n.body).toMatch(/transferred to your account/);
    expect(n.dedupKey).toBe('payout:ord_3');
  });

  it('noticeCarrierVerification: verified + rejected(with reason); NO dedupKey (re-verify re-notifies)', () => {
    const ok = noticeCarrierVerification(true);
    expect(ok.body).toMatch(/verified/);
    expect(ok.dedupKey).toBeUndefined();
    const no = noticeCarrierVerification(false, 'Invalid NIB');
    expect(no.body).toContain('Invalid NIB');
    expect(no.dedupKey).toBeUndefined();
  });

  it('noticeTruckVerification: plate context; verified/rejected', () => {
    expect(noticeTruckVerification('KT 1234 AB', true).body).toContain('KT 1234 AB');
    expect(noticeTruckVerification('KT 1234 AB', false).body).toMatch(/rejected/);
    expect(noticeTruckVerification(null, true).body).toContain('your truck'); // graceful when plate missing
  });

  it('noticeDriverVerification: name-only; verified/rejected', () => {
    const ok = noticeDriverVerification('Budi Santoso', true);
    expect(ok.body).toContain('Budi Santoso');
    expect(noticeDriverVerification('Budi', false).body).toMatch(/rejected/);
    expect(noPhone(ok.body)).toBe(true);
  });

  it('noticeAnomaly: prefixes the name-safe message; dedup per (shipment, reason)', () => {
    const n = noticeAnomaly('shp_9', 'silent', 'Truck has not sent a location for 12 hours — try contacting the driver.');
    expect(n.body).toMatch(/^Needs check:/);
    expect(n.dedupKey).toBe('anomaly:shp_9:silent');
  });

  it('every template body is phone-free (1.7)', () => {
    const bodies = [
      noticeOffer('o', 'X', 'Y', 2, 0).body, noticeOffer('o', 'X', 'Y', 2, 1).body,
      noticeCustomerPaid('o', 'X', 'Y').body, noticePayoutPaid('o', 'X', 'Y', 5_000_000n).body,
      noticeCarrierVerification(true).body, noticeCarrierVerification(false, 'check STNK').body,
      noticeTruckVerification('KT 1 AB', true).body, noticeDriverVerification('Budi', true).body,
      noticeAnomaly('s', 'overdue', 'past estimated arrival').body,
    ];
    for (const b of bodies) expect(noPhone(b)).toBe(true);
  });
});
