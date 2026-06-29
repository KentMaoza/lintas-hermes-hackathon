import type { ErrorEvent } from '@sentry/nextjs';
import { REDACT_PATHS, redactUrl, redactPiiText } from './redact';

/**
 * Sentry `beforeSend` PII scrubber. Reuses the SAME key contract as the pino logger
 * (lib/redact) so the two can't drift: any property whose key is PII
 * (phone / KTP / NPWP / coordinates / message body / token …) is redacted at ANY depth,
 * and cookies + auth headers + the user's IP/email are dropped outright. The opaque
 * `user.id` (an accountId — never a phone) is preserved for triage.
 *
 * This runs in BOTH the browser and server Sentry SDKs, so it stays dependency-free
 * (only the plain `REDACT_PATHS` array + an erased type import).
 */
const SENSITIVE_KEYS = new Set(REDACT_PATHS.map((p) => p.replace(/^\*\./, '').toLowerCase()));
const REDACTED = '[redacted]';
const MAX_DEPTH = 8;

function scrub(value: unknown, depth: number, seen: WeakSet<object>): void {
  if (depth > MAX_DEPTH || typeof value !== 'object' || value === null) return;
  const obj = value as Record<string, unknown>;
  if (seen.has(obj)) return;
  seen.add(obj);
  if (Array.isArray(obj)) {
    for (const item of obj) scrub(item, depth + 1, seen);
    return;
  }
  for (const key of Object.keys(obj)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) obj[key] = REDACTED;
    else scrub(obj[key], depth + 1, seen);
  }
}

export function sentryBeforeSend(event: ErrorEvent): ErrorEvent {
  if (event.user) {
    delete event.user.ip_address;
    delete (event.user as Record<string, unknown>).email;
    delete (event.user as Record<string, unknown>).username;
  }
  if (event.request) {
    delete event.request.cookies;
    delete event.request.query_string; // can carry ?phone=, coords, tokens
    if (typeof event.request.url === 'string') event.request.url = redactUrl(event.request.url);
    const h = event.request.headers as Record<string, unknown> | undefined;
    if (h) {
      delete h.cookie;
      delete h.authorization;
      delete h['x-forwarded-for'];
    }
  }
  // Free-text fields the key-walk can't reach: PII interpolated into an error MESSAGE, or a bearer
  // credential / order id in a URL. The app's own errors are stable codes, but a Prisma/runtime error
  // can echo a value, and /supir/<joinCode> + /kirim/<id> URLs carry a credential / id.
  if (typeof event.message === 'string') event.message = redactPiiText(event.message);
  for (const ex of event.exception?.values ?? []) {
    if (typeof ex.value === 'string') ex.value = redactPiiText(ex.value);
  }
  for (const bc of event.breadcrumbs ?? []) {
    if (typeof bc.message === 'string') bc.message = redactPiiText(bc.message);
    const d = bc.data as Record<string, unknown> | undefined;
    if (d) {
      if (typeof d.url === 'string') d.url = redactUrl(d.url);
      if (typeof d.to === 'string') d.to = redactUrl(d.to);
      if (typeof d.from === 'string') d.from = redactUrl(d.from);
    }
  }
  const seen = new WeakSet<object>();
  scrub(event.request, 0, seen);
  scrub(event.extra, 0, seen);
  scrub(event.contexts, 0, seen);
  scrub(event.breadcrumbs, 0, seen);
  scrub(event.tags, 0, seen);
  return event;
}
