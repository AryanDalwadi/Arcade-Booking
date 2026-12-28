import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { LoyaltyDashboard, LoyaltyTier } from '@arcade/contracts';
import { api } from '../api';
import { useAuth } from '../auth';
import { ListPager, useListPage } from '../Pager';
type HistoryEntry = { id: string; type: string; points: number; reason: string | null; createdAt: string };
type Reward = { id: string; name: string; pointsBonus: number };

export function RewardsPage() {
  const { token, user } = useAuth();
  const [dashboard, setDashboard] = useState<LoyaltyDashboard | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [birthDate, setBirthDate] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  useEffect(() => {
    if (!token) return;
    Promise.all([
      api<LoyaltyDashboard>('/api/loyalty/me', {}, token),
      api<HistoryEntry[]>('/api/loyalty/me/history', {}, token),
      api<Reward[]>('/api/loyalty/rewards', {}, token),
    ]).then(([me, entries, rewardRows]) => {
      setDashboard(me);
      setHistory(entries);
      setRewards(rewardRows);
      setBirthDate(me.birthDate ?? '');
    }).catch((reason: Error) => setError(reason.message));
  }, [token]);

  async function saveBirth(event: FormEvent) {
    event.preventDefault();
    if (!token) return;
    setError('');
    setSaved('');
    try {
      const next = await api<LoyaltyDashboard>('/api/loyalty/me', {
        method: 'PATCH',
        body: JSON.stringify({ birthDate: birthDate || null }),
      }, token);
      setDashboard(next);
      setSaved('Birthday saved. The birthday reward is added on that day.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Birthday could not be saved');
    }
  }

  const filteredHistory = history.filter((entry) => {
    const day = localDay(entry.createdAt);
    if (fromDate && day < fromDate) return false;
    if (toDate && day > toDate) return false;
    return true;
  });
  const paging = useListPage(filteredHistory.length, `${fromDate}|${toDate}`);
  const visibleHistory = filteredHistory.slice(paging.start, paging.start + paging.pageSize);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-4xl">Rewards</h1>
        <Link to="/account/bookings" className="text-sm text-mint">My bookings</Link>
      </div>
      {error && <p className="text-danger">{error}</p>}
      {dashboard && (
        <>
          <section className="rounded-3xl border border-mint/40 bg-panel p-6 shadow-[0_0_36px_#22d3ee22]">
            <div className="flex flex-wrap items-center justify-between gap-6">
              <div className="flex items-center gap-4">
                <div className="flex size-16 shrink-0 items-center justify-center rounded-full border border-mint/50 bg-violet/20 font-display text-xl text-mint">
                  {initials(user?.displayName ?? 'You')}
                </div>
                <div>
                  <p className="text-[11px] uppercase tracking-[0.22em] text-mint">Your rewards</p>
                  <h2 className="mt-1 font-display text-3xl">{user?.displayName ?? 'Your account'}</h2>
                  <p className="mt-1 text-base text-muted">{user?.phone || user?.email}</p>
                  <p className="mt-2 text-sm text-muted">{dashboard.tier?.name ?? 'Silver'} · {dashboard.pendingPoints} pending · {dashboard.expiringPoints} expiring soon</p>
                </div>
              </div>
              <div className="min-w-40 sm:text-right">
                <p className="text-[11px] uppercase tracking-[0.22em] text-mint">Available points</p>
                <p className="font-display text-6xl leading-none text-mint">{dashboard.availablePoints}</p>
                <p className="mt-2 text-sm text-muted">{dashboard.lifetimeEarned} earned · {dashboard.lifetimeRedeemed} redeemed</p>
              </div>
            </div>
          </section>
          <TierProgress tiers={dashboard.tiers} dashboard={dashboard} />
          <form onSubmit={saveBirth} className="rounded-3xl border border-line bg-panel p-6">
            <h2 className="font-display text-xl">Birthday</h2>
            <p className="mt-2 text-sm text-muted">The birthday offer stays off until this date is set.</p>
            <div className="mt-3 flex flex-wrap gap-3">
              <input type="date" value={birthDate} onChange={(event) => setBirthDate(event.target.value)} className="rounded-xl border border-line bg-void px-3 py-3" />
              <button type="submit" className="rounded-full bg-mint px-5 py-3 font-semibold text-mint-ink">Save</button>
            </div>
            {saved && <p className="mt-3 text-sm text-mint">{saved}</p>}
          </form>
          <section>
            <h2 className="font-display text-xl">Benefits</h2>
            <ul className="mt-3 space-y-2 text-sm">
              {rewards.map((reward) => <li key={reward.id} className="rounded-2xl border border-line px-4 py-3">{reward.name} · {reward.pointsBonus} points</li>)}
              {rewards.length === 0 && <li className="text-muted">No extra rewards for this tier yet.</li>}
            </ul>
          </section>
          <section className="rounded-3xl border border-line bg-panel p-6">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="font-display text-xl">History</h2>
                <p className="mt-1 text-sm text-muted">{filteredHistory.length} {filteredHistory.length === 1 ? 'entry' : 'entries'}</p>
              </div>
              <div className="flex flex-wrap gap-3">
                <label className="grid gap-1 text-xs text-muted">From
                  <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className="rounded-xl border border-line bg-void px-3 py-2 text-sm text-ink" />
                </label>
                <label className="grid gap-1 text-xs text-muted">To
                  <input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} className="rounded-xl border border-line bg-void px-3 py-2 text-sm text-ink" />
                </label>
              </div>
            </div>
            {fromDate && toDate && fromDate > toDate && <p className="mt-3 text-sm text-danger">The start date is after the end date.</p>}
            <ul className="mt-4 divide-y divide-line">
              {visibleHistory.map((entry) => (
                <li key={entry.id} className="grid gap-1 py-3 text-sm sm:grid-cols-[170px_1fr_auto] sm:items-center">
                  <span className="text-muted">{new Date(entry.createdAt).toLocaleString()}</span>
                  <span>{entry.reason || historyLabel(entry.type)}</span>
                  <span className={entry.points < 0 ? 'text-danger' : 'text-mint'}>{entry.points > 0 ? `+${entry.points}` : entry.points}</span>
                </li>
              ))}
            </ul>
            {filteredHistory.length === 0 && <p className="mt-4 text-sm text-muted">No points in this date range.</p>}
            <ListPager
              page={paging.page}
              pageSize={paging.pageSize}
              total={filteredHistory.length}
              onPage={paging.setPage}
              onPageSize={paging.setPageSize}
            />
          </section>
        </>
      )}
    </div>
  );
}

