/**
 * Single source of truth for the public production origin + contact email.
 *
 * Imported by `metadataBase` (layout), robots, sitemap, and every JSON-LD
 * `@id`/`url`/`email` so the canonical domain can't drift across files again
 * (it used to be a copy-pasted literal in ~8 modules). Change it HERE only.
 *
 * `NEXT_PUBLIC_SITE_URL` may override the origin for a staging/preview canonical;
 * unset (the normal case) it falls back to the production domain, so it's always
 * correct without any deploy config.
 *
 * NOTE: static files cannot import this — keep them in sync by hand when this
 * changes: `app/public/llms.txt` and the `team@…` address in any non-TS surface.
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? 'https://lintasjalur.com').replace(/\/+$/, '');

export const SITE_EMAIL = 'team@lintasjalur.com';
