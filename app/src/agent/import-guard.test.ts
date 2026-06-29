import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('Hermes sidecar import guards', () => {
  it('agent tools do not import outbound messaging vendors', () => {
    const src = read('./tools.ts');
    expect(/vendors\/whatsapp|@\/vendors\/whatsapp/.test(src)).toBe(false);
  });

  it('Stripe Projects cannot import settlement mutation paths', () => {
    const src = read('../vendors/stripe-projects.ts');
    expect(/settlement-repo|applyPaymentWebhook|disbursePayout|resolvePayout|holdPayout/.test(src)).toBe(false);
    expect(/\bprisma\.(invoice|payout)\b/.test(src)).toBe(false);
  });
});
