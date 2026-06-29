/**
 * Simulate a Stripe payment webhook for a DELIVERED order, so you can walk an order
 * all the way to `settled` + a carrier payout in dev (the real Stripe charge/confirm
 * is stubbed + gated on the legal decision 1.6, so the customer-payment step has
 * no real callback). This POSTs a correctly-signed webhook to your running dev server —
 * the SAME path Stripe would hit (signature verify → applyPaymentWebhook → customer_paid
 * → settled → payout). It does NOT bypass any app logic.
 *
 * Run:  pnpm sim:pay <orderId>        (= node --env-file=.env prisma/simulate-payment.cjs <orderId>)
 * e.g.  pnpm sim:pay ord_demoDelivered
 *
 * Requires: the dev server running (pnpm dev) + the order in `delivered` with an invoice
 * (an invoice is issued automatically at POD). The webhook signature uses STRIPE_WEBHOOK_SECRET
 * from .env (empty in dev — the stub verifies against the empty key; production must set it).
 */
const { createHmac } = require('node:crypto');
const { PrismaClient } = require('../src/generated/prisma');
const p = new PrismaClient();

const orderId = process.argv[2];
const BASE = (process.env.APP_BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || ''; // empty in dev (the stub verifies against it)

async function main() {
  if (!orderId) {
    console.error('Usage: pnpm sim:pay <orderId>   (e.g. pnpm sim:pay ord_demoDelivered)');
    process.exit(1);
  }
  const order = await p.order.findUnique({ where: { id: orderId }, select: { id: true, state: true } });
  if (!order) { console.error(`Order ${orderId} not found.`); process.exit(1); }
  const invoice = await p.invoice.findFirst({ where: { orderId }, select: { id: true, amount: true, state: true } });
  if (!invoice) {
    console.error(`No invoice for ${orderId} yet. Deliver the order first (driver POD) — the invoice is issued at delivery.`);
    process.exit(1);
  }
  if (order.state !== 'delivered') {
    console.error(`Order ${orderId} is "${order.state}", not "delivered". Only a delivered order can be settled by a payment webhook` + (order.state === 'settled' ? ' (this one is already settled).' : '.'));
    process.exit(order.state === 'settled' ? 0 : 1);
  }

  // Build the Stripe event exactly as applyPaymentWebhook expects:
  //   Stripe-Signature = HMAC_SHA256(timestamp + "." + rawBody, webhook_secret).
  const amount = Number(invoice.amount);
  const payload = {
    id: `evt_sim_${Date.now()}`,
    type: 'payment_intent.succeeded',
    data: {
      object: {
        id: `pi_sim_${invoice.id}`,
        amount_received: amount,
        currency: 'idr',
        status: 'succeeded',
        metadata: { orderId },
      },
    },
  };
  const rawBody = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = createHmac('sha256', WEBHOOK_SECRET).update(`${timestamp}.${rawBody}`).digest('hex');
  const stripeSignature = `t=${timestamp},v1=${signature}`;

  console.log(`→ POST ${BASE}/api/stripe/webhook  (order=${orderId}, amount=Rp ${amount.toLocaleString('id-ID')})`);
  let res;
  try {
    res = await fetch(`${BASE}/api/stripe/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Stripe-Signature': stripeSignature }, body: rawBody });
  } catch (e) {
    console.error(`Could not reach the dev server at ${BASE}. Is \`pnpm dev\` running?`, e.message);
    process.exit(1);
  }
  const body = await res.json().catch(() => ({}));
  console.log(`  ← ${res.status} ${JSON.stringify(body)}`);

  // Read back the resulting state so the outcome is visible.
  const [ord2, inv2, pay2] = await Promise.all([
    p.order.findUnique({ where: { id: orderId }, select: { state: true } }),
    p.invoice.findFirst({ where: { orderId }, select: { state: true } }),
    p.payout.findFirst({ where: { invoiceId: invoice.id }, select: { state: true, amount: true } }),
  ]);
  console.log(`\nResult: order=${ord2?.state} · invoice=${inv2?.state}` + (pay2 ? ` · payout=${pay2.state} (Rp ${Number(pay2.amount).toLocaleString('id-ID')})` : ' · payout=(none)'));
  if (ord2?.state === 'settled' && pay2) {
    console.log('✓ Settled. The customer now sees "Sampai & lunas"; the carrier + admin see a pending payout to disburse.');
  } else if (res.status !== 200) {
    console.log('✗ Not settled — see the response above.');
  }
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(async () => { await p.$disconnect(); });
