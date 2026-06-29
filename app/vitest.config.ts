import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

// Unit tests only (src/). The Playwright suite under e2e/ is run separately via
// `pnpm test:e2e` and must not be collected by vitest.
export default defineConfig({
  resolve: {
    alias: {
      // Match the "@/*" -> "./src/*" path alias from tsconfig.json so test files
      // (and the modules they import) resolve the same way Next/tsc do.
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    include: ['src/**/*.{test,spec}.{ts,tsx}'],
    exclude: ['e2e/**', 'node_modules/**', '.next/**', 'src/generated/**'],
    // DB-gated integration tests (*.integration.test.ts) all share the one local
    // `lintas` database, and sourcing reads ALL verified carriers — so two test
    // files running in parallel would see each other's seeded carriers and make
    // cascade/soft-lock assertions flaky. Run test files serially; the unit suite
    // is tiny so the cost is negligible, and the integration suite is correct by
    // default (no --no-file-parallelism flag to remember).
    fileParallelism: false,
  },
});
