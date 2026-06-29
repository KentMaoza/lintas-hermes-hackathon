import { describe, it, expect } from 'vitest';
import type { ErrorEvent } from '@sentry/nextjs';
import { sentryBeforeSend } from './sentry-scrub';

describe('sentryBeforeSend (PDP scrubber)', () => {
  it('redacts PII keys at any depth, drops cookies/auth headers + user ip/email, keeps user.id and non-PII', () => {
    const event = {
      user: { id: 'acc_123', ip_address: '1.2.3.4', email: 'a@b.com', username: 'x' },
      request: {
        cookies: { lintas_session: 'jwt-token' },
        headers: { cookie: 'lintas_session=jwt', authorization: 'Bearer y', 'user-agent': 'UA' },
      },
      extra: {
        phone: '+628123456789',
        nested: { ktpNo: '6471010101010001', lat: -1.23, lng: 116.8, note: 'keep-me' },
        items: [{ body: 'secret chat', text: 'hi', label: 'visible' }],
      },
      contexts: { custom: { npwp: '01.234.567.8-901.000', plain: 'visible' } },
      tags: { area: 'kirim' },
    } as unknown as ErrorEvent;

    const out = sentryBeforeSend(event);

    // opaque user.id preserved; ip/email/username dropped
    expect(out.user?.id).toBe('acc_123');
    expect((out.user as Record<string, unknown>).ip_address).toBeUndefined();
    expect((out.user as Record<string, unknown>).email).toBeUndefined();
    expect((out.user as Record<string, unknown>).username).toBeUndefined();

    // cookies + auth headers stripped; a benign header survives
    expect(out.request?.cookies).toBeUndefined();
    const headers = out.request?.headers as Record<string, unknown>;
    expect(headers.cookie).toBeUndefined();
    expect(headers.authorization).toBeUndefined();
    expect(headers['user-agent']).toBe('UA');

    // PII keys redacted at any depth; non-PII preserved
    expect(out.extra?.phone).toBe('[redacted]');
    const nested = out.extra?.nested as Record<string, unknown>;
    expect(nested.ktpNo).toBe('[redacted]');
    expect(nested.lat).toBe('[redacted]');
    expect(nested.lng).toBe('[redacted]');
    expect(nested.note).toBe('keep-me');

    // inside arrays too
    const item0 = (out.extra?.items as Array<Record<string, unknown>>)[0]!;
    expect(item0.body).toBe('[redacted]');
    expect(item0.text).toBe('[redacted]');
    expect(item0.label).toBe('visible');

    // contexts scrubbed; the non-PII tag preserved
    const custom = (out.contexts as Record<string, Record<string, unknown>>).custom!;
    expect(custom.npwp).toBe('[redacted]');
    expect(custom.plain).toBe('visible');
    expect((out.tags as Record<string, unknown>).area).toBe('kirim');
  });

  it('handles a cyclic object without infinite recursion', () => {
    const a: Record<string, unknown> = { phone: '+62811', label: 'x' };
    a.self = a;
    const event = { extra: { a } } as unknown as ErrorEvent;
    expect(() => sentryBeforeSend(event)).not.toThrow();
    expect((event.extra?.a as Record<string, unknown>).phone).toBe('[redacted]');
    expect((event.extra?.a as Record<string, unknown>).label).toBe('x');
  });

  it('redacts URLs (join code / order id), query strings, and PII in message/exception/breadcrumbs', () => {
    const event = {
      request: { url: 'https://app/supir/ABC123XYZ?phone=628111', query_string: 'phone=628111', headers: {} },
      message: 'OTP 1234567890 failed for 628123456789',
      exception: { values: [{ value: 'Prisma error: acctNo 1234567890 not found' }] },
      breadcrumbs: [{ category: 'navigation', data: { from: '/kirim/ord_abc', to: '/supir/XYZ999' } }],
    } as unknown as ErrorEvent;

    const out = sentryBeforeSend(event);

    // join code masked out of the URL; query string dropped
    expect(out.request?.url).toBe('https://app/supir/[code]');
    expect((out.request as Record<string, unknown>).query_string).toBeUndefined();
    // digit-run PII masked out of message + exception value
    expect(out.message).not.toContain('1234567890');
    expect(out.message).toContain('[redacted]');
    expect(out.exception?.values?.[0]?.value).toContain('[redacted]');
    expect(out.exception?.values?.[0]?.value).not.toContain('1234567890');
    // navigation breadcrumb urls masked
    const bc = (out.breadcrumbs as Array<{ data?: Record<string, unknown> }>)[0]!;
    expect(bc.data?.from).toBe('/kirim/[orderId]');
    expect(bc.data?.to).toBe('/supir/[code]');
  });
});
