import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';

/**
 * Static ESM-interop guard for the WORKER's import graph.
 *
 * Regression: ISSUE-001 — `import { RtcRole, RtcTokenBuilder } from 'agora-token'` crashed the
 * worker (`tsx src/worker/index.ts`) at import time: agora-token is plain CommonJS with no exports
 * map, and Node's ESM loader could not statically detect its named exports. Webpack (next dev/build)
 * and vitest both interop-mask this, so typecheck/build/tests stayed green while the real worker
 * process — offer expiry, cascade, sweeps, payouts, the health heartbeat — was dead on arrival.
 * Found by /qa on 2026-06-10. Report: .gstack/qa-reports/qa-report-lintas-2026-06-10.md
 *
 * The guard is mechanical: no module in src/vendors (all of which the worker reaches via the
 * vendors barrel) may use a NAMED import from a known-CJS dependency; use a default import +
 * destructure instead (works under webpack, vitest, and Node's ESM loader alike).
 */
const VENDORS_DIR = new URL('.', import.meta.url);
// CJS-only deps (no ESM build / exports map) that the vendor seams wrap. Extend when a new one bites.
const CJS_DEPS = ['agora-token'];

const vendorSources = readdirSync(VENDORS_DIR)
  .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
  .map((f) => ({ file: f, src: readFileSync(new URL(f, VENDORS_DIR), 'utf8') }));

describe('worker ESM interop — no named imports from CJS-only deps in src/vendors', () => {
  for (const dep of CJS_DEPS) {
    it(`no vendor module uses a named import from '${dep}'`, () => {
      for (const { file, src } of vendorSources) {
        const named = new RegExp(String.raw`import\s*\{[^}]*\}\s*from\s*['"]${dep}['"]`);
        expect(named.test(src), `${file} uses a named import from ${dep} — crashes the worker under Node ESM`).toBe(false);
      }
    });
  }
});
