/**
 * Shared marketing scroll-reveal — the single source of truth for the reveal contract
 * (the `mkt-js` gate class + `.reveal`/`.reveal.in` + the 0.12 threshold, all defined in
 * marketing.css), consumed by both LandingInteractive and the /panduan/ekspedisi guide.
 *
 * Adds `mkt-js` to <html> so the `.reveal` hide-then-reveal CSS (scoped under `html.mkt-js`)
 * activates only with JS, then reveals each `.reveal` as it scrolls into view — marking
 * already-in-view elements synchronously to avoid a flash. Returns a cleanup that disconnects
 * the observer and removes the gate class. Degrades gracefully: no JS → `.reveal` stays visible;
 * prefers-reduced-motion → no animation (the CSS only hides `.reveal` under no-preference).
 *
 * Call inside a client `useEffect` and return its result as the effect cleanup.
 */
export function initScrollReveal(): () => void {
  const html = document.documentElement;
  html.classList.add('mkt-js');
  const removeGate = () => html.classList.remove('mkt-js');

  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  if (reduce) return removeGate;

  const reveals = Array.from(document.querySelectorAll<HTMLElement>('.reveal'));
  if (!('IntersectionObserver' in window)) {
    reveals.forEach((el) => el.classList.add('in'));
    return removeGate;
  }
  const io = new IntersectionObserver(
    (entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }),
    { threshold: 0.12, rootMargin: '0px 0px -8% 0px' },
  );
  reveals.forEach((el) => {
    if (el.getBoundingClientRect().top < window.innerHeight * 0.92) el.classList.add('in');
    else io.observe(el);
  });
  return () => {
    io.disconnect();
    removeGate();
  };
}
