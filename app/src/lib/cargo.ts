import {
  classifyCargo as keywordClassify,
  TRUCK_CLASS_KEYS,
  type Classification,
  type TruckClassKey,
} from '@lintas/classifier';
import { llm } from '@/vendors';
import { logger } from '@/lib/log';
import { CARGO_MODE, type CargoMode } from '@lintas/types';

const cargolog = logger('cargo');

/**
 * Cargo classification (M8) — the classifier→LLM seam (DECISIONS 2.9).
 *
 * Tries the LLM vendor first; falls back to the deterministic keyword classifier
 * (`@lintas/classifier`) when the LLM is unavailable (the dev stub returns null) or
 * returns something we can't trust. The keyword classifier is therefore the ALWAYS-ON
 * floor — classification can never get worse than today, only better when a real model
 * is wired. The result is a customer-correctable suggestion either way (the /kirim UI
 * lets the customer override the mode), so a wrong LLM guess is low-risk.
 *
 * Why an app-layer wrapper and not inside the package: the LLM lives behind an app
 * vendor wrapper (cost-metered, swappable), and the shared `@lintas/classifier`
 * package must stay dependency-free + pure. So the package stays the keyword floor and
 * this app module composes it with the vendor.
 */

const VALID_MODES: ReadonlySet<string> = new Set(CARGO_MODE);
const VALID_CLASSES: ReadonlySet<string> = new Set(TRUCK_CLASS_KEYS);

function isValidMode(m: string): m is CargoMode {
  return VALID_MODES.has(m);
}

export interface SmartClassification extends Classification {
  /** Which path produced the answer — useful for logging / future eval, not shown to the customer. */
  source: 'llm' | 'keyword';
}

/**
 * Classify free-text cargo → measurement mode + suggested truck class, preferring the
 * LLM and falling back to keywords. Never throws on an LLM failure (logged + falls
 * back), so the intake flow can't break on a flaky model.
 */
export async function classifyCargoSmart(desc: string): Promise<SmartClassification> {
  try {
    const s = await llm.suggestCargo(desc, 'classify:cargo');
    if (s && isValidMode(s.mode) && VALID_CLASSES.has(s.suggestedClass)) {
      return { mode: s.mode, suggestedClass: s.suggestedClass as TruckClassKey, source: 'llm' };
    }
  } catch (e) {
    cargolog.error({ err: e }, 'LLM classify failed — using keyword fallback');
  }
  return { ...(await keywordClassify(desc)), source: 'keyword' };
}
