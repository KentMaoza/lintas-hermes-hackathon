/**
 * PDP backstop key list — the SINGLE source of truth for "these keys carry personal data, never
 * let them reach a sink." Shared by the pino logger (lib/log) and the Sentry scrubber
 * (lib/sentry-scrub). Deliberately dependency-free (a plain array, no pino) so it is safe to import
 * into the CLIENT bundle — the Sentry browser SDK runs the same scrub — without dragging pino in.
 */
export const REDACT_PATHS = [
  'phone', 'toPhone', 'picPhone', 'driverPhone', 'acctNo', 'acctName',
  'ktpNo', 'npwp', 'nib', 'codeHash', 'signature_key', 'token', 'authorization',
  // M10: a chat message body is personal content (PDP) — a backstop so a careless
  // `{ body }`/`{ text }` can't leak the conversation.
  'body', 'text', '*.body', '*.text',
  'lat', 'lng', 'pickupLat', 'pickupLng', 'dropoffLat', 'dropoffLng',
  '*.phone', '*.toPhone', '*.picPhone', '*.driverPhone',
  '*.ktpNo', '*.npwp', '*.lat', '*.lng', '*.codeHash', '*.signature_key', '*.token',
];

/**
 * Mask sensitive DYNAMIC path segments before a URL leaves the app to a third party (Sentry /
 * PostHog). `/supir/<code>` is the no-login driver's BEARER CREDENTIAL; `/kirim/<id>` is an order id.
 * Also strips the query string + fragment (can carry `?phone=`, coordinates, tokens). Pure + dep-free
 * (used in the client bundle), so neither Sentry's `request.url` nor a PostHog `$current_url` ships
 * the credential. Key-walking can't reach inside a URL string, which is why this exists.
 */
export function redactUrl(input: string): string {
  return input
    .replace(/[?#].*$/, '')
    .replace(/\/supir\/[^/]+/gi, '/supir/[code]')
    .replace(/\/kirim\/[^/]+/gi, '/kirim/[orderId]');
}

/**
 * Redact long digit runs (phone / KTP-NIK / NPWP / bank account — all 8+ digits in this app's
 * normalized forms) from FREE TEXT, e.g. an exception MESSAGE that interpolated a value (the
 * key-based scrubber can't reach inside a string). Conservative over-redaction is acceptable — PDP
 * beats debuggability for a leaked number. App-thrown errors are stable codes; the vector is a
 * Prisma/runtime error echoing a value.
 */
export function redactPiiText(input: string): string {
  return input.replace(/\d{8,}/g, '[redacted]');
}
