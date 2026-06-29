import { createHmac, timingSafeEqual } from 'node:crypto';
import type {
  ChargeInput,
  ChargeResult,
  DisburseInput,
  DisburseResult,
  StripePaymentEvent,
  StripePaymentWebhook,
  StripeVendor,
} from './types';
import { recordCost } from './cost-meter';

const STRIPE_SIGNATURE_TOLERANCE_SEC = 300;

function parseSignatureHeader(header: string): { timestamp: string | null; signatures: string[] } {
  const parts = header.split(',').map((p) => p.trim());
  const timestamp = parts.find((p) => p.startsWith('t='))?.slice(2) ?? null;
  const signatures = parts.filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  return { timestamp, signatures };
}

function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

function webhookSecret(): string {
  const secret = process.env.STRIPE_WEBHOOK_SECRET ?? '';
  if (!secret && process.env.NODE_ENV === 'production') {
    throw new Error('STRIPE_WEBHOOK_SECRET is not set — refusing to verify a Stripe webhook signature');
  }
  return secret;
}

function amountFromStripeObject(obj: Record<string, unknown>): bigint | null {
  const value = obj.amount_received ?? obj.amount_total ?? obj.amount;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return BigInt(Math.round(value));
}

function orderIdFromStripeObject(obj: Record<string, unknown>): string | null {
  const metadata = obj.metadata;
  if (!metadata || typeof metadata !== 'object') return null;
  const md = metadata as Record<string, unknown>;
  const orderId = md.orderId ?? md.order_id;
  return typeof orderId === 'string' && orderId ? orderId : null;
}

class StubStripe implements StripeVendor {
  async createCharge(input: ChargeInput, ref?: string): Promise<ChargeResult> {
    recordCost({ vendor: 'stripe', op: `payment_intent:${input.method}`, costRupiah: 0, ref: ref ?? input.orderId });
    const ts = Date.now();
    return {
      provider: 'stub',
      chargeRef: `stripe_stub_pi_${ts}`,
      paymentRef: `stripe_test_${String(ts).slice(-10)}`,
      status: 'pending',
    };
  }

  async disburse(input: DisburseInput, ref?: string): Promise<DisburseResult> {
    recordCost({ vendor: 'stripe', op: 'transfer', costRupiah: 0, ref: ref ?? input.payoutId });
    return { provider: 'stub', disbursementRef: `stripe_stub_tr_${Date.now()}`, status: 'queued' };
  }

  verifyWebhookSignature(hook: StripePaymentWebhook): boolean {
    const { timestamp, signatures } = parseSignatureHeader(hook.signature);
    if (!timestamp || signatures.length === 0) return false;
    const ts = Number(timestamp);
    if (!Number.isFinite(ts)) return false;
    if (Math.abs(Date.now() / 1000 - ts) > STRIPE_SIGNATURE_TOLERANCE_SEC) return false;

    const expected = createHmac('sha256', webhookSecret())
      .update(`${timestamp}.${hook.rawBody}`)
      .digest('hex');
    return signatures.some((sig) => safeEqualHex(sig, expected));
  }

  parsePaymentEvent(hook: StripePaymentWebhook): StripePaymentEvent | null {
    let evt: { id?: unknown; type?: unknown; data?: { object?: Record<string, unknown> } };
    try {
      evt = JSON.parse(hook.rawBody) as typeof evt;
    } catch {
      return null;
    }
    const eventType = typeof evt.type === 'string' ? evt.type : '';
    const obj = evt.data?.object;
    if (!obj) return null;
    const orderId = orderIdFromStripeObject(obj);
    const amountRupiah = amountFromStripeObject(obj);
    if (!orderId || amountRupiah == null) return null;
    const providerRef = typeof obj.id === 'string' ? obj.id : typeof evt.id === 'string' ? evt.id : `stripe_evt_${Date.now()}`;
    return {
      orderId,
      amountRupiah,
      paid: eventType === 'payment_intent.succeeded' || eventType === 'checkout.session.completed',
      providerRef,
      eventType,
    };
  }
}

export const stripe: StripeVendor = new StubStripe();
