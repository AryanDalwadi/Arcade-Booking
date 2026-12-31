import { useState } from 'react';
import type { FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { BrandMark, errorClass, fieldClass, inputClass, primaryButtonClass } from '../components/ui';
import { gatewayUrl } from '../api';
import { login } from '../features/authSlice';
import { canAccessAdmin, canOpenPath, homeFor } from '../features/roles';
import { useAppDispatch, useAppSelector } from '../store';

type LocationState = { from?: { pathname?: string } };

export function AuthPage() {
  const [staffId, setStaffId] = useState('');
  const [password, setPassword] = useState('');
  const dispatch = useAppDispatch();
  const { status, error } = useAppSelector((state) => state.auth);
  const navigate = useNavigate();
  const location = useLocation();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const session = await dispatch(login({ staffId, password })).unwrap();
      const state = location.state as LocationState | null;
      const requestedPath = state?.from?.pathname;
      navigate(
        canAccessAdmin(session.user)
          ? homeFor(session.user)
          : requestedPath && canOpenPath(session.user, requestedPath)
            ? requestedPath
            : homeFor(session.user),
        { replace: true },
      );
    } catch {
      // Rejected thunk details are rendered from Redux state.
    }
  }

  return (
    <main className="login-grid-bg grid min-h-screen grid-cols-[1.1fr_0.9fr] items-center gap-[8vw] p-[8vw] max-lg:grid-cols-1">
      <section className="max-lg:hidden">
        <span className="font-display text-[11px] tracking-[0.22em] text-mint">WELCOME TO THE GRID</span>
        <h1 className="my-5 text-[clamp(50px,8vw,105px)] leading-[0.82] tracking-[-0.07em]">
          BOOK THE<br /><em className="stroke-mint not-italic">EXTRA LIFE.</em>
        </h1>
        <p className="max-w-[540px] leading-7 text-muted">
          Reserve arcade machines, manage your crew, and keep every session running from one neon-lit control room.
        </p>
      </section>
      <form className="grid w-full max-w-[430px] gap-4.5 border border-line-strong border-t-[3px] border-t-violet bg-panel/93 p-[38px] shadow-[0_30px_80px_#0008]" onSubmit={submit}>
        <BrandMark label="NEON ARCADE" />
        <h2 className="mt-5 -mb-3 text-[28px]">Staff sign in</h2>
        <label className={fieldClass}>Staff ID
          <input className={inputClass} value={staffId} onChange={(event) => setStaffId(event.target.value)} required autoComplete="username" />
        </label>
        <label className={fieldClass}>Password
          <input
            className={inputClass}
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
            minLength={1}
            autoComplete="current-password"
          />
        </label>
        {error && <div className={errorClass} role="alert">{error}</div>}
        <button className={primaryButtonClass('w-full')} disabled={status === 'loading'}>
          {status === 'loading' ? 'Connecting…' : 'Enter arcade →'}
        </button>
        <small className="m-0 text-xs text-muted">API gateway: {gatewayUrl}</small>
      </form>
    </main>
  );
}
