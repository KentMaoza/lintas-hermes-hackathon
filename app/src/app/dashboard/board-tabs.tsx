'use client';

import { useState, type ReactNode } from 'react';

/**
 * Board sub-tabs (supersedes the old jump-nav board-nav). The dispatcher board carried seven peer
 * sections in one ~9-viewport scroll, so the money-critical hinge (the inbox) competed for attention
 * with fleet/pricing/reputation admin. These two groups put "what needs me now" first:
 *   • Needs you  — Permintaan (inbox), Order jalan, Pembayaran
 *   • Fleet & pricing — Armada, Roster, Harga, Keandalan
 * Both panels stay MOUNTED (toggled by CSS display) so each section keeps its client state across a
 * switch — same pattern as DashboardShell. Sticks under the Pesan|Dashboard tabs (.boardnav).
 */
const GROUPS = [
  { id: 'perlu', label: 'Needs you' },
  { id: 'kelola', label: 'Fleet & pricing' },
] as const;
type GroupId = (typeof GROUPS)[number]['id'];

export function BoardTabs({ perlu, kelola, perluCount = 0 }: { perlu: ReactNode; kelola: ReactNode; perluCount?: number }) {
  const [group, setGroup] = useState<GroupId>('perlu');
  return (
    <>
      <nav className="boardnav" role="tablist" aria-label="Dashboard section">
        {GROUPS.map((g) => (
          <button
            key={g.id}
            role="tab"
            aria-selected={group === g.id}
            className={`dtab${group === g.id ? ' on' : ''}`}
            onClick={() => setGroup(g.id)}
          >
            {g.label}
            {g.id === 'perlu' && perluCount > 0 && <span className="cnt">{perluCount}</span>}
          </button>
        ))}
      </nav>
      <div role="tabpanel" hidden={group !== 'perlu'} style={{ display: group === 'perlu' ? 'block' : 'none' }}>{perlu}</div>
      <div role="tabpanel" hidden={group !== 'kelola'} style={{ display: group === 'kelola' ? 'block' : 'none' }}>{kelola}</div>
    </>
  );
}
