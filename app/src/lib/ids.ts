import { randomBytes } from 'node:crypto';
import { ID_PREFIXES, type EntityKey, type Id } from '@lintas/types';

// Crockford-ish base32 (no i/l/o/u) for readable, URL-safe random ids.
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

function token(bytes = 12): string {
  const buf = randomBytes(bytes);
  let out = '';
  for (let i = 0; i < buf.length; i++) out += ALPHABET[buf[i]! % 32]!;
  return out;
}

/** Generate a prefixed id, e.g. genId('carrier') -> "car_3f9k…" (DATA-MODEL §0). */
export function genId<K extends EntityKey>(entity: K): Id<(typeof ID_PREFIXES)[K]> {
  return `${ID_PREFIXES[entity]}_${token()}` as Id<(typeof ID_PREFIXES)[K]>;
}
