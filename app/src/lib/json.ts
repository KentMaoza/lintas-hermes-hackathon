/**
 * BigInt-safe JSON helpers.
 *
 * Postgres money columns are BigInt (integer rupiah). `JSON.stringify` throws on
 * BigInt, and Next.js Route Handlers serialize via JSON — so convert BigInt →
 * string at the boundary. Establishing this once in M0 keeps every later
 * milestone that returns money from blowing up.
 */
function bigintReplacer(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? value.toString() : value;
}

export function stringifySafe(value: unknown): string {
  return JSON.stringify(value, bigintReplacer);
}

export function jsonSafe<T>(value: T): unknown {
  return JSON.parse(stringifySafe(value));
}

/** A JSON Response with BigInt rendered as a string. Use from Route Handlers. */
export function jsonResponse(data: unknown, init?: ResponseInit): Response {
  return new Response(stringifySafe(data), {
    ...init,
    headers: { 'content-type': 'application/json; charset=utf-8', ...(init?.headers ?? {}) },
  });
}
