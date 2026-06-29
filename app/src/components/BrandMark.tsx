/**
 * Lintas brand marks — the two wordmark lockups from the LintasJalur design (index.html):
 * the road-"L" glyph (amber path + white "road tick" cutouts) followed by "INTAS" on one
 * line. The glyph IS the "L", so the text is "INTAS" placed right after it → reads "LINTAS".
 *
 * The <text> elements carry no font-family attr, so CSS re-points them at next/font's hashed
 * family: `.brand-logo text { font-family: var(--disp) }` (globals.css for the in-app header;
 * the same rule is `.site`-scoped in marketing.css for the public surfaces) → real Inter /
 * Space Mono. Used by AppHeader (in-app) + SiteHeader/SiteFooter (public).
 */

/** Header lockup: road-"L" glyph + "INTAS" on one line (height ~28px). */
export function HeaderWordmark() {
  return (
    <svg className="brand-logo" viewBox="0 0 1148 303" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <g transform="translate(-61.29 -3.59) scale(0.45795)">
        <path d="M219 93 H317 V494 H529 V576 H219 Z" fill="#F96E43" />
        <g fill="#FFFFFF">
          <rect x="258" y="134" width="20" height="70" />
          <rect x="258" y="263" width="20" height="71" />
          <rect x="258" y="393" width="20" height="71" />
          <rect x="258" y="525" width="70" height="20" />
          <rect x="396" y="525" width="70" height="20" />
        </g>
      </g>
      <text x="192.96" y="260.19" fontWeight="700" fontSize="300" fill="var(--ink)" textAnchor="start" letterSpacing="-4.5">INTAS</text>
    </svg>
  );
}

/** Footer lockup: glyph + "INTAS" + the mono "AI SOURCING · HEAVY LOGISTICS" tagline line. */
export function FooterWordmark() {
  return (
    <svg className="brand-logo foot-logo" viewBox="40 0 758 304" xmlns="http://www.w3.org/2000/svg" aria-label="Lintas">
      <g transform="translate(-24.86 13.61) scale(0.30529)">
        <path d="M219 93 H317 V494 H529 V576 H219 Z" fill="#F96E43" />
        <g fill="#FFFFFF">
          <rect x="258" y="134" width="20" height="70" />
          <rect x="258" y="263" width="20" height="71" />
          <rect x="258" y="393" width="20" height="71" />
          <rect x="258" y="525" width="70" height="20" />
          <rect x="396" y="525" width="70" height="20" />
        </g>
      </g>
      <text x="144.64" y="189.45" fontWeight="700" fontSize="200" fill="var(--ink)" textAnchor="start" letterSpacing="-3">INTAS</text>
      <text className="bm-tag" x="42.00" y="251.07" fontWeight="500" fontSize="31.6" fill="#F96E43" textAnchor="start" letterSpacing="5.83">AI SOURCING · HEAVY LOGISTICS</text>
    </svg>
  );
}
