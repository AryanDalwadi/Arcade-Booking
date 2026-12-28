import { useState, type FormEvent } from 'react';
import { useAuth } from '../auth';

export function OtpAuthForm({
  title = 'Sign in',
  submitLabel = 'Verify OTP',
  onSuccess,
}: {
  title?: string;
  submitLabel?: string;
  onSuccess?: () => void;
}) {
  const { sendOtp, verifyOtp, login } = useAuth();
  const [phone, setPhone] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [otp, setOtp] = useState('');
  const [shownOtp, setShownOtp] = useState('');
  const [needsName, setNeedsName] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [emailMode, setEmailMode] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function onSend(event?: FormEvent) {
    event?.preventDefault();
    event?.stopPropagation();
    setPending(true);
    setError('');
    try {
      const result = await sendOtp({
        phone,
        ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
      });
      setNeedsName(result.isNewUser);
      setOtpSent(true);
      setShownOtp(result.otp ?? '');
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Could not send OTP';
      if (message.includes('name')) setNeedsName(true);
      setError(message);
    } finally {
      setPending(false);
    }
  }

  async function onVerify(event?: FormEvent) {
    event?.preventDefault();
    event?.stopPropagation();
    setPending(true);
    setError('');
    try {
      await verifyOtp({
        phone,
        otp,
        ...(displayName.trim() ? { displayName: displayName.trim() } : {}),
      });
      onSuccess?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not verify OTP');
    } finally {
      setPending(false);
    }
  }

  async function onEmailLogin(event?: FormEvent) {
    event?.preventDefault();
    event?.stopPropagation();
    setPending(true);
    setError('');
    try {
      await login({ email, password });
      onSuccess?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Sign in failed');
    } finally {
      setPending(false);
    }
  }

  if (emailMode) {
    return (
      <div
        className="space-y-4"
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            void onEmailLogin();
          }
        }}
      >
        {title ? <h1 className="font-display text-3xl">Email sign in</h1> : <h2 className="font-display text-2xl">Email sign in</h2>}
        <p className="text-sm text-muted">Use this only if your account still has an email and password. Then add your mobile number on Profile.</p>
        <label className="block text-sm">Email
          <input value={email} onChange={(event) => setEmail(event.target.value)} type="email" required className="mt-1 w-full rounded-2xl border border-line bg-void px-3 py-3" />
        </label>
        <label className="block text-sm">Password
          <input value={password} onChange={(event) => setPassword(event.target.value)} type="password" required className="mt-1 w-full rounded-2xl border border-line bg-void px-3 py-3" />
        </label>
        {error && <p className="text-sm text-danger">{error}</p>}
        <button type="button" disabled={pending} onClick={() => void onEmailLogin()} className="w-full rounded-full bg-mint py-3 font-semibold text-mint-ink">
          {pending ? 'Please wait…' : 'Sign in'}
        </button>
        <button type="button" className="text-sm text-muted" onClick={() => { setEmailMode(false); setError(''); }}>
          Back to mobile OTP
        </button>
      </div>
    );
  }

  return (
    <div
      className="space-y-4"
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          void (otpSent ? onVerify() : onSend());
        }
      }}
    >
      {title ? <h1 className="font-display text-3xl">{title}</h1> : null}
      <label className="block text-sm">Name
        <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} required={needsName} placeholder={needsName ? 'Required for a new account' : 'Needed only for a new account'} className="mt-1 w-full rounded-2xl border border-line bg-void px-3 py-3" />
      </label>
      <label className="block text-sm">Mobile number
        <input value={phone} onChange={(event) => setPhone(event.target.value.replace(/\D/g, '').slice(0, 10))} inputMode="numeric" required pattern="[6-9][0-9]{9}" className="mt-1 w-full rounded-2xl border border-line bg-void px-3 py-3" />
      </label>
      {otpSent && (
        <label className="block text-sm">OTP
          <input value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" required className="mt-1 w-full rounded-2xl border border-line bg-void px-3 py-3" />
        </label>
      )}
      {shownOtp && <p className="rounded-2xl border border-mint/40 bg-void px-3 py-3 text-sm">OTP: <span className="font-display text-lg text-mint">{shownOtp}</span></p>}
      {error && <p className="text-sm text-danger">{error}</p>}
      <button type="button" disabled={pending} onClick={() => void (otpSent ? onVerify() : onSend())} className="w-full rounded-full bg-mint py-3 font-semibold text-mint-ink">
        {pending ? 'Please wait…' : otpSent ? submitLabel : 'Send OTP'}
      </button>
      {otpSent && (
        <button type="button" className="text-sm text-muted" onClick={() => { setOtpSent(false); setOtp(''); setShownOtp(''); }}>
          Change mobile number
        </button>
      )}
      <button type="button" className="block text-sm text-muted" onClick={() => { setEmailMode(true); setError(''); }}>
        Existing email account? Sign in with email
      </button>
    </div>
  );
}
