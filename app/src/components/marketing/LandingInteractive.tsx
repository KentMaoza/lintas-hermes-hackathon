'use client';

import { useEffect } from 'react';
import { initScrollReveal } from '@/lib/scroll-reveal';

/**
 * Landing-page progressive enhancement, ported from index.html's inline scripts.
 * Renders nothing — it attaches to the server-rendered markup on mount and tears down
 * on unmount. Everything degrades gracefully: all content + links work without JS, and
 * each effect early-returns under prefers-reduced-motion. The reveal/count-up final
 * values are server-rendered (not "0"), so a no-JS visitor sees the finished page.
 */
export function LandingInteractive() {
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const cleanups: Array<() => void> = [];

    // ---- reveal on scroll (shared contract — see lib/scroll-reveal) ----
    cleanups.push(initScrollReveal());

    // ---- typing effect (hero h1) ----
    const typedEl = document.getElementById('typed-text');
    if (typedEl) {
      const TEXTS = ['excavator', 'batubara', 'kontainer 40ft', 'genset 500kVA', 'pipa baja', 'alat berat'];
      if (reduce) {
        typedEl.textContent = TEXTS[0] ?? '';
      } else {
        let idx = 0, charIdx = (TEXTS[0] ?? '').length, state: 'typing' | 'hold' | 'erasing' | 'pause' = 'hold';
        let timer: ReturnType<typeof setTimeout>;
        const TYPING = 90, ERASE = 55, HOLD = 1800, PAUSE = 340;
        const tick = () => {
          const word = TEXTS[idx] ?? '';
          if (state === 'typing') {
            charIdx++;
            typedEl.textContent = word.slice(0, charIdx);
            timer = setTimeout(tick, charIdx >= word.length ? ((state = 'hold'), HOLD) : TYPING);
          } else if (state === 'hold') {
            state = 'erasing';
            timer = setTimeout(tick, ERASE);
          } else if (state === 'erasing') {
            charIdx--;
            typedEl.textContent = word.slice(0, charIdx);
            if (charIdx <= 0) { state = 'pause'; idx = (idx + 1) % TEXTS.length; timer = setTimeout(tick, PAUSE); }
            else timer = setTimeout(tick, ERASE);
          } else { state = 'typing'; tick(); }
        };
        typedEl.textContent = TEXTS[0] ?? '';
        timer = setTimeout(tick, 900);
        const onVis = () => { if (document.hidden) clearTimeout(timer); else timer = setTimeout(tick, 300); };
        document.addEventListener('visibilitychange', onVis);
        cleanups.push(() => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); });
      }
    }

    // ---- scroll progress ticks (#cara) ----
    const timeline = document.querySelector<HTMLElement>('.cara-timeline');
    const wrapper = document.querySelector<HTMLElement>('.cara-ticks-vertical .ticks-wrapper');
    if (timeline && wrapper) {
      const N = 30;
      const ticks: HTMLElement[] = [];
      let lastActive = -2;
      for (let i = 0; i < N; i++) { const t = document.createElement('span'); t.className = 'vtick'; wrapper.appendChild(t); ticks.push(t); }
      const steps = Array.from(document.querySelectorAll<HTMLElement>('.cara-row'));
      const progress = () => {
        const r = timeline.getBoundingClientRect();
        const p = -(r.top - window.innerHeight / 2) / r.height;
        return p < 0 ? 0 : p > 1 ? 1 : p;
      };
      const update = () => {
        const p = progress();
        const activeIdx = p <= 0 ? 0 : p >= 1 ? N - 1 : Math.floor(p * N);
        if (activeIdx !== lastActive) {
          ticks.forEach((t, i) => { t.className = i === activeIdx ? 'vtick active' : i < activeIdx ? 'vtick on' : 'vtick'; });
          lastActive = activeIdx;
        }
        const stepProgress = p * 4;
        steps.forEach((step, i) => step.classList.toggle('step-active', i === Math.min(3, Math.floor(stepProgress))));
      };
      let ticking = false;
      const onScroll = () => { if (ticking) return; ticking = true; requestAnimationFrame(() => { update(); ticking = false; }); };
      update();
      window.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('resize', onScroll, { passive: true });
      cleanups.push(() => { window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); wrapper.innerHTML = ''; });
    }

    // ---- count-up stats ----
    const counters = Array.from(document.querySelectorAll<HTMLElement>('.count-up'));
    if (counters.length && 'IntersectionObserver' in window && !reduce) {
      const animate = (el: HTMLElement) => {
        const target = parseInt(el.getAttribute('data-target') ?? '', 10);
        if (isNaN(target)) return;
        const duration = 1500; let startTime: number | null = null;
        el.classList.add('anim-running');
        const step = (ts: number) => {
          if (startTime === null) startTime = ts;
          const pct = Math.min((ts - startTime) / duration, 1);
          el.textContent = String(Math.round(target * (pct * (2 - pct))));
          if (pct < 1) requestAnimationFrame(step); else el.textContent = String(target);
        };
        requestAnimationFrame(step);
      };
      const co = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { co.unobserve(e.target); animate(e.target as HTMLElement); } }), { threshold: 0.1 });
      counters.forEach((el) => co.observe(el));
      cleanups.push(() => co.disconnect());
    }

    // ---- comparison animation (#banding) ----
    const banding = document.getElementById('banding');
    if (banding) {
      const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
      const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);
      const pick = (mode: string) => {
        const card = banding.querySelector<HTMLElement>('.cmp-card.' + mode)!;
        return { card, text: card.querySelector<HTMLElement>('.ad-text')!, fill: card.querySelector<HTMLElement>('.ad-fill')!, time: card.querySelector<HTMLElement>('.ad-time')!, count: card.querySelector<HTMLElement>('.ad-count')!, iv: 0 as ReturnType<typeof setInterval> | 0 };
      };
      const M = pick('manual'), L = pick('lintas');
      const scramble = (ref: typeof M, target: string) => {
        if (reduce) { ref.text.textContent = target; return; }
        let iter = 0; clearInterval(ref.iv as ReturnType<typeof setInterval>);
        ref.iv = setInterval(() => {
          let out = '';
          for (let i = 0; i < target.length; i++) out += i < iter ? target[i] : ALPHA[Math.floor(Math.random() * 26)];
          ref.text.textContent = out; iter += 0.5;
          if (iter >= target.length) { clearInterval(ref.iv as ReturnType<typeof setInterval>); ref.text.textContent = target; }
        }, 40);
      };
      const FILL_M = 42, COUNT_M = 14, DUR_M = 3000, COUNT_L = 9, DUR_L = 2000, CYCLE = 4900;
      let raf = 0, t0: number | null = null, running = false, lDone = false;
      const reset = () => {
        lDone = false;
        M.card.classList.add('run'); M.card.classList.remove('done');
        L.card.classList.add('run'); L.card.classList.remove('done');
        M.fill.style.width = '0%'; M.count.textContent = '0'; M.time.textContent = '± 1 hour';
        L.fill.style.width = '0%'; L.count.textContent = '0'; L.time.textContent = '<10 min';
        scramble(M, 'CALLING'); scramble(L, 'SOURCING');
      };
      const frame = (ts: number) => {
        if (t0 === null) t0 = ts;
        const t = ts - t0;
        const pm = Math.min(t / DUR_M, 1);
        M.fill.style.width = (pm * FILL_M).toFixed(1) + '%'; M.count.textContent = String(Math.round(pm * COUNT_M));
        const plRaw = Math.min(t / DUR_L, 1), pl = easeOut(plRaw);
        L.fill.style.width = (pl * 100).toFixed(1) + '%'; L.count.textContent = String(Math.round(plRaw * COUNT_L));
        if (plRaw >= 1 && !lDone) { lDone = true; L.card.classList.remove('run'); L.card.classList.add('done'); scramble(L, 'DONE'); }
        if (t >= CYCLE) { t0 = ts; reset(); }
        if (running) raf = requestAnimationFrame(frame);
      };
      const start = () => { if (running) return; running = true; t0 = null; reset(); raf = requestAnimationFrame(frame); };
      const stop = () => { running = false; if (raf) cancelAnimationFrame(raf); clearInterval(M.iv as ReturnType<typeof setInterval>); clearInterval(L.iv as ReturnType<typeof setInterval>); };
      if (reduce) {
        M.fill.style.width = FILL_M + '%'; M.count.textContent = String(COUNT_M); M.text.textContent = 'CALLING';
        L.fill.style.width = '100%'; L.count.textContent = String(COUNT_L); L.time.textContent = '<10 min';
        L.text.textContent = 'DONE'; L.card.classList.add('done');
      } else if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver((entries) => entries.forEach((e) => (e.isIntersecting ? start() : stop())), { threshold: 0.3 });
        io.observe(banding);
        cleanups.push(() => { io.disconnect(); stop(); });
      }
    }

    // ---- final CTA: letter-by-letter title reveal ----
    const ctaH2 = document.querySelector<HTMLElement>('#cta-paths .cta-band h2');
    if (ctaH2 && !reduce) {
      const text = ctaH2.getAttribute('aria-label') || ctaH2.textContent || '';
      ctaH2.textContent = '';
      text.split('').forEach((ch, i) => {
        const s = document.createElement('span');
        s.className = 'ltr'; s.setAttribute('aria-hidden', 'true');
        if (ch === ' ') s.innerHTML = '&nbsp;'; else s.textContent = ch;
        s.style.animationDelay = (i * 0.045).toFixed(3) + 's';
        ctaH2.appendChild(s);
      });
    }

    return () => cleanups.forEach((fn) => fn());
  }, []);

  return null;
}
