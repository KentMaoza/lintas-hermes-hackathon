'use client';

import { useEffect } from 'react';
import { redactUrl, redactPiiText } from '@/lib/redact';

/**
 * PostHog (product analytics + session replay) — monitoring Item 4. NO-OP unless
 * NEXT_PUBLIC_POSTHOG_KEY is set, and the SDK is LAZY-imported so when PostHog is off nothing loads
 * into the bundle (mirrors the lazy Agora chunk). PDP-critical config:
 *  - `maskAllInputs`: session replay NEVER records what users TYPE (KTP/NPWP/phone/bank on /gabung,
 *    the OTP on /masuk).
 *  - `person_profiles: 'identified_only'` + anonymous by default — we never identify by phone. (An
 *    opaque-accountId identify can be added later by passing it from a server boundary.)
 *  - ingestion is reverse-proxied through /ingest (next.config rewrites → PostHog EU) so it is
 *    first-party (dodges ad-blockers) and personal data stays in the EU region.
 */
let initialized = false;

export function PostHogInit(): null {
  useEffect(() => {
    const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
    if (!key || initialized) return;
    initialized = true;
    void import('posthog-js').then(({ default: posthog }) => {
      posthog.init(key, {
        api_host: '/ingest',
        ui_host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
        person_profiles: 'identified_only',
        capture_pageview: true,
        session_recording: { maskAllInputs: true },
        // PDP: strip the bearer-credential join code / order ids out of captured URLs, and any
        // digit-run PII out of autocaptured element text/href, before events leave the browser.
        // maskAllInputs only covers typed input VALUES in replay — NOT pageview URLs or $el_text.
        sanitize_properties: (props) => {
          for (const k of ['$current_url', '$pathname', '$referrer', '$initial_current_url', '$initial_pathname']) {
            if (typeof props[k] === 'string') props[k] = redactUrl(props[k]);
          }
          if (typeof props.$el_text === 'string') props.$el_text = redactPiiText(props.$el_text);
          if (typeof props.$el_href === 'string') props.$el_href = redactUrl(props.$el_href);
          return props;
        },
      });
    });
  }, []);
  return null;
}
