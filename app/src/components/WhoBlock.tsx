'use client';

import { useEffect, useState } from 'react';
import { LogoutButton } from '@/app/logout/LogoutButton';

/**
 * Header "who" block (the right side of the in-app header on a customer/expedition surface):
 * the role label + the logged-in identity (name · company) + Keluar. Role is derived from the
 * SURFACE, not stored — `/kirim` passes `role="customer"`, `/gabung` + `/dashboard` pass
 * `role="carrier"`. Identity is self-fetched from `/api/me`, so a screen only passes the static
 * role and never threads the user down. (Going home = tap the LINTAS logo, which links to `/` on
 * every authenticated surface; there is no "Ganti peran" — an account has one role.)
 */
// Both roles are "signed in as" once authenticated. The carrier label was "Daftar sebagai"
// (register as), which read wrong on /dashboard for an already-onboarded carrier (rev-44 LOW).
const ROLE_LABEL: Record<'customer' | 'carrier', string> = {
  customer: 'Signed in as',
  carrier: 'Signed in as',
};

export function WhoBlock({ role }: { role: 'customer' | 'carrier' }) {
  const [user, setUser] = useState<{ name: string | null; company: string | null } | null>(null);

  useEffect(() => {
    let alive = true;
    fetch('/api/me', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: { user: { name: string | null; company: string | null } | null }) => { if (alive) setUser(d.user); })
      .catch(() => { /* header badge is best-effort */ });
    return () => { alive = false; };
  }, []);

  // The reference orders it company·name for a customer, name·company for an expedition.
  const parts = user
    ? (role === 'customer' ? [user.company, user.name] : [user.name, user.company]).filter(Boolean)
    : [];
  const identity = parts.join(' · ');

  return (
    <div className="who">
      {identity && (
        <div className="role">
          {ROLE_LABEL[role]}
          <b>{identity}</b>
        </div>
      )}
      <LogoutButton className="switch" />
    </div>
  );
}
