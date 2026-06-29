import pino from 'pino';
import { REDACT_PATHS } from './redact';

/**
 * Structured logging (pino) — one JSON line per event in prod (machine-parseable for log
 * aggregation), pretty in dev, silent under tests. Use `logger('<mod>')` for a child logger
 * tagged with its module, so every line is attributable (mod = worker / reputation / webhook /
 * cost / …) and greppable.
 *
 * PDP: personal data (phone / KTP / NPWP / coordinates) must NEVER reach a log sink. The real
 * rule is "log ids (orderId / carrierId / shipmentId), not people"; the redaction below is a
 * backstop that censors those keys if one ever slips into a log object.
 *
 * Context detection: tests run silent + transport-free (a pino-pretty worker thread would slow
 * and flake the vitest suite); dev is pretty; prod is plain JSON. Override with LOG_LEVEL.
 */

const isTest = Boolean(process.env.VITEST) || process.env.NODE_ENV === 'test';
const isDev = !isTest && process.env.NODE_ENV !== 'production';
const level = process.env.LOG_LEVEL ?? (isTest ? 'silent' : isDev ? 'debug' : 'info');

/** PDP backstop key list — the keys to censor if one ever slips into a log object. The list now
 *  lives dependency-free in ./redact so the Sentry scrubber (lib/sentry-scrub) can reuse the SAME
 *  contract without pulling pino into the client bundle. Re-exported here so existing `@/lib/log`
 *  importers + the log.test.ts contract test keep working. */
export { REDACT_PATHS };

export const log = pino({
  level,
  redact: { paths: REDACT_PATHS, censor: '[redacted]' },
  serializers: { err: pino.stdSerializers.err }, // a logged `{ err }` → { type, message, stack }
  // Pretty only in dev (pino-pretty is a devDependency). Plain JSON in prod; nothing under tests.
  ...(isDev ? { transport: { target: 'pino-pretty', options: { translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname' } } } : {}),
});

/** A child logger tagged with its module name. e.g. `const l = logger('worker')`. */
export function logger(mod: string): pino.Logger {
  return log.child({ mod });
}
