import { describe, it, expect } from 'vitest';
import { kabupatenByName, kabupatenById } from './wilayah';

describe('kabupatenByName (rebook reverse lookup, D3)', () => {
  it('matches the persisted kab name', () => {
    expect(kabupatenByName('Kota Balikpapan')?.id).toBe('kaltim-balikpapan');
    expect(kabupatenByName('Kota Banjarmasin')?.id).toBe('kalsel-banjarmasin');
  });
  it('falls back to the kota name and is case/space tolerant', () => {
    expect(kabupatenByName('balikpapan')?.id).toBe('kaltim-balikpapan'); // kota, lowercased
    expect(kabupatenByName('  Kota Tarakan  ')?.id).toBe('kalut-tarakan');
  });
  it('returns undefined for null / unknown', () => {
    expect(kabupatenByName(null)).toBeUndefined();
    expect(kabupatenByName('Nowhere City')).toBeUndefined();
  });
  it('round-trips with kabupatenById', () => {
    const k = kabupatenByName('Kota Samarinda');
    expect(k && kabupatenById(k.id)?.kab).toBe('Kota Samarinda');
  });
});
