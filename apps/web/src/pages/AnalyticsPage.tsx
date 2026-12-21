import { useEffect, useMemo, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api';
import { Modal } from '../components/Modal';
import { TableFooter } from '../components/TableFooter';
import {
  PageTitle,
  ResourceMessage,
  Select,
  fieldClass,
  inputClass,
  noteClass,
  secondaryButtonClass,
  tableClass,
  tableWrapClass,
  tdClass,
  thClass,
} from '../components/ui';

type Preset = 'today' | 'week' | 'month' | 'year' | 'custom';
type Grain = 'day' | 'week' | 'month' | 'year';
type Metric =
  | 'netCash' | 'grossCash' | 'refunds' | 'netGst' | 'gstReversed' | 'netTaxableRevenue' | 'taxableCollected'
  | 'netCgst' | 'netSgst' | 'netIgst' | 'gatewayFee' | 'gatewayTax' | 'missingGatewayEstimate'
  | 'party' | 'machine' | 'confirmed' | 'completed' | 'cancelled'
  | 'coupon' | 'promotion' | 'loyalty' | 'listValue' | 'venue' | 'provider';

type Revenue = {
  currency: string;
  timezone: string;
  machineRevenueExcluded: boolean;
  grossCents: number;
  refundCents: number;
  netCents: number;
  gstCollectedCents: number;
  gstReversedCents: number;
  netGstCents: number;
  taxableCollectedCents: number;
  netTaxableRevenueCents: number;
  netCgstCents: number;
  netSgstCents: number;
  netIgstCents: number;
  untaxedPaymentCount: number;
  exclusivePaymentCount: number;
  inclusivePaymentCount: number;
  allocatedFromCurrentSnapshotCount: number;
  gatewayFeeEstimateCents: number;
  gatewayTaxEstimateCents: number;
  paymentsMissingGatewayEstimate: number;
  previous: { netCents: number; netGstCents: number; netTaxableRevenueCents: number };
  byKind: Array<{ kind: 'PARTY' | 'MACHINE'; netCents: number; netGstCents: number; netTaxableRevenueCents: number }>;
  byStatus: Array<{ status: string; netCents: number; netGstCents: number; netTaxableRevenueCents: number }>;
  byVenue: Array<{ venueId: string | null; name: string; netCents: number; netGstCents: number; netTaxableRevenueCents: number }>;
  byProvider: Array<{ provider: string; netCents: number; netGstCents: number; netTaxableRevenueCents: number }>;
  discounts: { couponCents: number; promotionCents: number; loyaltyCents: number; listValueCents: number };
  series: Array<{ bucket: string; netCents: number; netTaxableRevenueCents: number }>;
  otherCurrencies: string[];
};

type Venue = { id: string; name: string };

type Drilldown = {
  title: string;
  metric: Metric;
  amountLabel: string;
  countOnly?: boolean;
  scopeVenueId?: string;
  scopeMachines?: boolean;
  provider?: string;
};

type TransactionRow = {
  id: string;
  at: string;
  bookingNumber: string;
  kind: 'PARTY' | 'MACHINE';
  status: string;
  entry: 'PAYMENT' | 'REFUND' | 'BOOKING';
  provider: string;
  amountCents: number;
};

type TransactionPage = {
  rows: TransactionRow[];
  page: number;
  pageSize: number;
  totalRows: number;
  totalPages: number;
  totalCents: number;
};

const amountLabels: Record<Metric, string> = {
  netCash: 'Net cash',
  grossCash: 'Gross cash',
  refunds: 'Refund',
  netGst: 'Net GST',
  gstReversed: 'GST reversed',
  netTaxableRevenue: 'Net taxable revenue',
  taxableCollected: 'Taxable amount',
  netCgst: 'Net CGST',
  netSgst: 'Net SGST',
  netIgst: 'Net IGST',
  gatewayFee: 'Estimated fee',
  gatewayTax: 'Estimated fee GST',
  missingGatewayEstimate: 'Missing estimate',
  party: 'Net cash',
  machine: 'Net cash',
  confirmed: 'Net cash',
  completed: 'Net cash',
  cancelled: 'Net cash',
  coupon: 'Coupon discount',
  promotion: 'Promotion discount',
  loyalty: 'Loyalty discount',
  listValue: 'List value',
  venue: 'Net cash',
  provider: 'Net cash',
};

export function AnalyticsPage() {
  const [preset, setPreset] = useState<Preset>('month');
  const [grain, setGrain] = useState<Grain>('day');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [venueId, setVenueId] = useState('');
  const [venues, setVenues] = useState<Venue[]>([]);
  const [report, setReport] = useState<Revenue | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [drilldown, setDrilldown] = useState<Drilldown | null>(null);

  useEffect(() => {
    void api<{ success: true; data: Venue[] }>('/api/catalog/venues')
      .then((body) => setVenues(Array.isArray(body.data) ? body.data : []))
      .catch(() => setVenues([]));
  }, []);

  useEffect(() => {
    const params = new URLSearchParams({ preset, grain });
    if (venueId) params.set('venueId', venueId);
    if (preset === 'custom') {
      if (!from || !to) return;
      params.set('from', from);
      params.set('to', to);
    }
    setStatus('loading');
    void api<{ success: true; data: Revenue }>(`/api/analytics/revenue?${params}`)
      .then((body) => {
        setReport(body.data);
        setStatus('ready');
        setError(null);
      })
      .catch((reason: unknown) => {
        setReport(null);
        setStatus('failed');
        setError(reason instanceof Error ? reason.message : 'Revenue could not be loaded');
      });
  }, [preset, grain, from, to, venueId]);

  const chart = useMemo(() => (report?.series ?? []).map((point) => ({
    bucket: point.bucket,
    cash: point.netCents / 100,
    taxable: point.netTaxableRevenueCents / 100,
  })), [report]);

  function openCard(title: string, metric: Metric, extra: Partial<Drilldown> = {}) {
    setDrilldown({ title, metric, amountLabel: amountLabels[metric], ...extra });
  }

  return (
    <>
      <PageTitle eyebrow="ADMINISTRATION" title="Analytics" />
      <p className="mb-5 max-w-3xl text-sm leading-6 text-muted">
        Net cash is completed payments minus refunds recorded. GST collected from customers is inside that cash and is not arcade revenue. Figures use the tax snapshot frozen on each booking. This is not a GST invoice and not a filed return.
      </p>
      <div className="mb-5 grid gap-3 md:grid-cols-4">
        <label className={fieldClass}>
          Period
          <Select value={preset} onChange={(event) => setPreset(event.target.value as Preset)}>
            <option value="today">Today</option>
            <option value="week">This week</option>
            <option value="month">This month</option>
            <option value="year">This year</option>
            <option value="custom">Custom</option>
          </Select>
        </label>
        <label className={fieldClass}>
          Grain
          <Select value={grain} onChange={(event) => setGrain(event.target.value as Grain)}>
            <option value="day">Day</option>
            <option value="week">Week</option>
            <option value="month">Month</option>
            <option value="year">Year</option>
          </Select>
        </label>
        <label className={fieldClass}>
          Venue
          <Select value={venueId} onChange={(event) => setVenueId(event.target.value)}>
            <option value="">All venues</option>
            {venues.map((venue) => <option key={venue.id} value={venue.id}>{venue.name}</option>)}
          </Select>
        </label>
        {preset === 'custom' && (
          <>
            <label className={fieldClass}>
              From
              <input className={inputClass} type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
            </label>
            <label className={fieldClass}>
              To
              <input className={inputClass} type="date" value={to} onChange={(event) => setTo(event.target.value)} />
            </label>
          </>
        )}
      </div>
      {status === 'loading' && <ResourceMessage kind="loading">Loading revenue…</ResourceMessage>}
      {status === 'failed' && <ResourceMessage kind="error">{error}</ResourceMessage>}
      {status === 'ready' && report && report.grossCents === 0 && report.refundCents === 0 && (
        <ResourceMessage kind="empty">No captured payments in this period.</ResourceMessage>
      )}
      {status === 'ready' && report && (
        <>
          {report.machineRevenueExcluded && (
            <p className={noteClass}>This venue view shows party cash only. Machine cash is not assigned to a venue.</p>
          )}
          {report.otherCurrencies.length > 0 && (
            <p className={noteClass}>Also recorded in {report.otherCurrencies.join(', ')}. Those amounts are not added to {report.currency}.</p>
          )}
          <div className="mb-4 grid gap-3.5 md:grid-cols-3">
            <Stat label="Net cash collected" value={money(report.netCents, report.currency)} detail={delta(report.netCents, report.previous.netCents)} accent onClick={() => openCard('Net cash collected', 'netCash')} />
            <Stat label="Gross cash collected" value={money(report.grossCents, report.currency)} onClick={() => openCard('Gross cash collected', 'grossCash')} />
            <Stat label="Refunds recorded" value={money(report.refundCents, report.currency)} onClick={() => openCard('Refunds recorded', 'refunds')} />
            <Stat label="Net GST collected" value={money(report.netGstCents, report.currency)} detail={delta(report.netGstCents, report.previous.netGstCents)} onClick={() => openCard('Net GST collected', 'netGst')} />
            <Stat label="Net taxable revenue" value={money(report.netTaxableRevenueCents, report.currency)} detail={delta(report.netTaxableRevenueCents, report.previous.netTaxableRevenueCents)} onClick={() => openCard('Net taxable revenue', 'netTaxableRevenue')} />
            <Stat label="Taxable amount collected" value={money(report.taxableCollectedCents, report.currency)} onClick={() => openCard('Taxable amount collected', 'taxableCollected')} />
          </div>
          <p className={noteClass}>Net taxable revenue is cash excluding GST collected from customers. Compared with the previous period.</p>
          <div className="my-4 grid gap-3.5 md:grid-cols-4">
            <Stat label="Net CGST" value={money(report.netCgstCents, report.currency)} onClick={() => openCard('Net CGST', 'netCgst')} />
            <Stat label="Net SGST" value={money(report.netSgstCents, report.currency)} onClick={() => openCard('Net SGST', 'netSgst')} />
            <Stat label="Net IGST" value={money(report.netIgstCents, report.currency)} onClick={() => openCard('Net IGST', 'netIgst')} />
            <Stat label="GST reversed" value={money(report.gstReversedCents, report.currency)} onClick={() => openCard('GST reversed', 'gstReversed')} />
          </div>
          <p className={noteClass}>
            Untaxed payments: {report.untaxedPaymentCount}. Exclusive: {report.exclusivePaymentCount}. Inclusive: {report.inclusivePaymentCount}.
            {report.allocatedFromCurrentSnapshotCount > 0 ? ` ${report.allocatedFromCurrentSnapshotCount} payments use GST allocated from the current booking snapshot.` : ''}
          </p>
          <div className="my-4 grid gap-3.5 md:grid-cols-3">
            <Stat label="Estimated gateway fee" value={money(report.gatewayFeeEstimateCents, report.currency)} onClick={() => openCard('Estimated gateway fee', 'gatewayFee')} />
            <Stat label="Estimated GST on gateway fee" value={money(report.gatewayTaxEstimateCents, report.currency)} onClick={() => openCard('Estimated GST on gateway fee', 'gatewayTax')} />
            <Stat label="Payments without a fee estimate" value={String(report.paymentsMissingGatewayEstimate)} onClick={() => openCard('Payments without a fee estimate', 'missingGatewayEstimate', { countOnly: true })} />
          </div>
          <p className={noteClass}>Gateway fee and GST on that fee are estimates. They are not customer GST and are not deducted from the headlines.</p>
          <div className="my-4 grid gap-3.5 md:grid-cols-2">
            {report.byKind.map((row) => (
              <Stat
                key={row.kind}
                label={row.kind === 'PARTY' ? 'Party net cash' : 'Machine net cash'}
                value={money(row.netCents, report.currency)}
                detail={`GST ${money(row.netGstCents, report.currency)} · Taxable ${money(row.netTaxableRevenueCents, report.currency)}`}
                onClick={() => openCard(row.kind === 'PARTY' ? 'Party net cash' : 'Machine net cash', row.kind === 'PARTY' ? 'party' : 'machine')}
              />
            ))}
            {report.byStatus.map((row) => (
              <Stat
                key={row.status}
                label={`${statusLabel(row.status)} net cash`}
                value={money(row.netCents, report.currency)}
                detail={`GST ${money(row.netGstCents, report.currency)} · Taxable ${money(row.netTaxableRevenueCents, report.currency)}`}
                onClick={() => openCard(`${statusLabel(row.status)} net cash`, statusMetric(row.status))}
              />
            ))}
          </div>
          <div className="my-4 grid gap-3.5 md:grid-cols-4">
            <Stat label="Coupon discounts" value={money(report.discounts.couponCents, report.currency)} onClick={() => openCard('Coupon discounts', 'coupon')} />
            <Stat label="Promotion discounts" value={money(report.discounts.promotionCents, report.currency)} onClick={() => openCard('Promotion discounts', 'promotion')} />
            <Stat label="Loyalty discounts" value={money(report.discounts.loyaltyCents, report.currency)} onClick={() => openCard('Loyalty discounts', 'loyalty')} />
            <Stat label="List value" value={money(report.discounts.listValueCents, report.currency)} onClick={() => openCard('List value', 'listValue')} />
          </div>
          <p className={noteClass}>Discounts are already absent from cash. GST was applied after these discounts. Do not subtract them again.</p>
          <div className="my-6 h-72 rounded-lg border border-line p-4">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chart}>
                <CartesianGrid stroke="#2a2d45" />
                <XAxis dataKey="bucket" stroke="#9aa0b5" />
                <YAxis stroke="#9aa0b5" />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="cash" name="Net cash" stroke="#55f8d2" dot={false} />
                <Line type="monotone" dataKey="taxable" name="Net taxable revenue" stroke="#8b5cf6" dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <MoneyTable
            title="Revenue by venue"
            currency={report.currency}
            rows={report.byVenue.map((row) => ({ key: row.venueId ?? 'machines', name: row.name, netCents: row.netCents, netGstCents: row.netGstCents, netTaxableRevenueCents: row.netTaxableRevenueCents }))}
            onOpen={(row) => openCard(row.name, 'venue', row.key === 'machines' ? { scopeMachines: true } : { scopeVenueId: row.key })}
          />
          <MoneyTable
            title="Revenue by payment provider"
            currency={report.currency}
            rows={report.byProvider.map((row) => ({ key: row.provider, name: row.provider, netCents: row.netCents, netGstCents: row.netGstCents, netTaxableRevenueCents: row.netTaxableRevenueCents }))}
            onOpen={(row) => openCard(row.name, 'provider', { provider: row.key })}
          />
        </>
      )}
      {report && (
        <TransactionModal
          key={drilldown ? `${drilldown.metric}:${drilldown.title}:${drilldown.scopeVenueId ?? ''}:${drilldown.scopeMachines ? 'machines' : ''}:${drilldown.provider ?? ''}` : 'closed'}
          drilldown={drilldown}
          currency={report.currency}
          preset={preset}
          grain={grain}
          from={from}
          to={to}
          venueId={venueId}
          onClose={() => setDrilldown(null)}
        />
      )}
    </>
  );
}

