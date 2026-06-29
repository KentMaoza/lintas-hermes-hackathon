import { describe, it, expect } from 'vitest';
import { createMinIntervalQueue, grantWaitMs } from './min-interval-queue';

describe('grantWaitMs', () => {
  it('is 0 when the slot is already free (or in the past)', () => {
    expect(grantWaitMs(100, 200)).toBe(0);
    expect(grantWaitMs(200, 200)).toBe(0);
  });
  it('is the remaining gap when the slot is in the future', () => {
    expect(grantWaitMs(300, 200)).toBe(100);
  });
});

describe('createMinIntervalQueue', () => {
  it('grants the first slot immediately, then spaces the rest ≥ minInterval apart', async () => {
    let t = 1000;
    const slept: number[] = [];
    const q = createMinIntervalQueue(1100, 5000, { now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; } });
    await q.acquire(); // first — no wait
    await q.acquire(); // +1100
    await q.acquire(); // +1100
    expect(slept).toEqual([1100, 1100]);
  });

  it('fails fast with queue_busy when the projected wait exceeds maxWait', async () => {
    let t = 0;
    const q = createMinIntervalQueue(1100, 2000, { now: () => t, sleep: async () => {} });
    // Reserve slots synchronously without advancing the clock → grants would land at 0, 1100, 2200.
    const p1 = q.acquire(); // wait 0    → reserved
    const p2 = q.acquire(); // wait 1100 → reserved (≤ 2000)
    await expect(q.acquire()).rejects.toThrow('queue_busy'); // wait 2200 > 2000 → rejected, no slot
    await Promise.all([p1, p2]);
  });

  it('a rejected acquire does not consume a slot (the next still fits the budget)', async () => {
    let t = 0;
    const q = createMinIntervalQueue(1000, 1500, { now: () => t, sleep: async () => {} });
    const p1 = q.acquire(); // 0    reserved → nextFreeAt 1000
    const p2 = q.acquire(); // 1000 reserved → nextFreeAt 2000
    await expect(q.acquire()).rejects.toThrow('queue_busy'); // 2000 > 1500 → rejected (nextFreeAt unchanged)
    t = 2000; // time advances to the reserved point
    await expect(q.acquire()).resolves.toBeUndefined(); // now wait 0 → fits
    await Promise.all([p1, p2]);
  });
});
