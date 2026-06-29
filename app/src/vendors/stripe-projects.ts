import type { StripeProcurementInput, StripeProcurementResult, StripeProjectsVendor } from './types';
import { recordCost } from './cost-meter';
import { logger } from '@/lib/log';

const slog = logger('stripe-projects');
const ALLOWED_PROVIDERS = new Set(['nvidia', 'nemoclaw', 'stripe_test']);

function assertAllowed(input: StripeProcurementInput): void {
  if (!ALLOWED_PROVIDERS.has(input.provider)) throw new Error('provider_not_allowed');
  if (!Number.isFinite(input.amountRupiah) || input.amountRupiah < 0) throw new Error('bad_amount');
  if (!Number.isFinite(input.budgetLimitRupiah) || input.budgetLimitRupiah < 0) throw new Error('bad_budget');
  if (input.amountRupiah > input.budgetLimitRupiah) throw new Error('budget_exceeded');
}

export class StubStripeProjects implements StripeProjectsVendor {
  async requestProcurement(input: StripeProcurementInput): Promise<StripeProcurementResult> {
    assertAllowed(input);
    recordCost({ vendor: 'stripe', op: `procure:${input.provider}`, costRupiah: Math.round(input.amountRupiah), ref: input.ref });
    return { provider: 'stub', status: 'approved', providerRef: `stripe_stub_${Date.now()}` };
  }
}

class LiveStripeProjects implements StripeProjectsVendor {
  constructor(private readonly cfg: { secretKey: string; apiUrl: string }) {}

  async requestProcurement(input: StripeProcurementInput): Promise<StripeProcurementResult> {
    assertAllowed(input);
    try {
      const res = await fetch(this.cfg.apiUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.cfg.secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          provider: input.provider,
          purpose: input.purpose,
          amount_rupiah: Math.round(input.amountRupiah),
          ref: input.ref,
        }),
      });
      if (!res.ok) throw new Error(`stripe_projects_http_${res.status}`);
      const json = await res.json() as { id?: string };
      recordCost({ vendor: 'stripe', op: `procure:${input.provider}`, costRupiah: Math.round(input.amountRupiah), ref: input.ref });
      return { provider: 'stripe', status: 'approved', providerRef: json.id ?? `stripe_${Date.now()}` };
    } catch (e) {
      slog.error({ err: e instanceof Error ? e.name : 'unknown', provider: input.provider, ref: input.ref }, 'stripe projects procurement failed');
      throw new Error('stripe_projects_request_failed');
    }
  }
}

export function resolveStripeProjects(): StripeProjectsVendor {
  if (process.env.STRIPE_PROJECTS_LIVE !== 'true') return new StubStripeProjects();
  const secretKey = process.env.STRIPE_SECRET_KEY ?? '';
  const apiUrl = process.env.STRIPE_PROJECTS_API_URL ?? '';
  const missing = [
    !secretKey ? 'STRIPE_SECRET_KEY' : null,
    !apiUrl ? 'STRIPE_PROJECTS_API_URL' : null,
  ].filter((x): x is string => x !== null);
  if (missing.length) {
    throw new Error(`STRIPE_PROJECTS_LIVE=true but missing ${missing.join(', ')} — refusing to fall back to the stub`);
  }
  return new LiveStripeProjects({ secretKey, apiUrl });
}
