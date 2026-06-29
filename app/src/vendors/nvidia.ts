import type { NvidiaReasonInput, NvidiaReasonResult, NvidiaVendor } from './types';
import { recordCost } from './cost-meter';
import { logger } from '@/lib/log';

const nlog = logger('nvidia');

const DEFAULT_BASE_URL = 'https://integrate.api.nvidia.com/v1';
const DEFAULT_COST_RUPIAH = 250;

function compactCarrierList(input: NvidiaReasonInput): string {
  return input.carriers
    .slice(0, 5)
    .map((c, i) => `${i + 1}. ${c.name}: reliability ${c.reliability ?? 'new'}, trucks ${c.availableTrucks}, price ${c.priceLabel}`)
    .join('\n');
}

function coerceRisk(value: unknown): 'low' | 'medium' | 'high' {
  return value === 'high' || value === 'medium' || value === 'low' ? value : 'medium';
}

function parseReason(content: string): Pick<NvidiaReasonResult, 'summary' | 'recommendation' | 'risk'> {
  const parsed = JSON.parse(content) as { summary?: unknown; recommendation?: unknown; risk?: unknown };
  if (typeof parsed.summary !== 'string' || typeof parsed.recommendation !== 'string') throw new Error('nvidia_bad_shape');
  return { summary: parsed.summary, recommendation: parsed.recommendation, risk: coerceRisk(parsed.risk) };
}

export class StubNvidia implements NvidiaVendor {
  async reason(input: NvidiaReasonInput): Promise<NvidiaReasonResult> {
    const top = input.carriers[0];
    return {
      provider: 'stub',
      model: 'nemotron-stub',
      summary: `Hermes reviewed ${input.routeLabel} under NemoClaw controls.`,
      recommendation: top
        ? `Use ${top.name} as the current top option. Keep settlement manual and gated.`
        : 'No eligible carrier is available. Escalate to ops.',
      risk: top ? 'low' : 'high',
      providerRef: `nvidia_stub_${input.orderId}`,
    };
  }
}

class LiveNvidia implements NvidiaVendor {
  constructor(private readonly cfg: { apiKey: string; model: string; baseUrl: string }) {}

  async reason(input: NvidiaReasonInput): Promise<NvidiaReasonResult> {
    const url = `${this.cfg.baseUrl.replace(/\/$/, '')}/chat/completions`;
    const body = {
      model: this.cfg.model,
      temperature: 0.2,
      max_tokens: 500,
      messages: [
        {
          role: 'system',
          content: [
            'You are Nemotron reasoning for a Hermes logistics operator.',
            'Return only JSON with summary, recommendation, and risk: low, medium, or high.',
            'Do not suggest paying carriers automatically. Settlement remains manual and gated.',
          ].join(' '),
        },
        {
          role: 'user',
          content: `Order ${input.orderId}: ${input.routeLabel}\nCarrier options:\n${compactCarrierList(input)}`,
        },
      ],
    };
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.cfg.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`nvidia_http_${res.status}`);
      const json = await res.json() as { id?: string; choices?: { message?: { content?: string } }[] };
      const content = json.choices?.[0]?.message?.content;
      if (!content) throw new Error('nvidia_empty_response');
      const parsed = parseReason(content);
      recordCost({ vendor: 'nvidia', op: 'reason', costRupiah: DEFAULT_COST_RUPIAH, ref: input.orderId });
      return { provider: 'nvidia', model: this.cfg.model, providerRef: json.id, ...parsed };
    } catch (e) {
      nlog.error({ err: e instanceof Error ? e.name : 'unknown', orderId: input.orderId }, 'nvidia reason failed');
      throw new Error('nvidia_reason_failed');
    }
  }
}

export function resolveNvidia(): NvidiaVendor {
  if (process.env.NVIDIA_LIVE !== 'true') return new StubNvidia();
  const apiKey = process.env.NVIDIA_API_KEY ?? '';
  const model = process.env.NVIDIA_MODEL ?? '';
  const missing = [
    !apiKey ? 'NVIDIA_API_KEY' : null,
    !model ? 'NVIDIA_MODEL' : null,
  ].filter((x): x is string => x !== null);
  if (missing.length) {
    throw new Error(`NVIDIA_LIVE=true but missing ${missing.join(', ')} — refusing to fall back to the stub`);
  }
  return new LiveNvidia({ apiKey, model, baseUrl: process.env.NVIDIA_BASE_URL || DEFAULT_BASE_URL });
}
