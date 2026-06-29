import { describe, it, expect } from 'vitest';
import pino from 'pino';
import { logger, REDACT_PATHS } from './log';

describe('logger', () => {
  it('logger(mod) tags the child with its module name', () => {
    expect(logger('worker').bindings()).toMatchObject({ mod: 'worker' });
    expect(logger('reputation').bindings()).toMatchObject({ mod: 'reputation' });
  });

  it('redacts PII keys (PDP backstop) but keeps domain ids', () => {
    // Build a sibling logger with the SAME redact config but a capture stream + a real level,
    // so we can assert what a line would contain (the app singleton is silent under tests).
    let line = '';
    const l = pino(
      { level: 'info', redact: { paths: REDACT_PATHS, censor: '[redacted]' } },
      { write: (s: string) => { line += s; } },
    );
    l.info(
      { phone: '0811-2222', ktpNo: '6471xxxxxxxx', lat: -1.27, npwp: '01.234', orderId: 'ord_1', carrierId: 'car_1', shipmentId: 'shp_1' },
      'event',
    );
    const rec = JSON.parse(line);
    // personal data censored
    expect(rec.phone).toBe('[redacted]');
    expect(rec.ktpNo).toBe('[redacted]');
    expect(rec.lat).toBe('[redacted]');
    expect(rec.npwp).toBe('[redacted]');
    // domain ids kept (the thing you actually want to grep on)
    expect(rec.orderId).toBe('ord_1');
    expect(rec.carrierId).toBe('car_1');
    expect(rec.shipmentId).toBe('shp_1');
  });

  it('redacts PII one level deep too', () => {
    let line = '';
    const l = pino(
      { level: 'info', redact: { paths: REDACT_PATHS, censor: '[redacted]' } },
      { write: (s: string) => { line += s; } },
    );
    l.info({ driver: { phone: '0811', name: 'Budi' } }, 'event');
    const rec = JSON.parse(line);
    expect(rec.driver.phone).toBe('[redacted]');
    expect(rec.driver.name).toBe('Budi'); // name isn't in the redact list — only the contact/id fields
  });
});
