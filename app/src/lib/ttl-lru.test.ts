import { describe, it, expect } from 'vitest';
import { createTtlLru } from './ttl-lru';

describe('createTtlLru', () => {
  it('returns a set value within ttl and undefined after it expires', () => {
    const c = createTtlLru<number>(10, 1000);
    c.set('a', 1, 0);
    expect(c.get('a', 500)).toBe(1);
    expect(c.get('a', 1000)).toBeUndefined(); // expiresAt is inclusive (<=)
    expect(c.get('a', 1001)).toBeUndefined();
  });

  it('caches a null value as a real hit (distinguished from a miss by undefined)', () => {
    const c = createTtlLru<number | null>(10, 1000);
    c.set('x', null, 0);
    expect(c.get('x', 1)).toBeNull(); // hit
    expect(c.get('y', 1)).toBeUndefined(); // miss
  });

  it('evicts the least-recently-used key past maxEntries', () => {
    const c = createTtlLru<number>(2, 10_000);
    c.set('a', 1, 0);
    c.set('b', 2, 0);
    c.get('a', 1); // touch a → b becomes the LRU
    c.set('c', 3, 1); // over the bound → evict b (the front)
    expect(c.get('a', 2)).toBe(1);
    expect(c.get('b', 2)).toBeUndefined();
    expect(c.get('c', 2)).toBe(3);
    expect(c.size()).toBe(2);
  });
});
