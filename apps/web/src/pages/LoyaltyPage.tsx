import { useEffect, useState, type FormEvent } from 'react';
import type { LoyaltyDashboard, LoyaltyEarnRule, LoyaltyProgram, LoyaltyRedeemRule, LoyaltyReward, LoyaltyTier } from '@arcade/contracts';
import { ApiError, api } from '../api';
import { PageTitle, ResourceMessage, fieldClass, inputClass, toolbarPrimaryButtonClass } from '../components/ui';
import { useMenuAccess } from '../features/menuAccess';

type Report = {
  issued: number;
  redeemed: number;
  expired: number;
  outstanding: number;
  pending: number;
  exceptions: Array<{ kind: string; userId: string; points: number }>;
};
type HistoryEntry = { id: string; type: string; points: number; reason: string | null; createdAt: string };
type CustomerView = {
  dashboard: LoyaltyDashboard;
  history: HistoryEntry[];
};
type Section = 'overview' | 'rules' | 'tiers' | 'customer';

const sections: Array<{ id: Section; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'rules', label: 'Earning and redeeming' },
  { id: 'tiers', label: 'Tiers' },
  { id: 'customer', label: 'Customer' },
];

export function LoyaltyPage() {
  const { canEdit } = useMenuAccess('/admin/loyalty');
  const [section, setSection] = useState<Section>('overview');
  const [program, setProgram] = useState<LoyaltyProgram | null>(null);
  const [earnRules, setEarnRules] = useState<LoyaltyEarnRule[]>([]);
  const [redeem, setRedeem] = useState<LoyaltyRedeemRule | null>(null);
  const [tiers, setTiers] = useState<LoyaltyTier[]>([]);
  const [rewards, setRewards] = useState<LoyaltyReward[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [customerEmail, setCustomerEmail] = useState('');
  const [account, setAccount] = useState<{ id: string; email: string | null; displayName: string; phone?: string | null } | null>(null);
  const [customer, setCustomer] = useState<CustomerView | null>(null);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [points, setPoints] = useState('');
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  function load() {
    setStatus('loading');
    Promise.all([
      api<{ data: LoyaltyProgram }>('/api/loyalty/program'),
      api<{ data: LoyaltyEarnRule[] }>('/api/loyalty/earn-rules'),
      api<{ data: LoyaltyRedeemRule }>('/api/loyalty/redeem-rules'),
      api<{ data: LoyaltyTier[] }>('/api/loyalty/tiers'),
      api<{ data: LoyaltyReward[] }>('/api/loyalty/rewards'),
      api<{ data: Report }>('/api/loyalty/reports'),
    ]).then(([programBody, earnBody, redeemBody, tierBody, rewardBody, reportBody]) => {
      setProgram(programBody.data);
      setEarnRules(earnBody.data);
      setRedeem(redeemBody.data);
      setTiers(tierBody.data);
      setRewards(rewardBody.data);
      setReport(reportBody.data);
      setStatus('ready');
    }).catch((loadError: unknown) => {
      setError(loadError instanceof ApiError ? loadError.message : 'Loyalty could not be loaded');
      setStatus('failed');
    });
  }

  useEffect(load, []);

  async function saveProgram() {
    if (!program || !canEdit) return;
    setNotice('');
    const saved = await api<{ data: LoyaltyProgram }>('/api/loyalty/program', { method: 'PUT', body: JSON.stringify(program) });
    setProgram(saved.data);
    setNotice('Program saved.');
  }

  async function saveEarn(rule: LoyaltyEarnRule) {
    if (!canEdit) return;
    const { id, ...body } = rule;
    const saved = await api<{ data: LoyaltyEarnRule }>(`/api/loyalty/earn-rules/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
    setEarnRules((current) => current.map((item) => item.id === id ? saved.data : item));
    setNotice('Earn rule saved.');
  }

  async function saveRedeem() {
    if (!redeem || !canEdit) return;
    const { id: _id, ...body } = redeem;
    const saved = await api<{ data: LoyaltyRedeemRule }>('/api/loyalty/redeem-rules', { method: 'PUT', body: JSON.stringify(body) });
    setRedeem(saved.data);
    setNotice('Redeem rule saved.');
  }

  async function saveTier(tier: LoyaltyTier) {
    if (!canEdit) return;
    const { id, ...body } = tier;
    const saved = await api<{ data: LoyaltyTier }>(`/api/loyalty/tiers/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
    setTiers((current) => current.map((item) => item.id === id ? saved.data : item));
    setNotice('Tier saved.');
  }

  async function findAccount(email: string) {
    const needle = email.trim().toLowerCase();
    const users = await api<{ data: Array<{ id: string; email: string | null; displayName: string; phone?: string | null }> }>('/api/identity/users');
    const match = users.data.find((user) => (user.email ?? '').toLowerCase() === needle);
    if (!match) throw new ApiError('No account uses that email', 404);
    return match;
  }

  async function loadCustomer(email: string) {
    const match = await findAccount(email);
    const found = await api<{ data: CustomerView }>(`/api/loyalty/customers/${match.id}`);
    setAccount(match);
    setCustomer(found.data);
    return match;
  }

  async function lookup(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setFromDate('');
    setToDate('');
    await loadCustomer(customerEmail);
  }

  async function adjust(event: FormEvent) {
    event.preventDefault();
    if (!canEdit) return;
    setError(null);
    const match = await loadCustomer(customerEmail);
    await api(`/api/loyalty/customers/${match.id}/adjustments`, {
      method: 'POST',
      body: JSON.stringify({ points: Number(points), reason: reason.trim() }),
    });
    setPoints('');
    setReason('');
    setNotice('Adjustment recorded.');
    await loadCustomer(customerEmail);
    const reportBody = await api<{ data: Report }>('/api/loyalty/reports');
    setReport(reportBody.data);
  }

  const earn = earnRules[0];
  const history = customer ? filterHistory(customer.history, fromDate, toDate) : [];

  return (
    <>
      <PageTitle eyebrow="REWARDS" title="Loyalty" />
      <p className="mb-3 max-w-4xl text-sm leading-5 text-muted">
        Set how customers earn points, how they spend them, and look up one account by email.
      </p>
      {status === 'loading' && <ResourceMessage kind="loading">Loading loyalty…</ResourceMessage>}
      {status === 'failed' && <ResourceMessage kind="error">{error}</ResourceMessage>}
      {notice && <p className="mb-4 text-sm text-mint">{notice}</p>}
      {status === 'ready' && program && redeem && report && (
        <div className="grid gap-4">
          <div className="flex flex-wrap gap-2">
            {sections.map((item) => (
              <button
                key={item.id}
                type="button"
                className={item.id === section ? toolbarPrimaryButtonClass() : 'rounded border border-line px-4 py-2.5 text-sm text-white'}
                onClick={() => { setError(null); setSection(item.id); }}
              >
                {item.label}
              </button>
            ))}
          </div>

          {section === 'overview' && (
            <>
              <section className="grid gap-3 sm:grid-cols-5">
                <Metric label="Issued" value={report.issued} />
                <Metric label="Outstanding" value={report.outstanding} />
                <Metric label="Pending" value={report.pending} />
                <Metric label="Redeemed" value={report.redeemed} />
                <Metric label="Expired" value={report.expired} />
              </section>
              <section className="grid gap-3 rounded border border-line p-4 text-sm leading-6">
                <h2 className="text-lg">How it works now</h2>
                {earn && <p>Every ₹{rupees(earn.earnSpendCents)} spent earns {earn.earnPoints} points.</p>}
                <p>{redeem.points} points take ₹{rupees(redeem.discountCents)} off the bill. A customer must use at least {redeem.minPoints} points, and the discount stops at {redeem.maxPercent}% of the bill.</p>
                <p>Points are added {program.creditTiming === 'ON_PAYMENT' ? 'when the booking is confirmed' : 'when the visit is marked complete'} and expire after {program.pointsExpireDays} days.</p>
              </section>
              <section>
                <h2 className="text-lg">Exceptions</h2>
                {report.exceptions.length === 0 && <p className="mt-2 text-sm text-muted">No unrecovered clawbacks, large redemptions, or repeated adjustments.</p>}
                <ul className="mt-2 space-y-1 text-sm">
                  {report.exceptions.map((item, index) => <li key={`${item.kind}-${item.userId}-${index}`}>{item.kind} · {item.userId} · {item.points}</li>)}
                </ul>
              </section>
            </>
          )}

          {section === 'rules' && (
            <div className="grid gap-6">
              <form className="grid gap-3 rounded border border-line p-4" onSubmit={(event) => { event.preventDefault(); void saveProgram().catch((saveError: unknown) => setError(message(saveError))); }}>
                <div>
                  <h2 className="text-lg">When points are given</h2>
                  <p className="mt-1 text-sm text-muted">Choose when a confirmed booking adds points, and what spend counts.</p>
                </div>
                <div className="grid gap-4 sm:grid-cols-3">
                  <label className={fieldClass}>Points last (days)
                    <input className={inputClass} type="number" min={1} value={program.pointsExpireDays} disabled={!canEdit} onChange={(event) => setProgram({ ...program, pointsExpireDays: event.target.valueAsNumber })} />
                  </label>
                  <label className={fieldClass}>Credit points
                    <select className={inputClass} value={program.creditTiming} disabled={!canEdit} onChange={(event) => setProgram({ ...program, creditTiming: event.target.value as LoyaltyProgram['creditTiming'] })}>
                      <option value="ON_PAYMENT">When payment is confirmed</option>
                      <option value="ON_COMPLETION">When the visit is completed</option>
                    </select>
                  </label>
                  <label className={fieldClass}>Count spend from
                    <select className={inputClass} value={program.earnOn} disabled={!canEdit} onChange={(event) => setProgram({ ...program, earnOn: event.target.value as LoyaltyProgram['earnOn'] })}>
                      <option value="NET_PAID">Cash the customer paid</option>
                      <option value="GROSS">Package and add-ons</option>
                    </select>
                  </label>
                  <label className={fieldClass}>Tier period
                    <select className={inputClass} value={program.tierWindow} disabled={!canEdit} onChange={(event) => setProgram({ ...program, tierWindow: event.target.value as LoyaltyProgram['tierWindow'] })}>
                      <option value="CALENDAR_YEAR">This calendar year</option>
                      <option value="ROLLING_DAYS">A rolling number of days</option>
                    </select>
                  </label>
                  <label className={fieldClass}>Period length (days)
                    <input className={inputClass} type="number" min={1} value={program.tierWindowDays} disabled={!canEdit} onChange={(event) => setProgram({ ...program, tierWindowDays: event.target.valueAsNumber })} />
                  </label>
                  <label className={fieldClass}>Keep tier after it ends (days)
                    <input className={inputClass} type="number" min={0} value={program.tierGraceDays} disabled={!canEdit} onChange={(event) => setProgram({ ...program, tierGraceDays: event.target.valueAsNumber })} />
                  </label>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={program.allowWithCoupons} disabled={!canEdit} onChange={(event) => setProgram({ ...program, allowWithCoupons: event.target.checked })} />
                  Points can be used together with a coupon
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={program.allowNegativeAdjustments} disabled={!canEdit} onChange={(event) => setProgram({ ...program, allowNegativeAdjustments: event.target.checked })} />
                  Staff can reduce a balance below zero
                </label>
                {canEdit && (
                  <div className="flex justify-end">
                    <button className={toolbarPrimaryButtonClass()} type="submit">Save timing</button>
                  </div>
                )}
              </form>

              {earnRules.map((rule) => (
                <form key={rule.id} className="grid gap-3 rounded border border-line p-4" onSubmit={(event) => { event.preventDefault(); void saveEarn(rule).catch((saveError: unknown) => setError(message(saveError))); }}>
                  <div>
                    <h2 className="text-lg">Earning</h2>
                    <p className="mt-1 text-sm text-muted">Every ₹{rupees(rule.earnSpendCents)} spent earns {rule.earnPoints} points.</p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className={fieldClass}>Rupees spent
                      <input className={inputClass} type="number" min={0.01} step="0.01" value={rule.earnSpendCents / 100} disabled={!canEdit} onChange={(event) => setEarnRules((current) => current.map((item) => item.id === rule.id ? { ...item, earnSpendCents: rupeesToPaise(event.target.valueAsNumber) } : item))} />
                    </label>
                    <label className={fieldClass}>Points earned
                      <input className={inputClass} type="number" min={1} value={rule.earnPoints} disabled={!canEdit} onChange={(event) => setEarnRules((current) => current.map((item) => item.id === rule.id ? { ...item, earnPoints: event.target.valueAsNumber } : item))} />
                    </label>
                  </div>
                  {canEdit && (
                    <div className="flex justify-end">
                      <button className={toolbarPrimaryButtonClass()} type="submit">Save earning</button>
                    </div>
                  )}
                </form>
              ))}

              <form className="grid gap-3 rounded border border-line p-4" onSubmit={(event) => { event.preventDefault(); void saveRedeem().catch((saveError: unknown) => setError(message(saveError))); }}>
                <div>
                  <h2 className="text-lg">Redeeming</h2>
                  <p className="mt-1 text-sm text-muted">{redeem.points} points take ₹{rupees(redeem.discountCents)} off. The discount stops at {redeem.maxPercent}% of the bill.</p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <label className={fieldClass}>Points in one block
                    <input className={inputClass} type="number" min={1} value={redeem.points} disabled={!canEdit} onChange={(event) => setRedeem({ ...redeem, points: event.target.valueAsNumber })} />
                  </label>
                  <label className={fieldClass}>Rupees off for that block
                    <input className={inputClass} type="number" min={0.01} step="0.01" value={redeem.discountCents / 100} disabled={!canEdit} onChange={(event) => setRedeem({ ...redeem, discountCents: rupeesToPaise(event.target.valueAsNumber) })} />
                  </label>
                  <label className={fieldClass}>Minimum points
                    <input className={inputClass} type="number" min={1} value={redeem.minPoints} disabled={!canEdit} onChange={(event) => setRedeem({ ...redeem, minPoints: event.target.valueAsNumber })} />
                  </label>
                  <label className={fieldClass}>Maximum percent of the bill
                    <input className={inputClass} type="number" min={1} max={100} value={redeem.maxPercent} disabled={!canEdit} onChange={(event) => setRedeem({ ...redeem, maxPercent: event.target.valueAsNumber })} />
                  </label>
                </div>
                {canEdit && (
                  <div className="flex justify-end">
                    <button className={toolbarPrimaryButtonClass()} type="submit">Save redeeming</button>
                  </div>
                )}
              </form>
            </div>
          )}

          {section === 'tiers' && (
            <section className="grid gap-4">
              <div>
                <h2 className="text-lg">Tiers</h2>
                <p className="mt-1 text-sm text-muted">A customer moves up when their spend and confirmed bookings in the period both qualify. The reward rate is a multiplier: 1 is normal, 1.25 is 25% more points.</p>
              </div>
              {tiers.map((tier) => (
                <form key={tier.id} className="grid gap-3 rounded border border-line p-4" onSubmit={(event) => { event.preventDefault(); void saveTier(tier).catch((saveError: unknown) => setError(message(saveError))); }}>
                  <div>
                    <p className="font-semibold">{tier.name}</p>
                    <p className="mt-1 text-sm text-muted">{tierSentence(tier)}</p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-3">
                    <label className={fieldClass}>Minimum spend (₹)
                      <input className={inputClass} type="number" min={0} step="0.01" value={tier.minSpendCents / 100} disabled={!canEdit} onChange={(event) => setTiers((current) => current.map((item) => item.id === tier.id ? { ...item, minSpendCents: rupeesToPaise(event.target.valueAsNumber) } : item))} />
                    </label>
                    <label className={fieldClass}>Minimum confirmed bookings
                      <input className={inputClass} type="number" min={0} value={tier.minBookings} disabled={!canEdit} onChange={(event) => setTiers((current) => current.map((item) => item.id === tier.id ? { ...item, minBookings: event.target.valueAsNumber } : item))} />
                    </label>
                    <label className={fieldClass}>Reward rate
                      <input className={inputClass} type="number" min={0.01} step="0.05" value={tier.multiplierBps / 10000} disabled={!canEdit} onChange={(event) => setTiers((current) => current.map((item) => item.id === tier.id ? { ...item, multiplierBps: rateToBps(event.target.valueAsNumber) } : item))} />
                    </label>
                  </div>
                  <p className="text-sm text-muted">{tier.benefits.join(' · ')}</p>
                  {canEdit && (
                    <div className="flex justify-end">
                      <button className={toolbarPrimaryButtonClass()} type="submit">Save {tier.name}</button>
                    </div>
                  )}
                </form>
              ))}
              <section>
                <h2 className="text-lg">Automatic rewards</h2>
                <ul className="mt-2 space-y-1 text-sm">
                  {rewards.map((reward) => <li key={reward.id}>{reward.name} · {reward.pointsBonus} points · {reward.trigger === 'BIRTHDAY' ? 'On their birthday' : reward.trigger}</li>)}
                </ul>
              </section>
            </section>
          )}

          {section === 'customer' && (
            <section className="grid gap-3 rounded border border-line p-4">
              <div>
                <h2 className="text-lg">Find a customer</h2>
                <p className="mt-1 text-sm text-muted">Use the email they sign in with. The history below can be limited to a date range.</p>
              </div>
              <form className="flex flex-wrap gap-3" onSubmit={(event) => void lookup(event).catch((lookupError: unknown) => setError(message(lookupError)))}>
                <input className={`${inputClass} min-w-72 flex-1`} type="email" placeholder="Customer email" value={customerEmail} onChange={(event) => setCustomerEmail(event.target.value)} required />
                <button className={toolbarPrimaryButtonClass()} type="submit">Open</button>
              </form>
              {customer && account && (
                <>
                  <CustomerHero account={account} dashboard={customer.dashboard} />
                  <TierProgress tiers={customer.dashboard.tiers} dashboard={customer.dashboard} />
                  <DateRange fromDate={fromDate} toDate={toDate} onFrom={setFromDate} onTo={setToDate} />
                  <HistoryList entries={history} resetKey={`${account.id}|${fromDate}|${toDate}|${history.length}`} />
                  {canEdit && (
                    <form className="grid gap-3 sm:grid-cols-3" onSubmit={(event) => void adjust(event).catch((adjustError: unknown) => setError(message(adjustError)))}>
                      <input className={inputClass} type="number" placeholder="Points change" value={points} onChange={(event) => setPoints(event.target.value)} required />
                      <input className={inputClass} placeholder="Reason" value={reason} onChange={(event) => setReason(event.target.value)} minLength={3} required />
                      <button className={toolbarPrimaryButtonClass()} type="submit">Adjust</button>
                    </form>
                  )}
                </>
              )}
            </section>
          )}
          {error && <ResourceMessage kind="error">{error}</ResourceMessage>}
        </div>
      )}
    </>
  );
}

function CustomerHero({ account, dashboard }: { account: { displayName: string; email: string | null; phone?: string | null }; dashboard: LoyaltyDashboard }) {
  const tierName = dashboard.tier?.name ?? 'No tier';
  return (
    <article className="rounded-2xl border border-mint/40 bg-panel p-6 shadow-[0_0_36px_#22d3ee22]">
      <div className="flex flex-wrap items-center justify-between gap-6">
        <div className="flex items-center gap-4">
          <div className="flex size-16 shrink-0 items-center justify-center rounded-full border border-mint/50 bg-violet-deep font-display text-xl text-mint">
            {initials(account.displayName)}
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-[0.22em] text-mint">Signed-in customer</p>
            <h3 className="mt-1 text-3xl">{account.displayName}</h3>
            <p className="mt-1 text-base text-mist">{account.email || account.phone || 'No email'}</p>
            <p className="mt-2 text-sm text-muted">{tierName} · {dashboard.pendingPoints} pending</p>
          </div>
        </div>
        <div className="min-w-40 text-left sm:text-right">
          <p className="text-[11px] uppercase tracking-[0.22em] text-mint">Available points</p>
          <p className="font-display text-6xl leading-none text-mint">{dashboard.availablePoints}</p>
          <p className="mt-2 text-sm text-muted">{dashboard.lifetimeEarned} earned · {dashboard.lifetimeRedeemed} redeemed</p>
        </div>
      </div>
    </article>
  );
}

function TierProgress({ tiers, dashboard }: { tiers: LoyaltyTier[]; dashboard: LoyaltyDashboard }) {
  const rows = tierRows(tiers, dashboard);
  return (
    <section className="rounded-2xl border border-line bg-panel p-6">
      <h3 className="text-center text-sm tracking-[0.24em] text-mint">REWARD TIERS & PROGRESS</h3>
      <ul className="mt-6 grid gap-4">
        {rows.map((row) => (
          <li key={row.tier.id} className={row.current ? 'rounded-xl border border-mint/40 bg-void px-4 py-4' : 'px-1 py-1'}>
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <p className="text-lg">{row.tier.name}</p>
              <p className="font-display text-sm" style={{ color: row.tone.ink }}>{row.percent}%</p>
            </div>
            <div className="h-3 overflow-hidden rounded-full bg-void">
              <div
                className="h-full rounded-full"
                style={{ width: `${row.percent}%`, background: row.tone.bar, boxShadow: row.tone.glow }}
              />
            </div>
            <p className="mt-2 text-xs text-muted">{row.caption}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function DateRange({ fromDate, toDate, onFrom, onTo }: { fromDate: string; toDate: string; onFrom: (value: string) => void; onTo: (value: string) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className={fieldClass}>From
        <input className={inputClass} type="date" value={fromDate} onChange={(event) => onFrom(event.target.value)} />
      </label>
      <label className={fieldClass}>To
        <input className={inputClass} type="date" value={toDate} onChange={(event) => onTo(event.target.value)} />
      </label>
    </div>
  );
}

function HistoryList({ entries, resetKey }: { entries: HistoryEntry[]; resetKey: string }) {
  const paging = useListPage(entries.length, resetKey);
  if (entries.length === 0) return <p className="text-sm text-muted">No points in this date range.</p>;
  const visible = entries.slice(paging.start, paging.start + paging.pageSize);
  return (
    <div>
      <ul className="divide-y divide-line rounded border border-line">
        {visible.map((entry) => (
          <li key={entry.id} className="grid gap-1 px-4 py-3 text-sm sm:grid-cols-[160px_1fr_auto] sm:items-center">
            <span className="text-muted">{new Date(entry.createdAt).toLocaleString()}</span>
            <span>{entry.reason || historyLabel(entry.type)}</span>
            <span className={entry.points < 0 ? 'text-danger' : 'text-mint'}>{entry.points > 0 ? `+${entry.points}` : entry.points}</span>
          </li>
        ))}
      </ul>
      <ListPager
        page={paging.page}
        pageSize={paging.pageSize}
        total={entries.length}
        onPage={paging.setPage}
        onPageSize={paging.setPageSize}
      />
    </div>
  );
}

const PAGE_SIZES = [5, 10, 15] as const;

function useListPage(total: number, resetKey: string) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[0]);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(page, totalPages);

  useEffect(() => {
    setPage(1);
  }, [resetKey]);

  useEffect(() => {
    setPage((value) => Math.min(value, totalPages));
  }, [totalPages]);

  return {
    page: current,
    pageSize,
    totalPages,
    start: (current - 1) * pageSize,
    setPage,
    setPageSize(size: number) {
      setPageSize(size);
      setPage(1);
    },
  };
}

function ListPager({
  page,
  pageSize,
  total,
  onPage,
  onPageSize,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
}) {
  if (total === 0) return null;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = (page - 1) * pageSize;
  const end = Math.min(total, start + pageSize);
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
      <p className="text-sm text-muted">{start + 1}–{end} of {total}</p>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1" role="group" aria-label="Rows per page">
          <span className="pr-1 text-sm text-muted">Per page</span>
          {PAGE_SIZES.map((size) => (
            <button
              key={size}
              type="button"
              aria-pressed={size === pageSize}
              onClick={() => onPageSize(size)}
              className={`rounded-full px-3 py-1 text-sm ${size === pageSize ? 'bg-violet text-white' : 'border border-line text-muted'}`}
            >
              {size}
            </button>
          ))}
        </div>
        <button type="button" className={stepClass} disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        {pageNumbers(page, totalPages).map((item, index) => (
          item === 'gap' ? (
            <span key={`gap-${index}`} className="px-1 text-sm text-muted">…</span>
          ) : (
            <button
              key={item}
              type="button"
              aria-current={item === page ? 'page' : undefined}
              onClick={() => onPage(item)}
              className={`min-w-8 rounded-full px-2 py-1 text-sm ${item === page ? 'bg-mint font-semibold text-mint-ink' : 'text-muted'}`}
            >
              {item}
            </button>
          )
        ))}
        <button type="button" className={stepClass} disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Next</button>
      </div>
    </div>
  );
}

const stepClass = 'rounded-full border border-line px-3 py-1 text-sm text-ink disabled:opacity-40';

function pageNumbers(page: number, total: number) {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const items: Array<number | 'gap'> = [1];
  const left = Math.max(2, page - 1);
  const right = Math.min(total - 1, page + 1);
  if (left > 2) items.push('gap');
  for (let number = left; number <= right; number += 1) items.push(number);
  if (right < total - 1) items.push('gap');
  items.push(total);
  return items;
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <article className="rounded border border-line p-4">
      <p className="text-xs uppercase text-muted">{label}</p>
      <p className="text-2xl">{value}</p>
    </article>
  );
}

function filterHistory(entries: HistoryEntry[], fromDate: string, toDate: string) {
  return entries.filter((entry) => {
    const day = localDay(entry.createdAt);
    if (fromDate && day < fromDate) return false;
    if (toDate && day > toDate) return false;
    return true;
  });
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
  if (spendLeft > 0) parts.push(`₹${rupees(spendLeft)} more`);
  if (bookingsLeft > 0) parts.push(`${bookingsLeft} more confirmed bookings`);
  return parts.length > 0 ? `Unlocks after ${parts.join(' and ')}` : 'Almost unlocked';
}

function tierTone(name: string) {
  const key = name.toLowerCase();
  if (key.includes('platinum')) return { bar: 'linear-gradient(90deg,#22d3ee,#8b5cf6)', glow: '0 0 16px #22d3eeaa', ink: '#22d3ee' };
  if (key.includes('gold')) return { bar: 'linear-gradient(90deg,#f9ba61,#f59e0b)', glow: '0 0 16px #f9ba61aa', ink: '#f9ba61' };
  return { bar: 'linear-gradient(90deg,#f4f4f8,#a1a1b5)', glow: '0 0 12px #ffffff66', ink: '#e5e7eb' };
}

function tierSentence(tier: LoyaltyTier) {
  const rate = (tier.multiplierBps / 10000).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  if (tier.minSpendCents === 0 && tier.minBookings === 0) return `Starting tier. Customers earn ${rate}× points.`;
  return `Reached after ₹${rupees(tier.minSpendCents)} spent and ${tier.minBookings} confirmed bookings. Earn ${rate}× points.`;
}

function rupees(paise: number) {
  return (paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

function rupeesToPaise(rupeesAmount: number) {
  if (!Number.isFinite(rupeesAmount) || rupeesAmount < 0) return 0;
  return Math.round(rupeesAmount * 100);
}

function rateToBps(rate: number) {
  if (!Number.isFinite(rate) || rate <= 0) return 10000;
  return Math.round(rate * 10000);
}

function message(error: unknown) {
  return error instanceof ApiError ? error.message : 'That change could not be saved';
}
