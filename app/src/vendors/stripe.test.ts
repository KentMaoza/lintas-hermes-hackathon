import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { stripe } from './stripe';

function signedHook(body: object, secret = '') {
  const rawBody = JSON.stringify(body);
  const timestamp = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return { rawBody, signature: `t=${timestamp},v1=${sig}` };
}

describe('Stripe payment vendor', () => {
  it('stub creates a reusable payment reference', async () => {
    const r = await stripe.createCharge({ orderId: 'ord_1', amountRupiah: 100_000n, method: 'payment_intent' }, 'inv_1');
    expect(r.provider).toBe('stub');
    expect(r.chargeRef).toMatch(/^stripe_stub_pi_/);
    expect(r.paymentRef).toMatch(/^stripe_test_/);
  });

  it('verifies and parses signed payment_intent.succeeded events', () => {
    const hook = signedHook({
      id: 'evt_1',
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_1', amount_received: 13000000, metadata: { orderId: 'ord_1' } } },
    });
    expect(stripe.verifyWebhookSignature(hook)).toBe(true);
    expect(stripe.parsePaymentEvent(hook)).toEqual({
      orderId: 'ord_1',
      amountRupiah: 13_000_000n,
      paid: true,
      providerRef: 'pi_1',
      eventType: 'payment_intent.succeeded',
    });
  });

  it('rejects forged signatures', () => {
    const hook = signedHook({
      id: 'evt_1',
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_1', amount_received: 13000000, metadata: { orderId: 'ord_1' } } },
    });
    expect(stripe.verifyWebhookSignature({ ...hook, signature: 't=1,v1=forged' })).toBe(false);
  });
});
