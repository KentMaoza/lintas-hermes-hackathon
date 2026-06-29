import { sentryBeforeSend } from '@/lib/sentry-scrub';

/**
 * Browser Sentry init (App Router client instrumentation). The SDK is LAZY-imported ONLY when
 * NEXT_PUBLIC_SENTRY_DSN is set, so when Sentry is off there is ZERO First-Load bundle cost (the
 * cheap-phone pilot constraint) — nothing Sentry ships in the initial chunks. Trade-off: client
 * error capture begins a few hundred ms after load (once the async chunk resolves) rather than at
 * t=0, which is fine for a pilot. Session REPLAY stays OFF (PostHog owns replay, with input
 * masking); PII is stripped in beforeSend (lib/sentry-scrub).
 */
if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
  void import('@sentry/nextjs').then((Sentry) => {
    Sentry.init({
      dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
      environment: process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
      tracesSampleRate: 0.1,
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 0,
      sendDefaultPii: false,
      beforeSend: sentryBeforeSend,
    });
  });
}
