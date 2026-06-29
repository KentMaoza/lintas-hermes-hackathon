'use client';

import { useEffect } from 'react';
import { initScrollReveal } from '@/lib/scroll-reveal';

/**
 * Scroll-reveal progressive enhancement for the /panduan/ekspedisi guide. Renders nothing;
 * the shared initScrollReveal (see lib/scroll-reveal) is the single source of truth for the
 * reveal contract. Degrades gracefully (no JS → visible; reduced-motion → no animation).
 */
export function EkspedisiReveal() {
  useEffect(() => initScrollReveal(), []);
  return null;
}