function localDay(iso: string) {
  const date = new Date(iso);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function historyLabel(type: string) {
  const labels: Record<string, string> = {
    EARN: 'Earned',
    EARN_PENDING: 'Waiting to be released',
    REDEEM_HOLD: 'Held for checkout',
    REDEEM: 'Redeemed',
    REDEEM_RELEASE: 'Returned to the balance',
    REVERSAL: 'Reversed',
    EXPIRE: 'Expired',
    ADJUST: 'Adjusted',
  };
  return labels[type] ?? type;
}

function TierProgress({ tiers, dashboard }: { tiers: LoyaltyTier[]; dashboard: LoyaltyDashboard }) {
  const rows = tierRows(tiers, dashboard);
  return (
    <section className="rounded-3xl border border-line bg-panel p-6">
      <h2 className="text-center font-display text-sm tracking-[0.24em] text-mint">REWARD TIERS & PROGRESS</h2>
      <ul className="mt-6 grid gap-4">
        {rows.map((row) => (
          <li key={row.tier.id} className={row.current ? 'rounded-2xl border border-mint/40 bg-void px-4 py-4' : 'px-1 py-1'}>
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <p className="font-display text-lg">{row.tier.name}</p>
              <p className="font-display text-sm" style={{ color: row.tone.ink }}>{row.percent}%</p>
            </div>
            <div className="h-3 overflow-hidden rounded-full bg-void">
              <div className="h-full rounded-full" style={{ width: `${row.percent}%`, background: row.tone.bar, boxShadow: row.tone.glow }} />
            </div>
            <p className="mt-2 text-xs text-muted">{row.caption}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (parts[0]?.[0] ?? '?').toUpperCase() + (parts[1]?.[0] ?? '').toUpperCase();
}

function tierRows(tiers: LoyaltyTier[], dashboard: LoyaltyDashboard) {
  const next = dashboard.nextTier;
  const spend = next ? next.minSpendCents - dashboard.spendToNextCents : Number.POSITIVE_INFINITY;
  const bookings = next ? next.minBookings - dashboard.bookingsToNext : Number.POSITIVE_INFINITY;
  return [...tiers].sort((left, right) => left.rank - right.rank).map((tier) => {
    const spendRatio = tier.minSpendCents <= 0 ? 1 : Math.min(1, spend / tier.minSpendCents);
    const bookingRatio = tier.minBookings <= 0 ? 1 : Math.min(1, bookings / tier.minBookings);
    const percent = Math.round(Math.min(spendRatio, bookingRatio) * 100);
    const current = tier.id === dashboard.tier?.id;
    return { tier, percent, current, caption: tierCaption(tier, percent, current, dashboard, spend, bookings), tone: tierTone(tier.name) };
  });
}

function tierCaption(tier: LoyaltyTier, percent: number, current: boolean, dashboard: LoyaltyDashboard, spend: number, bookings: number) {
  if (current) return `Current · ${dashboard.availablePoints} points`;
  if (percent >= 100) return 'Unlocked';
  const knownSpend = Number.isFinite(spend) ? spend : 0;
  const knownBookings = Number.isFinite(bookings) ? bookings : 0;
  const spendLeft = Math.max(0, tier.minSpendCents - knownSpend);
  const bookingsLeft = Math.max(0, tier.minBookings - knownBookings);
  const parts = [];
  if (spendLeft > 0) parts.push(`₹${(spendLeft / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })} more`);
  if (bookingsLeft > 0) parts.push(`${bookingsLeft} more confirmed bookings`);
  return parts.length > 0 ? `Unlocks after ${parts.join(' and ')}` : 'Almost unlocked';
}

function tierTone(name: string) {
  const key = name.toLowerCase();
  if (key.includes('platinum')) return { bar: 'linear-gradient(90deg,#22d3ee,#8b5cf6)', glow: '0 0 16px #22d3eeaa', ink: '#22d3ee' };
  if (key.includes('gold')) return { bar: 'linear-gradient(90deg,#f9ba61,#f59e0b)', glow: '0 0 16px #f9ba61aa', ink: '#f9ba61' };
  return { bar: 'linear-gradient(90deg,#f4f4f8,#a1a1b5)', glow: '0 0 12px #ffffff66', ink: '#e5e7eb' };
}