function TransactionModal({
  drilldown,
  currency,
  preset,
  grain,
  from,
  to,
  venueId,
  onClose,
}: {
  drilldown: Drilldown | null;
  currency: string;
  preset: Preset;
  grain: Grain;
  from: string;
  to: string;
  venueId: string;
  onClose: () => void;
}) {
  const [bookingNumber, setBookingNumber] = useState('');
  const [kind, setKind] = useState('');
  const [bookingStatus, setBookingStatus] = useState('');
  const [provider, setProvider] = useState(drilldown?.provider ?? '');
  const [entry, setEntry] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [dense, setDense] = useState(false);
  const [data, setData] = useState<TransactionPage | null>(null);
  const [loadState, setLoadState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!drilldown) return;
    setBookingNumber('');
    setKind('');
    setBookingStatus('');
    setProvider(drilldown.provider ?? '');
    setEntry('');
    setPage(1);
    setPageSize(10);
    setData(null);
  }, [drilldown]);

  useEffect(() => {
    if (!drilldown) return;
    const params = new URLSearchParams({
      preset,
      grain,
      metric: drilldown.metric,
      page: String(page),
      pageSize: String(pageSize),
    });
    if (venueId) params.set('venueId', venueId);
    if (preset === 'custom') {
      if (!from || !to) return;
      params.set('from', from);
      params.set('to', to);
    }
    if (bookingNumber.trim()) params.set('bookingNumber', bookingNumber.trim());
    if (kind) params.set('kind', kind);
    if (bookingStatus) params.set('status', bookingStatus);
    if (provider) params.set('provider', provider);
    if (entry) params.set('entry', entry);
    if (drilldown.scopeVenueId) params.set('scopeVenueId', drilldown.scopeVenueId);
    if (drilldown.scopeMachines) params.set('scopeMachines', 'true');
    setLoadState('loading');
    void api<{ success: true; data: TransactionPage }>(`/api/analytics/revenue/transactions?${params}`)
      .then((body) => {
        setData(body.data);
        setLoadState('ready');
        setLoadError(null);
      })
      .catch((reason: unknown) => {
        setData(null);
        setLoadState('failed');
        setLoadError(reason instanceof Error ? reason.message : 'Transactions could not be loaded');
      });
  }, [drilldown, preset, grain, from, to, venueId, bookingNumber, kind, bookingStatus, provider, entry, page, pageSize]);

  const cellClass = dense ? `${tdClass} py-2` : tdClass;

  return (
    <Modal
      open={drilldown !== null}
      wider
      title={drilldown?.title ?? 'Transactions'}
      subtitle="Latest transactions first. The total is for every matching row, not only this page."
      onClose={onClose}
      footer={<button type="button" className={secondaryButtonClass()} onClick={onClose}>Close</button>}
    >
      <div className="mb-4 grid gap-3 md:grid-cols-5">
        <label className={fieldClass}>
          Booking number
          <input
            className={inputClass}
            value={bookingNumber}
            onChange={(event) => { setBookingNumber(event.target.value); setPage(1); }}
          />
        </label>
        <label className={fieldClass}>
          Party or machine
          <Select value={kind} onChange={(event) => { setKind(event.target.value); setPage(1); }}>
            <option value="">All</option>
            <option value="PARTY">Party</option>
            <option value="MACHINE">Machine</option>
          </Select>
        </label>
        <label className={fieldClass}>
          Status
          <Select value={bookingStatus} onChange={(event) => { setBookingStatus(event.target.value); setPage(1); }}>
            <option value="">All</option>
            <option value="CONFIRMED">Confirmed</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
          </Select>
        </label>
        <label className={fieldClass}>
          Provider
          <input
            className={inputClass}
            value={provider}
            onChange={(event) => { setProvider(event.target.value); setPage(1); }}
          />
        </label>
        <label className={fieldClass}>
          Payment or refund
          <Select value={entry} onChange={(event) => { setEntry(event.target.value); setPage(1); }}>
            <option value="">All</option>
            <option value="PAYMENT">Payment</option>
            <option value="REFUND">Refund</option>
          </Select>
        </label>
      </div>
      {loadState === 'loading' && <ResourceMessage kind="loading">Loading transactions…</ResourceMessage>}
      {loadState === 'failed' && <ResourceMessage kind="error">{loadError}</ResourceMessage>}
      {loadState === 'ready' && data && data.totalRows === 0 && (
        <ResourceMessage kind="empty">No transactions for this card in the selected period.</ResourceMessage>
      )}
      {loadState === 'ready' && data && data.totalRows > 0 && (
        <div className={tableWrapClass}>
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass}>Date</th>
                <th className={thClass}>Booking</th>
                <th className={thClass}>Kind</th>
                <th className={thClass}>Status</th>
                <th className={thClass}>Entry</th>
                <th className={thClass}>Provider</th>
                <th className={thClass}>{drilldown?.amountLabel ?? 'Amount'}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={`${row.entry}-${row.id}`}>
                  <td className={cellClass}>{new Date(row.at).toLocaleString()}</td>
                  <td className={cellClass}>{row.bookingNumber}</td>
                  <td className={cellClass}>{row.kind === 'PARTY' ? 'Party' : 'Machine'}</td>
                  <td className={cellClass}>{row.status.replaceAll('_', ' ')}</td>
                  <td className={cellClass}>{entryLabel(row.entry)}</td>
                  <td className={cellClass}>{row.provider || '—'}</td>
                  <td className={cellClass}>{drilldown?.countOnly ? '1' : money(row.amountCents, currency)}</td>
                </tr>
              ))}
              <tr>
                <td className={cellClass} colSpan={6}><strong>Total</strong></td>
                <td className={cellClass}>
                  <strong>{drilldown?.countOnly ? String(data.totalCents) : money(data.totalCents, currency)}</strong>
                </td>
              </tr>
            </tbody>
          </table>
          <TableFooter
            dense={dense}
            onDenseChange={setDense}
            pageSize={pageSize}
            onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
            totalRecords={data.totalRows}
            currentPage={data.page}
            totalPages={data.totalPages}
            onPageChange={setPage}
          />
        </div>
      )}
    </Modal>
  );
}

