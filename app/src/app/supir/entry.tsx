'use client';

import { useState, useEffect, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { normalizeJoinCode } from '@/lib/onboarding';
import { resolveJoinCode } from './actions';
import { readDriverCode, saveDriverCode } from './saved-code';

/**
 * Driver code-entry (P3). Big tap target, auto-uppercase + auto-dash, paste-friendly. A returning
 * driver with a saved code is sent straight to their jobs. On a hit we persist the code + navigate;
 * a miss reuses the "Kode tidak berlaku" copy. The throttle lives server-side in `resolveJoinCode`.
 */
export function JoinCodeEntry() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState('');

  // Returning driver: a saved code jumps straight to the job view (the no-login "stay signed in").
  useEffect(() => {
    const saved = readDriverCode();
    if (saved) router.replace(`/supir/${encodeURIComponent(saved)}`);
  }, [router]);

  function submit() {
    const c = normalizeJoinCode(code);
    if (!c) { setMsg('Enter the dispatcher code first.'); return; }
    setMsg('');
    start(async () => {
      const r = await resolveJoinCode(c);
      if (r.ok) {
        saveDriverCode(r.code);
        router.push(`/supir/${encodeURIComponent(r.code)}`);
      } else {
        setMsg('Invalid code. Check it again, or ask the dispatcher for a new link/code.');
      }
    });
  }

  return (
    <div className="card" style={{ marginTop: 32 }}>
      <div className="eyebrow">Driver app</div>
      <h2 className="title">Enter the dispatcher code</h2>
      <p className="lede">Join code from your carrier office or dispatcher, for example <b>K7P-2QXM</b>.</p>
      <input
        value={code}
        onChange={(e) => setCode(normalizeJoinCode(e.target.value))}
        onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
        placeholder="K7P-2QXM"
        aria-label="Driver join code"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        inputMode="text"
        maxLength={8}
        style={{ width: '100%', fontFamily: 'var(--mono)', fontSize: 24, letterSpacing: 3, textAlign: 'center', padding: '16px 12px' }}
      />
      <button className="btn block" style={{ marginTop: 14, fontSize: 17, padding: '14px' }} disabled={pending} onClick={submit}>
        {pending ? 'Checking...' : 'Open tasks →'}
      </button>
      {msg && <div className="hint" style={{ marginTop: 14 }}>{msg}</div>}
      <p className="note" style={{ marginTop: 14 }}>No code yet? Ask the dispatcher. They can send it on WhatsApp or read it to you.</p>
    </div>
  );
}
