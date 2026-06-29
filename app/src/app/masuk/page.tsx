'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { AppHeader } from '@/components/AppHeader';
import { normalizePhone } from '@/lib/phone';
import { saveProfile } from './actions';

const ERRORS: Record<string, string> = {
  phone_required: 'Phone number is required.',
  phone_invalid: 'Phone number is invalid. Example: 0812xxxxxxxx.',
  phone_and_code_required: 'Phone number and code are required.',
  no_active_code: 'No active code, or it has already been used. Request a new code.',
  code_expired: 'Code expired. Request a new code.',
  code_incorrect: 'Incorrect code. Try again.',
  too_many_attempts: 'Too many attempts. Request a new code.',
  rate_limited: 'Too many code requests. Wait a moment, then try again.',
  send_failed: 'Failed to send the code. Try again shortly.',
  name_and_company_required: 'Name and company are required.',
  unauthenticated: 'Session expired. Sign in again.',
};
const msg = (code: string): string => ERRORS[code] ?? 'Something went wrong. Try again.';

export default function MasukPage() {
  const router = useRouter();
  const [step, setStep] = useState<'phone' | 'code' | 'profile'>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function onRequest(e: FormEvent) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const r = await fetch('/api/auth/otp/request', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone }),
      });
      const d = (await r.json()) as { ok?: boolean; error?: string };
      if (!r.ok || !d.ok) {
        setErr(msg(d.error ?? ''));
        return;
      }
      setStep('code');
    } catch {
      setErr('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  }

  async function onVerify(e: FormEvent) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const r = await fetch('/api/auth/otp/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ phone, code }),
      });
      const d = (await r.json()) as { ok?: boolean; error?: string; needsProfile?: boolean; landing?: string };
      if (!r.ok || !d.ok) {
        setErr(msg(d.error ?? ''));
        return;
      }
      // First-ever login → capture name + company once; otherwise straight to the role-aware home (D4).
      if (d.needsProfile) setStep('profile');
      else router.push(d.landing ?? '/');
    } catch {
      setErr('Could not reach the server.');
    } finally {
      setBusy(false);
    }
  }

  async function onSaveProfile(e: FormEvent) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const r = await saveProfile(name, company);
      if (!r.ok) {
        setErr(msg(r.error));
        return;
      }
      router.push('/');
    } catch {
      setErr('Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <AppHeader sub={step === 'profile' ? 'Complete profile' : 'Sign in'} />

      <div className="wrap" style={{ maxWidth: 460 }}>
        <section style={{ padding: '40px 0 8px' }}>
          {step === 'profile' ? (
            <>
              <div className="eyebrow">One more step</div>
              <h2 className="title">Tell us who you are</h2>
              <p className="lede">Enter your name and company. This is what appears in the app.</p>
            </>
          ) : (
            <>
              <div className="eyebrow">Sign in / Register</div>
              <h2 className="title">Sign in with WhatsApp</h2>
              <p className="lede">We send a code to your WhatsApp number. No password.</p>
            </>
          )}
        </section>

        <div className="card">
          {step === 'phone' ? (
            <form onSubmit={onRequest}>
              <div className="field">
                <label>WhatsApp number</label>
                <input
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="0812xxxxxxxx"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </div>
              {err && <div className="err" style={{ marginBottom: 12 }}>{err}</div>}
              <button className="btn block" disabled={busy || !normalizePhone(phone)}>
                {busy ? 'Sending...' : 'Send code →'}
              </button>
            </form>
          ) : step === 'code' ? (
            <form onSubmit={onVerify}>
              <p className="note" style={{ marginBottom: 14 }}>
                An OTP code was sent to WhatsApp <b>{phone}</b>. Enter the 6-digit code you received.
              </p>
              <div className="field">
                <label>6-digit code</label>
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="••••••"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                />
              </div>
              {err && <div className="err" style={{ marginBottom: 12 }}>{err}</div>}
              <button className="btn block" disabled={busy || code.length < 6}>
                {busy ? 'Checking...' : 'Sign in →'}
              </button>
              <button
                type="button"
                className="btn ghost block"
                style={{ marginTop: 10 }}
                onClick={() => {
                  setStep('phone');
                  setCode('');
                  setErr('');
                }}
              >
                ← Change number
              </button>
            </form>
          ) : (
            <form onSubmit={onSaveProfile}>
              <div className="field">
                <label>Your name</label>
                <input
                  autoComplete="name"
                  placeholder="e.g. Hendra"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="field">
                <label>Company name</label>
                <input
                  autoComplete="organization"
                  placeholder="e.g. CV Karya Trans"
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                />
              </div>
              {err && <div className="err" style={{ marginBottom: 12 }}>{err}</div>}
              <button className="btn block" disabled={busy || !name.trim() || !company.trim()}>
                {busy ? 'Saving...' : 'Next →'}
              </button>
              <button
                type="button"
                className="btn ghost block"
                style={{ marginTop: 10 }}
                onClick={() => { setStep('phone'); setCode(''); setErr(''); }}
              >
                ← Start over
              </button>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
