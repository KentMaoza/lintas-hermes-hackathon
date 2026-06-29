import { describe, it, expect } from 'vitest';
import { classifyCargo } from './index';

describe('classifyCargo', () => {
  it('excavator → unit / lowbed', async () => {
    expect(await classifyCargo('Excavator Komatsu PC300')).toEqual({ mode: 'unit', suggestedClass: 'lowbed' });
  });

  it('pasir → curah / tronton_dump', async () => {
    expect(await classifyCargo('pasir')).toEqual({ mode: 'curah', suggestedClass: 'tronton_dump' });
  });

  it('pipa wins panjang over berat (priority order)', async () => {
    expect(await classifyCargo('pipa baja 12m')).toEqual({ mode: 'panjang', suggestedClass: 'trailer_panjang' });
  });

  it('solar → volume / tangki', async () => {
    expect(await classifyCargo('solar industri')).toEqual({ mode: 'volume', suggestedClass: 'tangki' });
  });

  it('scrap → berat / flatbed', async () => {
    expect(await classifyCargo('scrap besi')).toEqual({ mode: 'berat', suggestedClass: 'flatbed' });
  });

  it('unknown cargo falls back to unit / tronton', async () => {
    expect(await classifyCargo('barang campuran')).toEqual({ mode: 'unit', suggestedClass: 'tronton' });
  });
});
