import { describe, it, expect } from 'vitest';
import { stringifySafe, jsonSafe } from './json';

describe('BigInt-safe JSON', () => {
  it('serializes BigInt money as a string without throwing', () => {
    const row = { id: 'inv_1', amount: 13_000_000n, commission: 1_040_000n };
    expect(() => stringifySafe(row)).not.toThrow();
    expect(jsonSafe(row)).toEqual({ id: 'inv_1', amount: '13000000', commission: '1040000' });
  });

  it('leaves non-BigInt values untouched', () => {
    expect(jsonSafe({ a: 1, b: 'x', c: true, d: null })).toEqual({ a: 1, b: 'x', c: true, d: null });
  });
});
