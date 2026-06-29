import { randomBytes } from 'node:crypto';

const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';

function token(bytes = 12): string {
  const buf = randomBytes(bytes);
  let out = '';
  for (let i = 0; i < buf.length; i++) out += ALPHABET[buf[i]! % 32]!;
  return out;
}

export function agentId(prefix: 'agt' | 'aac' | 'abe'): string {
  return `${prefix}_${token()}`;
}
