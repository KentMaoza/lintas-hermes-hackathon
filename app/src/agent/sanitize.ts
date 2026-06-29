import { redactPiiText } from '@/lib/redact';

export function sanitizeAgentSummary(input: string, limit = 320): string {
  return redactPiiText(input).replace(/\s+/g, ' ').trim().slice(0, limit);
}
