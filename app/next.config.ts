import type { NextConfig } from 'next';
import { withSentryConfig } from '@sentry/nextjs';

// --- Response security headers (CSO Tier-2: CSP + HSTS) ---------------------------------------------
const isProd = process.env.NODE_ENV === 'production';

// Content-Security-Policy allowlist, grounded in what the browser actually loads cross-origin:
//   • OSM map tiles (Leaflet — MapPinPicker / TrackMap)        → img/connect *.tile.openstreetmap.org
//   • PostHog (/ingest) + Sentry (/monitoring tunnel)          → same-origin 'self' (reverse-proxied)
//   • Sentry direct-send fallback when no tunnel is configured → connect *.sentry.io
//   • Agora voice RTC (only when AGORA_LIVE)                    → connect *.agora.io / *.sd-rtn.com (https + wss)
//   • Stripe payment pages (once real collect is wired)        → script/frame js/checkout.stripe.com, connect api.stripe.com
//   • next/font self-hosts the fonts; Leaflet CSS is bundled   → 'self'
// 'unsafe-inline' is required for script (Next's inline bootstrap + the JSON-LD blocks — there is no
// nonce middleware) and style (the inline style={} attrs + Leaflet's inline styles); nonces are the
// future hardening. 'unsafe-eval' is dev-only (HMR / react-refresh).
const CSP = [
  `default-src 'self'`,
  `base-uri 'self'`,
  `object-src 'none'`,
  `frame-ancestors 'none'`,
  `form-action 'self'`,
  `img-src 'self' data: blob: https://*.tile.openstreetmap.org https://*.r2.cloudflarestorage.com`,
  `script-src 'self' 'unsafe-inline'${isProd ? '' : " 'unsafe-eval'"} https://js.stripe.com https://checkout.stripe.com`,
  `style-src 'self' 'unsafe-inline'`,
  `font-src 'self' data:`,
  `connect-src 'self' https://*.tile.openstreetmap.org https://*.r2.cloudflarestorage.com https://*.sentry.io https://*.agora.io wss://*.agora.io https://*.sd-rtn.com wss://*.sd-rtn.com https://api.stripe.com`,
  `frame-src 'self' https://js.stripe.com https://checkout.stripe.com`,
  `worker-src 'self' blob:`,
  `manifest-src 'self'`,
  ...(isProd ? ['upgrade-insecure-requests'] : []),
].join('; ');

// Ship REPORT-ONLY by default — it blocks nothing, only reports would-be violations to the browser
// console, so the allowlist can be confirmed against real traffic. Flip to enforcing with CSP_ENFORCE=true
// once the reports are clean.
const CSP_HEADER = process.env.CSP_ENFORCE === 'true' ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Workspace packages are shipped as TypeScript source; let Next transpile them.
  transpilePackages: ['@lintas/types', '@lintas/parser', '@lintas/classifier'],
  // Keep pino out of the server bundle — its dev pretty transport spawns a worker thread the
  // bundler shouldn't trace into; left as a runtime require (lib/log.ts).
  serverExternalPackages: ['pino', 'pino-pretty', '@aws-sdk/client-s3', '@aws-sdk/s3-request-presigner'],
  // Security response headers. CSP ships report-only (set CSP_ENFORCE=true to enforce once reports are
  // clean); HSTS is PROD-ONLY — never send it over http://localhost or the browser forces https on every
  // localhost port and breaks other local dev servers. `preload` is the target state but is inert until
  // you submit the domain at hstspreload.org (a deliberate, hard-to-undo step; needs ALL subdomains on
  // https). microphone=(self) is required by in-app Agora voice (was () — fully blocked).
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'geolocation=(self), camera=(), microphone=(self), payment=()' },
          { key: CSP_HEADER, value: CSP },
          ...(isProd
            ? [{ key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' }]
            : []),
        ],
      },
    ];
  },
};

// Wire the PostHog EU reverse-proxy ONLY when PostHog is configured, so when it's off there is no
// /ingest proxy and no app-wide trailing-slash behavior change (a complete no-op — symmetry with the
// other monitoring features). The browser SDK posts to /ingest (api_host); these forward to PostHog EU.
if (process.env.NEXT_PUBLIC_POSTHOG_KEY) {
  nextConfig.skipTrailingSlashRedirect = true;
  nextConfig.rewrites = async () => [
    { source: '/ingest/static/:path*', destination: 'https://eu-assets.i.posthog.com/static/:path*' },
    { source: '/ingest/:path*', destination: 'https://eu.i.posthog.com/:path*' },
  ];
}

// Wrap with Sentry ONLY when configured (a DSN or an upload auth token is present), so dev/CI
// builds stay plain and the feature is "off until configured". withSentryConfig adds build-time
// source-map upload + the /monitoring tunnel (first-party → dodges ad-blockers) and preserves the
// headers() above.
const sentryEnabled = Boolean(process.env.SENTRY_DSN || process.env.SENTRY_AUTH_TOKEN);

export default sentryEnabled
  ? withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      silent: !process.env.CI,
      widenClientFileUpload: true,
      tunnelRoute: '/monitoring',
      disableLogger: true,
    })
  : nextConfig;
