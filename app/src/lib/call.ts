/**
 * In-app voice calling (DECISIONS D5 amended — voice yes, video no) — pure domain logic
 * (DB-free, unit-tested). Companion to call-repo.ts (the DB lifecycle) the way messaging.ts is
 * to messaging-repo.ts.
 *
 * A call lives on an existing M10 Thread; the Agora channel = the thread id. NAME-ONLY both
 * sides (1.7) — these helpers never touch a phone. NO recording (D5/PDP) — there is no audio here.
 * 1.11: this module imports NO outbound vendor; the ring is in-app poll only.
 */
export type CallRole = 'carrier' | 'driver' | 'customer';

/** Call lifecycle. `ringing`/`answered` are ACTIVE; the rest are terminal. */
export type CallState = 'ringing' | 'answered' | 'ended' | 'missed' | 'declined' | 'failed';

/** Terminal outcomes an endCall can record (callId already exists). */
export type CallOutcome = 'ended' | 'missed' | 'declined' | 'failed';
export const CALL_OUTCOMES: readonly CallOutcome[] = ['ended', 'missed', 'declined', 'failed'] as const;
export function isCallOutcome(s: string): s is CallOutcome {
  return (CALL_OUTCOMES as readonly string[]).includes(s);
}

const ACTIVE_CALL_STATES: readonly CallState[] = ['ringing', 'answered'] as const;
/** A call that occupies the thread (only one allowed at a time — the start guard). */
export function isCallActive(state: CallState | string): boolean {
  return (ACTIVE_CALL_STATES as readonly string[]).includes(state);
}

/**
 * A stable, distinct Agora uid per role so the two parties in any 1:1 thread never collide
 * (carrier↔driver → 1,2 ; carrier↔customer → 1,3). A uid must be a positive 32-bit int.
 */
export function uidForRole(role: CallRole | string): number {
  return role === 'carrier' ? 1 : role === 'driver' ? 2 : role === 'customer' ? 3 : 9;
}

/** Duration of a connected call (answeredAt → endedAt), in whole seconds. Null if it never connected. */
export function computeDurationSec(answeredAt: Date | string | null, endedAt: Date | string | null): number | null {
  if (!answeredAt || !endedAt) return null;
  const ms = new Date(endedAt).getTime() - new Date(answeredAt).getTime();
  if (!Number.isFinite(ms)) return null;
  return Math.max(0, Math.round(ms / 1000));
}

/** "3 min" / "45 sec" / "1 hr 5 min" — a compact English duration for the call-history line. */
export function callDurationLabel(durationSec: number | null | undefined): string {
  if (durationSec == null || durationSec < 0) return '';
  const s = Math.round(durationSec);
  if (s < 60) return `${s} sec`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h} hr ${rem} min` : `${h} hr`;
}

/**
 * The inline conversation line for a finished call (V5 history), from the callee's/viewer's angle:
 * "📞 Voice call · 3 mnt" when connected, "📞 Missed" / "📞 Declined" / "📞 Failed" otherwise.
 * Pure (no timestamp formatting — the caller renders the time with its locale/zone).
 */
export function callSummaryLabel(state: CallState | string, durationSec: number | null | undefined): string {
  switch (state) {
    case 'ended': {
      const d = callDurationLabel(durationSec);
      return d ? `📞 Voice call · ${d}` : '📞 Voice call';
    }
    case 'missed': return '📞 Missed';
    case 'declined': return '📞 Declined';
    case 'failed': return '📞 Call failed';
    case 'ringing': return '📞 Calling...';
    case 'answered': return '📞 Call in progress';
    default: return '📞 Voice call';
  }
}

/** English for a call error code (client; never a raw code). */
export function callErrorMessage(code: string): string {
  const M: Record<string, string> = {
    forbidden: 'You do not have access to this conversation.',
    thread_closed: 'This conversation is closed, so calls are unavailable.',
    thread_not_found: 'Conversation not found.',
    not_dispatched: 'Calls are available after the carrier accepts the order.',
    call_in_progress: 'There is already an active call in this conversation.',
    call_not_found: 'Call not found.',
    unknown_error: 'Could not call. Try again.',
  };
  return M[code] ?? 'Could not call. Try again.';
}
