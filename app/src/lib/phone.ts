/** Normalize an Indonesian phone number to +62XXXXXXXX, or null if implausible. */
export function normalizePhone(raw: string): string | null {
  let n = raw.replace(/[^\d+]/g, '').replace(/^\+/, '');
  if (n.startsWith('0')) n = '62' + n.slice(1);
  if (!n.startsWith('62')) return null;
  if (n.length < 10 || n.length > 15) return null;
  return '+' + n;
}
