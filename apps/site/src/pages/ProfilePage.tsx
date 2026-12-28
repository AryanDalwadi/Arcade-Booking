import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useAuth, type SessionUser } from '../auth';

export function ProfilePage() {
  const { token, user, sendOtp, setSessionUser } = useAuth();
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [otp, setOtp] = useState('');
  const [shownOtp, setShownOtp] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [pending, setPending] = useState(false);
  const phoneChanged = phone !== (user?.phone ?? '');

  useEffect(() => {
    if (!token) return;
    api<SessionUser>('/api/identity/auth/me', {}, token).then((profile) => {
      setDisplayName(profile.displayName);
      setEmail(profile.email ?? '');
      setPhone(profile.phone ?? '');
      setSessionUser(profile);
    }).catch((reason: Error) => setError(reason.message));
  }, [token, setSessionUser]);

  async function onSendOtp() {
    setPending(true);
    setError('');
    try {
      const result = await sendOtp({ phone, displayName });
      setShownOtp(result.otp ?? '');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not send OTP');
    } finally {
      setPending(false);
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setPending(true);
    setError('');
    setSaved('');
    try {
      const profile = await api<SessionUser>('/api/identity/auth/me', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName,
          email,
          ...(phoneChanged ? { phone, otp } : {}),
        }),
      }, token);
      setSessionUser(profile);
      setSaved('Profile saved.');
      setOtp('');
      setShownOtp('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save profile');
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={(event) => void onSubmit(event)} className="mx-auto max-w-md space-y-4 rounded-3xl border border-line bg-panel p-6">
      <h1 className="font-display text-3xl">Profile</h1>
      <label className="block text-sm">Name
        <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} required className="mt-1 w-full rounded-2xl border border-line bg-void px-3 py-3" />
      </label>
      <label className="block text-sm">Mobile number
        <input value={phone} onChange={(event) => setPhone(event.target.value.replace(/\D/g, '').slice(0, 10))} inputMode="numeric" required pattern="[6-9][0-9]{9}" className="mt-1 w-full rounded-2xl border border-line bg-void px-3 py-3" />
      </label>
      {phoneChanged && (
        <>
          <button type="button" disabled={pending} onClick={() => void onSendOtp()} className="rounded-full border border-line px-4 py-2 text-sm">Send OTP</button>
          <label className="block text-sm">OTP
            <input value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))} required className="mt-1 w-full rounded-2xl border border-line bg-void px-3 py-3" />
          </label>
          {shownOtp && <p className="rounded-2xl border border-mint/40 bg-void px-3 py-3 text-sm">OTP: <span className="font-display text-lg text-mint">{shownOtp}</span></p>}
        </>
      )}
      <label className="block text-sm">Email (optional)
        <input value={email} onChange={(event) => setEmail(event.target.value)} type="email" className="mt-1 w-full rounded-2xl border border-line bg-void px-3 py-3" />
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
      {saved && <p className="text-sm text-mint">{saved}</p>}
      <button type="submit" disabled={pending} className="w-full rounded-full bg-mint py-3 font-semibold text-mint-ink">
        {pending ? 'Saving…' : 'Save profile'}
      </button>
    </form>
  );
}
