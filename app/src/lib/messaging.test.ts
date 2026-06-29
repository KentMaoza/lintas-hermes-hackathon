import { describe, it, expect } from 'vitest';
import {
  isThreadClosed, cleanBody, cleanImageRef, unreadCount, senderRoleLabel,
  messagingErrorMessage, MAX_MESSAGE_LEN,
} from './messaging';

describe('isThreadClosed (carrier↔customer auto-close at terminal)', () => {
  it('closed for settled OR cancelled; open for live states incl. delivered-but-unsettled', () => {
    expect(isThreadClosed('settled')).toBe(true);
    expect(isThreadClosed('cancelled')).toBe(true);
    expect(isThreadClosed('dispatched')).toBe(false);
    expect(isThreadClosed('in_transit')).toBe(false);
    expect(isThreadClosed('delivered')).toBe(false); // stays OPEN until it settles or cancels
  });
});

describe('cleanBody', () => {
  it('trims + accepts a normal body', () => {
    expect(cleanBody('  halo pak  ')).toEqual({ ok: true, body: 'halo pak' });
  });
  it('rejects empty / whitespace', () => {
    expect(cleanBody('')).toEqual({ ok: false, error: 'empty_message' });
    expect(cleanBody('   ')).toEqual({ ok: false, error: 'empty_message' });
    expect(cleanBody(null)).toEqual({ ok: false, error: 'empty_message' });
  });
  it('rejects over the length cap', () => {
    expect(cleanBody('x'.repeat(MAX_MESSAGE_LEN + 1))).toEqual({ ok: false, error: 'message_too_long' });
    expect(cleanBody('x'.repeat(MAX_MESSAGE_LEN)).ok).toBe(true);
  });
});

describe('cleanImageRef (A3 — stub-phase attachment ref)', () => {
  it('accepts a well-formed stub ref', () => {
    expect(cleanImageRef('stub://chat/abc123')).toBe('stub://chat/abc123');
    expect(cleanImageRef('  stub://chat/Z9 '.trim())).toBe('stub://chat/Z9');
  });
  it('rejects anything that is not a stub://chat token (no external URLs, no junk)', () => {
    expect(cleanImageRef('https://evil.example/x.png')).toBeNull(); // never render a client URL
    expect(cleanImageRef('stub://engine/x')).toBeNull();           // wrong namespace
    expect(cleanImageRef('javascript:alert(1)')).toBeNull();
    expect(cleanImageRef('stub://chat/' + 'a'.repeat(99))).toBeNull(); // over the length bound
    expect(cleanImageRef('')).toBeNull();
    expect(cleanImageRef(null)).toBeNull();
  });
  it('accepts a server-minted real chat/ ref + the stub putPhoto path shape', () => {
    expect(cleanImageRef('chat/anon/1718000000000-deadbeef0123')).toBe('chat/anon/1718000000000-deadbeef0123');
    expect(cleanImageRef('chat/drv_abc/1718-aa11bb22')).toBe('chat/drv_abc/1718-aa11bb22');
    expect(cleanImageRef('stub://chat/anon/abc123')).toBe('stub://chat/anon/abc123'); // stub storage output
  });
  it('keeps the real ref prefix-LOCKED to chat/ — no other namespace, no .. traversal', () => {
    expect(cleanImageRef('ktp/car_1/1718-x')).toBeNull();      // can't read an identity photo
    expect(cleanImageRef('pod/shp_1/1718-x')).toBeNull();      // can't read a POD photo
    expect(cleanImageRef('chat/../ktp/car_1/1718-x')).toBeNull(); // no `.` in the charset → no traversal
    expect(cleanImageRef('chat/' + 'a'.repeat(130))).toBeNull(); // over the length bound
  });
});

describe('unreadCount (derived-on-read)', () => {
  const T = (s: string) => new Date(s);
  const msgs = [
    { senderRole: 'carrier', sentAt: T('2026-06-08T10:00:00Z') },
    { senderRole: 'driver', sentAt: T('2026-06-08T10:05:00Z') },
    { senderRole: 'driver', sentAt: T('2026-06-08T10:10:00Z') },
  ];
  it('counts only the OTHER side after my cursor', () => {
    // carrier last read at 10:06 → only the driver msg at 10:10 is unread
    expect(unreadCount(msgs, 'carrier', T('2026-06-08T10:06:00Z'))).toBe(1);
  });
  it('never counts my own messages', () => {
    // driver reading: their own two msgs never count; the carrier msg at 10:00 is unread (cursor null)
    expect(unreadCount(msgs, 'driver', null)).toBe(1);
  });
  it('zero when caught up', () => {
    expect(unreadCount(msgs, 'carrier', T('2026-06-08T11:00:00Z'))).toBe(0);
  });
  it('counts Lintas system posts for the carrier reader (system channel)', () => {
    const sys = [
      { senderRole: 'system', sentAt: T('2026-06-08T09:00:00Z') },
      { senderRole: 'system', sentAt: T('2026-06-08T09:30:00Z') },
    ];
    expect(unreadCount(sys, 'carrier', null)).toBe(2); // both Lintas posts are unread
    expect(unreadCount(sys, 'carrier', T('2026-06-08T09:15:00Z'))).toBe(1); // only the 09:30 post
  });
});

describe('labels', () => {
  it('senderRoleLabel + messagingErrorMessage map known values, fall back', () => {
    expect(senderRoleLabel('carrier')).toBe('Carrier');
    expect(senderRoleLabel('driver')).toBe('Driver');
    expect(senderRoleLabel('customer')).toBe('Customer');
    expect(senderRoleLabel('system')).toBe('Lintas'); // the Lintas system channel
    expect(messagingErrorMessage('thread_closed')).toMatch(/closed/);
    expect(messagingErrorMessage('???')).toBe('Failed to send. Try again.');
  });
});
