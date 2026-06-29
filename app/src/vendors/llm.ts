import type { LlmVendor, CargoSuggestion } from './types';
import { recordCost } from './cost-meter';
import { logger } from '@/lib/log';
import { CARGO_MODE, type CargoMode } from '@lintas/types';
import { TRUCK_CLASS_KEYS } from '@lintas/classifier';

/**
 * LLM cargo-classifier vendor. Mirrors the other vendor seams: a `Stub*` for dev,
 * a `Live*` constructed only when the flag and credential are present, a
 * `resolve*()` that hard-errors on a missing credential, and `recordCost` on every
 * real call.
 *
 * `LiveLlm.suggestCargo` throws a typed error on timeout/network/parse failure;
 * `classifyCargoSmart` catches that and falls back to the deterministic keyword
 * classifier. The raw cargo description is never logged.
 */
const llog = logger('llm');

const LLM_DEFAULT_BASE_URL = 'https://integrate.api.nvidia.com/v1';
const LLM_DEFAULT_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b';
const LLM_TIMEOUT_MS = 5_000;
const LLM_MAX_TOKENS = 256;
const LLM_COST_RUPIAH = 50;

/**
 * The structured-output contract. Built from imported constants so the enums cannot
 * drift from the app's CargoMode / TruckClassKey sets.
 */
const CARGO_SUGGESTION_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    mode: { type: 'string', enum: [...CARGO_MODE] },
    suggestedClass: { type: 'string', enum: [...TRUCK_CLASS_KEYS] },
  },
  required: ['mode', 'suggestedClass'],
};

const SYSTEM_PROMPT = [
  'You classify freight cargo in Kalimantan, Indonesia.',
  'From the cargo description, determine the measurement mode and the most suitable truck class.',
  '',
  'mode (how the cargo is measured):',
  '- unit: per-unit cargo / heavy equipment / vehicles (e.g. excavator, generator set, container).',
  '- berat: general cargo measured by tonnage (e.g. steel, cement, fertilizer, sacks).',
  '- volume: liquid cargo measured by volume/liters (e.g. diesel, CPO, oil, chemicals).',
  '- panjang: long cargo measured in meters (e.g. pipe, steel bars, poles, girders, timber beams).',
  '- curah: dry bulk cargo (e.g. sand, stone, gravel, coal, soil).',
  '',
  'suggestedClass (truck class):',
  '- lowbed: heavy equipment (excavator, dozer, loader, crane, grader).',
  '- tronton: large general cargo or containers.',
  '- fuso: medium cargo.',
  '- pickup: small cargo.',
  '- dump_truck: light bulk cargo with a tipping bed.',
  '- tronton_dump: heavy bulk cargo with a large tipping bed.',
  '- flatbed: heavy or flat cargo (e.g. iron, plates, steel).',
  '- tangki: liquid cargo (diesel, CPO, chemicals).',
  '- trailer_panjang: very long cargo (pipe, girders).',
  '',
  `Reply only with JSON that matches this schema: ${JSON.stringify(CARGO_SUGGESTION_SCHEMA)}`,
].join('\n');

/**
 * Dev stub: no model is wired. Returns `null` so `classifyCargoSmart` uses the
 * keyword classifier. Records nothing because no call is made.
 */
class StubLlm implements LlmVendor {
  async suggestCargo(_desc: string, _ref?: string): Promise<CargoSuggestion | null> {
    return null;
  }
}

interface LlmConfig {
  apiKey: string;
  model: string;
  baseUrl: string;
}

class LiveLlm implements LlmVendor {
  private readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(cfg: LlmConfig) {
    this.apiKey = cfg.apiKey;
    this.model = cfg.model;
    this.baseUrl = cfg.baseUrl.replace(/\/$/, '');
  }

  async suggestCargo(desc: string, ref?: string): Promise<CargoSuggestion | null> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), LLM_TIMEOUT_MS);
    try {
      const res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0,
          max_tokens: LLM_MAX_TOKENS,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: desc },
          ],
        }),
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`llm_http_${res.status}`);
      const json = await res.json() as { choices?: { message?: { content?: string } }[] };
      const text = json.choices?.[0]?.message?.content;
      if (!text) throw new Error('llm_empty_response');
      const parsed = JSON.parse(text) as { mode?: unknown; suggestedClass?: unknown };
      if (typeof parsed.mode !== 'string' || typeof parsed.suggestedClass !== 'string') {
        throw new Error('llm_bad_shape');
      }
      recordCost({ vendor: 'llm', op: 'suggestCargo', costRupiah: LLM_COST_RUPIAH, ref });
      return { mode: parsed.mode as CargoMode, suggestedClass: parsed.suggestedClass };
    } catch (e) {
      llog.error({ ref, err: e instanceof Error ? e.name : 'unknown' }, 'llm suggestCargo failed; keyword fallback');
      throw new Error('llm_suggest_failed');
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Pick the classifier. Stub by default. When LLM_LIVE=true the live classifier
 * requires NVIDIA_API_KEY; missing credentials hard-error instead of silently
 * falling back to the stub.
 */
export function resolveLlm(): LlmVendor {
  if (process.env.LLM_LIVE !== 'true') return new StubLlm();
  const apiKey = process.env.NVIDIA_API_KEY ?? '';
  if (!apiKey) {
    throw new Error('LLM_LIVE=true but missing NVIDIA_API_KEY; refusing to fall back to the no-op stub');
  }
  return new LiveLlm({
    apiKey,
    model: process.env.LLM_MODEL || process.env.NVIDIA_MODEL || LLM_DEFAULT_MODEL,
    baseUrl: process.env.LLM_BASE_URL || process.env.NVIDIA_BASE_URL || LLM_DEFAULT_BASE_URL,
  });
}

export const llm: LlmVendor = resolveLlm();
