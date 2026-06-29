import { describe, it, expect, vi, afterEach } from 'vitest';
import { classifyCargoSmart } from './cargo';
import { llm } from '@/vendors';

afterEach(() => vi.restoreAllMocks());

describe('classifyCargoSmart', () => {
  it('falls back to the keyword classifier when the LLM is unavailable (stub → null)', async () => {
    const r = await classifyCargoSmart('Excavator Komatsu PC300');
    expect(r).toMatchObject({ mode: 'unit', suggestedClass: 'lowbed', source: 'keyword' });
  });

  it('uses a valid LLM suggestion when one is available', async () => {
    vi.spyOn(llm, 'suggestCargo').mockResolvedValue({ mode: 'curah', suggestedClass: 'tronton_dump' });
    expect(await classifyCargoSmart('apapun')).toEqual({ mode: 'curah', suggestedClass: 'tronton_dump', source: 'llm' });
  });

  it('ignores an LLM suggestion with an unknown truck class and falls back to keyword', async () => {
    vi.spyOn(llm, 'suggestCargo').mockResolvedValue({ mode: 'curah', suggestedClass: 'spaceship' });
    const r = await classifyCargoSmart('pasir');
    expect(r.source).toBe('keyword');
    expect(r).toMatchObject({ mode: 'curah', suggestedClass: 'tronton_dump' });
  });

  it('falls back (never throws) when the LLM errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {}); // the fallback logs the error; keep test output clean
    vi.spyOn(llm, 'suggestCargo').mockRejectedValue(new Error('timeout'));
    expect(await classifyCargoSmart('solar industri')).toMatchObject({ mode: 'volume', suggestedClass: 'tangki', source: 'keyword' });
  });
});
