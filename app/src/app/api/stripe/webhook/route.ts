import { jsonResponse } from '@/lib/json';
import { applyPaymentWebhook } from '@/lib/settlement-repo';
import type { StripePaymentWebhook } from '@/vendors';

/**
 * Stripe payment webhook. Signature verification happens inside
 * applyPaymentWebhook before any state changes — `customer_paid` is set only from
 * this path, never from a client callback. Idempotent: Stripe may re-deliver, and
 * a duplicate resolves to a no-op.
 */
export async function POST(req: Request): Promise<Response> {
  const signature = req.headers.get('stripe-signature') ?? '';
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return jsonResponse({ error: 'invalid_body' }, { status: 400 });
  }
  const hook: StripePaymentWebhook = { rawBody, signature };
  const r = await applyPaymentWebhook(hook);
  if (!r.ok) {
    return jsonResponse({ error: r.error }, { status: r.error === 'bad_signature' ? 403 : 404 });
  }
  return jsonResponse({ ok: true, applied: r.applied });
}
