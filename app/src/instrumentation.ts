import * as Sentry from '@sentry/nextjs';
import { sentryBeforeSend } from '@/lib/sentry-scrub';

/**
 * Next.js server instrumentation (runs once per server/edge runtime start). Initializes Sentry for
 * the Node + Edge runtimes. NO-OP unless SENTRY_DSN is set, so dev/CI stay clean and the feature is
 * "off until configured" (mirrors the app's *_LIVE vendor flags). PII is stripped in beforeSend
 * (lib/sentry-scrub — the same key contract as the pino logger).
 */
export async function register(): Promise<void> {
  if (!process.env.SENTRY_DSN) return;
  if (process.env.NEXT_RUNTIME === 'nodejs' || process.env.NEXT_RUNTIME === 'edge') {
    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
      tracesSampleRate: 0.1,
      sendDefaultPii: false,
      beforeSend: sentryBeforeSend,
    });
  }
}

// Capture errors thrown inside nested React Server Components / route handlers (App Router).
export const onRequestError = Sentry.captureRequestError;
