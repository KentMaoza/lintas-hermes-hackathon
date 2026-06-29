'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { HeaderWordmark } from './BrandMark';
import { LogoutButton } from '@/app/logout/LogoutButton';
import type { HeaderUser } from '@/lib/header-user';

/**
 * Marketing header — the LintasJalur floating glass pill (brand wordmark + nav +
 * Gabung/Sign in CTAs, with a mobile hamburger sheet). Used on the public routes
 * (/, /privacy, /terms). Nav/footer anchors are absolute to the landing (/#cara …) so
 * they work from any route. CTAs flow into the real app: /gabung, /masuk, /kirim.
 *
 * Copy note: nav labels are Bahasa ("Join as carrier" / "Sign in") to match the existing
 * app CTAs + the plain-Bahasa product principle, resolving the source's
 * English "Join"/"Login" jargon.
 */
export function SiteHeader({ user = null, isAdmin = false }: { user?: HeaderUser | null; isAdmin?: boolean }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    function onResize() {
      if (window.innerWidth > 640) setOpen(false);
    }
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  return (
    <header>
      <div className="topbar">
        <Link className="brand" href="/" aria-label="Lintas, home">
          <HeaderWordmark />
        </Link>
        <nav className="nav" aria-label="Main navigation">
          <Link className="link" href="/#cara">How it works</Link>
          <Link className="link" href="/#faq">FAQ</Link>
        </nav>
        <div className="right-nav">
          <div className="nav-actions">
            {user ? (
              <>
                <span className="nav-user">Hi, {user.name ?? 'you'}</span>
                {user.home === 'carrier' && <Link className="nav-btn line" href="/dashboard">Dashboard</Link>}
                {user.home === 'customer' && <Link className="nav-btn line" href="/kirim">Ship cargo</Link>}
                {isAdmin && <Link className="nav-btn line" href="/admin">Admin</Link>}
                <LogoutButton className="nav-btn line" />
              </>
            ) : (
              <>
                <Link className="nav-btn line" href="/gabung">Join as carrier</Link>
                <Link className="nav-btn dark" href="/masuk">Sign in</Link>
              </>
            )}
          </div>
          <button
            className="nav-burger"
            type="button"
            aria-label={open ? 'Close menu' : 'Open menu'}
            aria-expanded={open}
            aria-controls="navMenu"
            onClick={() => setOpen((v) => !v)}
          >
            <span className="burger-lines" aria-hidden="true"><span /><span /><span /></span>
          </button>
        </div>
      </div>
      <div className={`nav-menu${open ? ' open' : ''}`} id="navMenu" hidden={!open}>
        <Link className="nm-link" href="/#cara" onClick={() => setOpen(false)}>How it works</Link>
        <Link className="nm-link" href="/#faq" onClick={() => setOpen(false)}>FAQ</Link>
        {user ? (
          <>
            <span className="nm-link" style={{ color: 'var(--muted)' }}>Hi, {user.name ?? 'you'}</span>
            {user.home === 'carrier' && <Link className="nm-link" href="/dashboard" onClick={() => setOpen(false)}>Dashboard</Link>}
            {user.home === 'customer' && <Link className="nm-link" href="/kirim" onClick={() => setOpen(false)}>Ship cargo</Link>}
            {isAdmin && <Link className="nm-link" href="/admin" onClick={() => setOpen(false)}>Admin</Link>}
            <LogoutButton className="nm-link dark" />
          </>
        ) : (
          <>
            <Link className="nm-link" href="/gabung" onClick={() => setOpen(false)}>Join as carrier</Link>
            <Link className="nm-link dark" href="/masuk" onClick={() => setOpen(false)}>Sign in</Link>
          </>
        )}
      </div>
    </header>
  );
}
