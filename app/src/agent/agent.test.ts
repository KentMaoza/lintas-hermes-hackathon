import { describe, it, expect } from 'vitest';
import { AGENT_TOOLS, sanitizeAgentSummary } from './tools';

describe('Hermes agent tool registry', () => {
  it('exposes the sidecar tools in deterministic order', () => {
    expect(Object.keys(AGENT_TOOLS)).toEqual([
      'readPendingOrders',
      'readCarrierCapacity',
      'rankCarrierOptions',
      'draftOpsDecision',
      'postCarrierSystemNotice',
      'recordAgentBudgetEvent',
      'requestStripeProcurement',
    ]);
  });

  it('redacts long digit runs from audit summaries', () => {
    const out = sanitizeAgentSummary('Call 081234567890, KTP 3276010101010001, route Balikpapan -> Samarinda');
    expect(out).toContain('[redacted]');
    expect(out).toContain('Balikpapan -> Samarinda');
    expect(out).not.toMatch(/\d{8,}/);
  });
});
