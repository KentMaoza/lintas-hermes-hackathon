/**
 * Client-side error reporting (monitoring Item 1). Lazy-loads the Sentry browser SDK ONLY when
 * NEXT_PUBLIC_SENTRY_DSN is set, so when Sentry is off there is ZERO First-Load bundle cost
 * (important for cheap-phone pilot users) — the SDK is a separate async chunk. PII is scrubbed in
 * beforeSend (lib/sentry-scrub), shared with the server. Pairs with the lazy init in
 * instrumentation-client.ts (same singleton, same chunk).
 */
export function captureClientError(e: unknown): void {
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return;
  void import('@sentry/nextjs').then((Sentry) => Sentry.captureException(e));
}
