import Link from 'next/link';
import type { ReactNode } from 'react';
import { HeaderWordmark } from './BrandMark';

/**
 * In-app sticky header (header.app) — the compact authenticated chrome shared by every
 * M0–M9 screen. Carries the road-"L" + INTAS wordmark lockup (the same `HeaderWordmark`
 * the public SiteHeader + the LintasJalur reference use — no ink box), a context subtitle,
 * and an optional right-side action (the Keluar logout, or nothing for the no-login driver
 * view). `linkBrand` makes the brand link to the landing (default on).
 */
export function AppHeader({ sub, action, linkBrand = true }: { sub: string; action?: ReactNode; linkBrand?: boolean }) {
  const inner = (
    <>
      <HeaderWordmark />
      {sub ? <div className="sub">{sub}</div> : null}
    </>
  );
  return (
    <header className="app">
      <div className="topbar">
        {linkBrand ? (
          <Link className="brand" href="/" style={{ textDecoration: 'none' }}>{inner}</Link>
        ) : (
          <div className="brand">{inner}</div>
        )}
        {action}
      </div>
    </header>
  );
}
