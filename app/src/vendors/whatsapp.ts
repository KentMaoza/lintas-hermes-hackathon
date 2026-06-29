import type { WhatsAppVendor } from './types';
import { recordCost } from './cost-meter';
import { logger } from '@/lib/log';

const wlog = logger('whatsapp');

/**
 * Stub WhatsApp Cloud API wrapper (M0). Does NOT send real messages — it logs,
 * so the OTP flow is completable in dev with no WhatsApp credentials (also keeps
 * M0 from processing real personal data). Swap for the real client later.
 */
class StubWhatsApp implements WhatsAppVendor {
  async sendOtp(toPhone: string, code: string, ref?: string): Promise<{ messageId: string }> {
    // Stub: the code is logged (deliberately) so dev login works by reading it from the console.
    // The phone is NOT logged (PDP). The real vendor will never log the code.
    wlog.info({ code, ref }, 'stub OTP — dev login, type this code');
    recordCost({ vendor: 'whatsapp', op: 'sendOtp', costRupiah: 3000, ref });
    return { messageId: `stub_${Date.now()}` };
  }

  async sendText(toPhone: string, body: string, ref?: string): Promise<{ messageId: string }> {
    // Drop the phone (PDP) + the body (may carry route/contact); the ref ties it to a shipment.
    wlog.debug({ ref }, 'stub text sent');
    recordCost({ vendor: 'whatsapp', op: 'sendText', costRupiah: 3000, ref });
    return { messageId: `stub_${Date.now()}` };
  }
}

const WA_TIMEOUT_MS = 10_000;

interface WaConfig {
  apiVersion: string;
  token: string;
  phoneId: string;
  template: string;
  lang: string;
  withButton: boolean;
}

/**
 * Real WhatsApp Cloud API sender. Constructed ONLY when WHATSAPP_LIVE=true and ALL creds
 * are present (see `resolveWhatsApp`), so it can assume a valid config. OTP goes out as an
 * approved Authentication-category template; the code is NEVER logged (PDP). The driver
 * relay (`sendText`) deliberately stays stubbed — it is business-initiated and needs its
 * own approved template, so flipping the flag can't start sending un-templated relay texts.
 */
class LiveWhatsApp implements WhatsAppVendor {
  constructor(private readonly cfg: WaConfig) {}

  async sendOtp(toPhone: string, code: string, ref?: string): Promise<{ messageId: string }> {
    const components: Array<Record<string, unknown>> = [
      { type: 'body', parameters: [{ type: 'text', text: code }] },
    ];
    // Auth templates created with a copy-code/OTP button also need the code on that button.
    if (this.cfg.withButton) {
      components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] });
    }
    const payload = {
      messaging_product: 'whatsapp',
      to: toPhone.replace(/^\+/, ''), // Cloud API wants digits only
      type: 'template',
      template: { name: this.cfg.template, language: { code: this.cfg.lang }, components },
    };

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), WA_TIMEOUT_MS);
    try {
      const res = await fetch(`https://graph.facebook.com/${this.cfg.apiVersion}/${this.cfg.phoneId}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.cfg.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        // Never log the code or phone (PDP) — only the status + ref.
        wlog.error({ ref, status: res.status }, 'whatsapp OTP send rejected');
        throw new Error(`whatsapp_send_failed_${res.status}`);
      }
      const data = (await res.json()) as { messages?: { id?: string }[] };
      recordCost({ vendor: 'whatsapp', op: 'sendOtp', costRupiah: 600, ref }); // only delivered sends are billable
      return { messageId: data.messages?.[0]?.id ?? 'unknown' };
    } catch (e) {
      // Re-throw our own clean status error; normalize network/timeout (AbortError) + a
      // malformed body into the same typed failure so the caller can surface it cleanly.
      if (e instanceof Error && e.message.startsWith('whatsapp_send_failed')) throw e;
      wlog.error({ ref, err: e instanceof Error ? e.name : 'unknown' }, 'whatsapp OTP send error (network/timeout)');
      throw new Error('whatsapp_send_failed');
    } finally {
      clearTimeout(timer);
    }
  }

  async sendText(toPhone: string, body: string, ref?: string): Promise<{ messageId: string }> {
    // Relay stays stubbed in live mode ("real OTP, everything else stubbed").
    wlog.info({ ref }, 'whatsapp live: relay sendText skipped (OTP-only live mode)');
    return { messageId: `skipped_${Date.now()}` };
  }
}

/**
 * Pick the sender. Stub by default (dev logs the code). When WHATSAPP_LIVE=true the live
 * sender requires ALL creds — a missing one is a hard error, NOT a silent fall-back to the
 * stub, which would log OTP codes (a PDP leak) while ops believes sends are real.
 */
function resolveWhatsApp(): WhatsAppVendor {
  if (process.env.WHATSAPP_LIVE !== 'true') return new StubWhatsApp();
  const token = process.env.WHATSAPP_TOKEN ?? '';
  const phoneId = process.env.WHATSAPP_PHONE_ID ?? '';
  const template = process.env.WHATSAPP_OTP_TEMPLATE ?? '';
  const missing = [
    !token && 'WHATSAPP_TOKEN',
    !phoneId && 'WHATSAPP_PHONE_ID',
    !template && 'WHATSAPP_OTP_TEMPLATE',
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(`WHATSAPP_LIVE=true but missing ${missing.join(', ')} — refusing to fall back to the code-logging stub`);
  }
  return new LiveWhatsApp({
    apiVersion: process.env.WHATSAPP_API_VERSION || 'v21.0',
    token,
    phoneId,
    template,
    lang: process.env.WHATSAPP_OTP_LANG || 'id',
    withButton: process.env.WHATSAPP_OTP_BUTTON === 'true',
  });
}

export const whatsapp: WhatsAppVendor = resolveWhatsApp();
