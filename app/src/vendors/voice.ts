// agora-token is plain CommonJS (no exports map); Node's ESM loader can't statically detect its
// named exports, so a named import crashes the worker (`tsx src/worker/index.ts`) at import time
// even though webpack/vitest interop masks it. Default-import + destructure works in all three.
import agoraToken from 'agora-token';
import type { VoiceVendor } from './types';

const { RtcRole, RtcTokenBuilder } = agoraToken;
import { recordCost } from './cost-meter';
import { logger } from '@/lib/log';

/**
 * Voice-calling vendor (in-app calls — DECISIONS D5 amended: voice yes, video no). Mirrors the
 * WhatsApp seam EXACTLY: a `Stub*` for dev, a `Live*` constructed ONLY when the flag + all creds
 * are present, a `resolve*()` that hard-errors on a missing cred (never a silent fall-back), and
 * `recordCost`. The token is minted SERVER-side; the App Certificate (a SECRET) is read ONLY here
 * and never leaves the server. NO recording API is imported or wired (D5/PDP: never store audio).
 */
const vlog = logger('voice');

// A call's token lifetime — generous; a 1:1 dispatch call is minutes, but a re-join after a drop
// must still be allowed. Both the token-expire and privilege-expire use this window.
export const VOICE_TOKEN_TTL_SEC = 3600;

/**
 * Dev stub: no real RTC connection. Mints a deterministic fake token so the call lifecycle +
 * history are fully testable without an Agora account; the client call sheet shows a clear
 * "mode dev — tidak tersambung" state instead of connecting. Token mint itself is free.
 */
class StubVoice implements VoiceVendor {
  readonly appId = 'stub-app-id';

  mintToken(channel: string, uid: number, ttlSec: number = VOICE_TOKEN_TTL_SEC): { token: string } {
    vlog.debug({ channel, uid, ttlSec }, 'stub voice token (dev — NOT a real RTC token)');
    recordCost({ vendor: 'voice', op: 'mintToken', costRupiah: 0, ref: channel });
    return { token: `stub-token-${channel}` };
  }
}

interface AgoraConfig {
  appId: string;
  appCertificate: string;
}

/**
 * Real Agora token minter. Constructed ONLY when AGORA_LIVE=true and BOTH creds are present
 * (see `resolveVoice`), so it can assume a valid config. `buildTokenWithUid` runs locally
 * (no network); the App Certificate is a secret used here only and is NEVER logged or returned.
 */
class LiveAgora implements VoiceVendor {
  constructor(private readonly cfg: AgoraConfig) {}

  get appId(): string {
    return this.cfg.appId;
  }

  mintToken(channel: string, uid: number, ttlSec: number = VOICE_TOKEN_TTL_SEC): { token: string } {
    // PUBLISHER — a 1:1 voice call: each party both publishes and subscribes audio.
    const token = RtcTokenBuilder.buildTokenWithUid(
      this.cfg.appId, this.cfg.appCertificate, channel, uid, RtcRole.PUBLISHER, ttlSec, ttlSec,
    );
    // Never log the certificate or the token (a credential — `token` is in REDACT_PATHS as a backstop).
    vlog.info({ channel, uid, ttlSec }, 'agora voice token minted');
    // Token mint is free; the participant-minute cost is metered at endCall (call-repo) from durationSec.
    recordCost({ vendor: 'voice', op: 'mintToken', costRupiah: 0, ref: channel });
    return { token };
  }
}

/**
 * Pick the minter. Stub by default (dev — no real connection, no creds needed). When AGORA_LIVE=true
 * the live minter requires BOTH the App ID and the App Certificate — a missing one is a HARD ERROR,
 * never a silent fall-back to the stub (which would hand the client a fake token while ops believed
 * calls were real). Exported so the flag + hard-error contract is unit-tested.
 */
export function resolveVoice(): VoiceVendor {
  if (process.env.AGORA_LIVE !== 'true') return new StubVoice();
  const appId = process.env.AGORA_APP_ID ?? '';
  const appCertificate = process.env.AGORA_APP_CERTIFICATE ?? '';
  const missing = [!appId && 'AGORA_APP_ID', !appCertificate && 'AGORA_APP_CERTIFICATE'].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(`AGORA_LIVE=true but missing ${missing.join(', ')} — refusing to fall back to the no-connection stub`);
  }
  return new LiveAgora({ appId, appCertificate });
}

export const voice: VoiceVendor = resolveVoice();
