import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Static import-guard for the in-app messaging gate (DECISIONS 1.11 asks for the gate to be
 * STRUCTURAL, "enforced by an invariant, not a comment"). The system channel adds an auto-posting
 * write path fired from domain events — exactly where a future "you have a Lintas message"
 * WhatsApp/push would be bolted on — so we assert, mechanically, that the messaging + system-channel
 * writer modules import NO outbound vendor. Any push must be a SEPARATE, explicitly-1.11-gated module.
 *
 * Also guards the import-cycle rule (BUILD-PLAN-CHAT-WHATSAPP.md): system-channel-repo must NOT
 * import messaging-repo or customer-repo, or settlement-repo calling postSystemMessage would recreate
 * the Wave-2-removed settlement→messaging-repo→customer-repo→settlement-repo cycle.
 */
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const importsVendor = (src: string) => /from\s+['"]@\/vendors/.test(src) || /from\s+['"]\.\.?\/vendors/.test(src);

describe('1.11 structural gate — messaging + system channel import no outbound vendor', () => {
  for (const f of ['./messaging.ts', './messaging-repo.ts', './system-channel-repo.ts', './system-notify.ts', './message-throttle.ts', './throttle-window.ts']) {
    it(`${f} imports no @/vendors`, () => {
      expect(importsVendor(read(f))).toBe(false);
    });
  }
});

describe('1.11 structural gate — call-repo vendor allowlist (voice + cost-meter only)', () => {
  // call-repo is the one messaging-adjacent module the gate DELIBERATELY exempts (it mints Agora
  // voice tokens + meters cost), so a "no @/vendors" assertion can't apply. Instead pin its allowlist
  // positively: any future `@/vendors/whatsapp`/push import here would cross 1.11 — fail the build.
  const ALLOWED = new Set(['voice', 'cost-meter']);
  it('call-repo.ts imports only @/vendors/{voice,cost-meter}', () => {
    const src = read('./call-repo.ts');
    const imported = [...src.matchAll(/from\s+['"](?:@\/|\.\.?\/)vendors\/([\w-]+)['"]/g)].map((m) => m[1]!);
    expect(imported.length).toBeGreaterThan(0); // sanity: it does import vendors (else the regex is wrong)
    for (const v of imported) expect(ALLOWED.has(v)).toBe(true);
  });
});

describe('system-channel-repo cycle safety', () => {
  const src = read('./system-channel-repo.ts');
  it('does not import messaging-repo (would form a cycle via customer-repo→settlement-repo)', () => {
    expect(/from\s+['"]@\/lib\/messaging-repo['"]/.test(src)).toBe(false);
  });
  it('does not import customer-repo (the cycle linchpin)', () => {
    expect(/from\s+['"]@\/lib\/customer-repo['"]/.test(src)).toBe(false);
  });
});