function MoneyTable({ title, currency, rows, onOpen }: {
  title: string;
  currency: string;
  rows: Array<{ key: string; name: string; netCents: number; netGstCents: number; netTaxableRevenueCents: number }>;
  onOpen: (row: { key: string; name: string }) => void;
}) {
  return (
    <section className="mb-6">
      <h2 className="mb-3 text-lg">{title}</h2>
      <div className={tableWrapClass}>
        <table className={tableClass}>
          <thead>
            <tr>
              <th className={thClass}>Name</th>
              <th className={thClass}>Net cash</th>
              <th className={thClass}>Net GST</th>
              <th className={thClass}>Taxable revenue</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td className={tdClass} colSpan={4}>No rows in this period.</td></tr>
            )}
            {rows.map((row) => (
              <tr key={row.key} className="cursor-pointer" onClick={() => onOpen(row)}>
                <td className={tdClass}>{row.name}</td>
                <td className={tdClass}>{money(row.netCents, currency)}</td>
                <td className={tdClass}>{money(row.netGstCents, currency)}</td>
                <td className={tdClass}>{money(row.netTaxableRevenueCents, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Stat({ label, value, detail, accent = false, onClick }: { label: string; value: string; detail?: string; accent?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-28 flex-col justify-between rounded-lg border p-5 text-left ${accent ? 'border-mint/47' : 'border-line'}`}
    >
      <span className="text-xs uppercase text-muted">{label}</span>
      <strong className="text-[26px]">{value}</strong>
      {detail ? <span className="text-xs text-muted">{detail}</span> : null}
    </button>
  );
}

function money(cents: number, currency: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${currency} ${(cents / 100).toFixed(2)}`;
  }
}

function delta(current: number, previous: number) {
  if (previous === 0) return 'Previous period —';
  const change = ((current - previous) / previous) * 100;
  return `${change >= 0 ? '+' : ''}${change.toFixed(1)}% vs previous period`;
}

function statusLabel(status: string) {
  if (status === 'CONFIRMED') return 'Confirmed';
  if (status === 'COMPLETED') return 'Completed';
  return 'Cancelled retained';
}

function statusMetric(status: string): Metric {
  if (status === 'COMPLETED') return 'completed';
  if (status === 'CANCELLED') return 'cancelled';
  return 'confirmed';
}

function entryLabel(entry: TransactionRow['entry']) {
  if (entry === 'REFUND') return 'Refund';
  if (entry === 'BOOKING') return 'Booking';
  return 'Payment';
}
