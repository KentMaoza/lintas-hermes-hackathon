import * as Sentry from '@sentry/nextjs';

/**
 * Thin observability seam so the rest of the app depends on ONE module, not the Sentry SDK
 * directly. Both calls are no-ops when Sentry has no DSN (the default in dev/CI), so they are
 * safe to sprinkle into hot paths. PII is scrubbed centrally in `beforeSend` (lib/sentry-scrub).
 */

/** Report an UNEXPECTED exception (a real bug — expected domain errors are filtered out by the
 *  caller before this). `area` is a non-PII module tag (e.g. 'kirim', 'dashboard') for grouping. */
export function captureError(e: unknown, area?: string): void {
  Sentry.captureException(e, area ? { tags: { area } } : undefined);
}

/** Tag the current request scope with the opaque account id — NEVER the phone (PDP). */
export function tagActor(accountId: string): void {
  if (accountId) Sentry.setUser({ id: accountId });
}
