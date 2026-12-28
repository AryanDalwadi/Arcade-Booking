import { useEffect, useRef, useState, type RefObject } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import type { PartyType } from '@arcade/contracts';
import { api } from './api';
import { useAuth, type SessionUser } from './auth';

const links = [
  ['/games', 'Games'],
  ['/locations', 'Locations'],
  ['/book', 'Book'],
] as const;

const itemClass = 'block rounded-xl px-3 py-2.5 text-sm text-ink hover:bg-void hover:text-mint';

export function Shell() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [parties, setParties] = useState<PartyType[]>([]);
  const [open, setOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const partyMenu = useRef<HTMLDivElement>(null);
  const accountMenu = useRef<HTMLDivElement>(null);
  const onParties = location.pathname.startsWith('/parties');

  useEffect(() => {
    api<PartyType[]>('/api/catalog/party-types').then(setParties).catch(() => setParties([]));
  }, []);

  useEffect(() => {
    setOpen(false);
    setAccountOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    function close(event: MouseEvent) {
      const target = event.target as Node;
      if (partyMenu.current && !partyMenu.current.contains(target)) setOpen(false);
      if (accountMenu.current && !accountMenu.current.contains(target)) setAccountOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setOpen(false);
        setAccountOpen(false);
      }
    }
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-line bg-void/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-3 px-5 py-3">
          <Link to="/" className="font-display text-2xl tracking-wide text-violet">Neon Arcade</Link>
          <nav className="order-last flex w-full flex-wrap items-center gap-1 font-display text-[15px] tracking-wide text-muted sm:order-none sm:w-auto sm:flex-1">
            <div className="relative" ref={partyMenu}>
              <button
                type="button"
                aria-expanded={open}
                className={`rounded-full px-3 py-1.5 ${onParties || open ? 'bg-violet/15 text-ink' : 'hover:bg-panel hover:text-ink'}`}
                onClick={() => {
                  setAccountOpen(false);
                  setOpen((current) => !current);
                }}
              >
                Parties
              </button>
              {open && (
                <div className="absolute top-full left-0 z-20 mt-3 min-w-56 rounded-2xl border border-line bg-panel p-2 shadow-xl">
                  {parties.length === 0 && <p className="px-3 py-2 text-sm text-muted">No parties yet</p>}
                  {parties.map((party) => (
                    <Link key={party.id} to={`/parties/${party.code}`} className={itemClass}>
                      {party.title}
                    </Link>
                  ))}
                </div>
              )}
            </div>
            {links.map(([to, label]) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) => `rounded-full px-3 py-1.5 ${isActive ? 'bg-violet/15 text-ink' : 'hover:bg-panel hover:text-ink'}`}
              >
                {label}
              </NavLink>
            ))}
          </nav>
          {user ? (
            <AccountMenu
              user={user}
              open={accountOpen}
              menuRef={accountMenu}
              onToggle={() => {
                setOpen(false);
                setAccountOpen((current) => !current);
              }}
              onLogout={() => {
                setAccountOpen(false);
                logout();
              }}
            />
          ) : (
            <Link to="/login" className="ml-auto shrink-0 rounded-full bg-violet px-4 py-2 font-display text-sm tracking-wide whitespace-nowrap text-white">Sign in</Link>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-5 py-10">
        <Outlet />
      </main>
      <footer className="mx-auto max-w-6xl px-5 py-8 text-sm text-muted">
        Play, party, and book a lane at Neon Arcade.
      </footer>
    </div>
  );
}

function AccountMenu({
  user,
  open,
  menuRef,
  onToggle,
  onLogout,
}: {
  user: SessionUser;
  open: boolean;
  menuRef: RefObject<HTMLDivElement | null>;
  onToggle: () => void;
  onLogout: () => void;
}) {
  return (
    <div className="relative ml-auto shrink-0" ref={menuRef}>
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`Account menu for ${user.displayName}`}
        onClick={onToggle}
        className="flex items-center gap-2.5 rounded-full border border-line bg-panel py-1 pr-3 pl-1 hover:border-violet"
      >
        <span className="flex size-9 items-center justify-center rounded-full bg-violet/25 font-display text-sm text-mint">
          {initials(user.displayName)}
        </span>
        <span className="min-w-0 text-left leading-tight">
          <span className="block text-[10px] font-semibold tracking-[0.16em] text-mint uppercase">Signed in</span>
          <span className="block max-w-40 truncate font-display text-sm tracking-wide text-ink">{user.displayName}</span>
        </span>
        <Chevron open={open} />
      </button>
      {open && (
        <div role="menu" className="absolute top-full right-0 z-20 mt-3 w-64 rounded-2xl border border-line bg-panel p-2 shadow-xl">
          <div className="border-b border-line px-3 py-3">
            <p className="text-[10px] font-semibold tracking-[0.16em] text-mint uppercase">Signed in</p>
            <p className="mt-1 font-display text-lg leading-none tracking-wide">{user.displayName}</p>
            <p className="mt-1 truncate text-sm text-muted">{user.phone || user.email || 'Customer'}</p>
          </div>
          <div className="mt-1">
            <Link role="menuitem" to="/account/bookings" className={itemClass}>My bookings</Link>
            <Link role="menuitem" to="/account/rewards" className={itemClass}>Rewards</Link>
            <Link role="menuitem" to="/account/profile" className={itemClass}>Profile</Link>
            <button type="button" role="menuitem" onClick={onLogout} className={`${itemClass} w-full text-left text-pink`}>
              Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className={`size-4 text-muted transition ${open ? 'rotate-180' : ''}`}>
      <path d="M5 7.5 10 12.5 15 7.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((part) => part[0]?.toUpperCase() ?? '').join('') || 'NA';
}
