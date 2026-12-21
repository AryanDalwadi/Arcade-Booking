import { useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../api';
import { excelBlob, type ExcelSheet } from '../analyticsExcel';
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
  toolbarPrimaryButtonClass,
} from '../components/ui';

type Preset = 'today' | 'yesterday' | 'last7' | 'last30' | 'week' | 'month' | 'previousMonth' | 'year' | 'custom';
type Grain = 'day' | 'week' | 'month' | 'year';
type AnalyticsTab = 'overview' | 'revenue' | 'bookings' | 'performance' | 'demand';
type Metric =
  | 'netCash' | 'grossCash' | 'refunds' | 'netGst' | 'gstReversed' | 'netTaxableRevenue' | 'taxableCollected'
  | 'netCgst' | 'netSgst' | 'netIgst' | 'gatewayFee' | 'gatewayTax' | 'missingGatewayEstimate'
  | 'party' | 'machine' | 'confirmed' | 'completed' | 'cancelled'
  | 'coupon' | 'promotion' | 'loyalty' | 'listValue' | 'venue' | 'provider';
type RecordMetric =
  | 'totalBookings' | 'partyBookings' | 'machineBookings' | 'newBookings' | 'cancelledBookings'
  | 'confirmedBookings' | 'completedBookings'
  | 'abv' | 'partyAbv' | 'machineAbv'
  | 'cancellationRate' | 'partyCancellation' | 'machineCancellation'
  | 'unpaidPending' | 'unpaidFailed' | 'unpaidExpired'
  | 'pendingCancellations' | 'refundCancellations'
  | 'package' | 'venueBookings' | 'utilization' | 'peak'
  | 'weekdayVisits' | 'weekendVisits';

type Revenue = {
  currency: string;
  from: string;
  to: string;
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

type Overview = {
  bookings: {
    total: number;
    party: number;
    machine: number;
    created: number;
    cancelled: number;
    previousTotal: number;
    byStatus: Array<{ status: string; count: number }>;
    unpaid: { pending: number; failed: number; expired: number };
    series: Array<{ bucket: string; total: number; party: number; machine: number; cancelled: number }>;
  };
  cancellations: {
    rate: number;
    partyRate: number;
    machineRate: number;
    previousRate: number;
    pendingRequests: number;
    refundRelated: number;
    reasons: { rows: Array<{ reason: string; count: number }>; withoutReason: number };
    byVenue: Array<{ venueId: string; name: string; rate: number; cancelled: number; total: number }>;
    series: Array<{ bucket: string; cancelled: number; total: number; rate: number }>;
  };
  abv: {
    cents: number;
    partyCents: number;
    machineCents: number;
    previousCents: number;
    series: Array<{ bucket: string; cents: number }>;
  };
  venues: {
    rows: Array<{ venueId: string; name: string; bookings: number; netCents: number; averageValueCents: number; cancellationRate: number; contribution: number }>;
    top: { name: string; netCents: number } | null;
    lowest: { name: string; netCents: number } | null;
    inactive: string[];
  };
  packages: {
    rows: Array<{ venueId: string; packageCode: string; currentName: string; bookings: number; packageCents: number; averageGuests: number; averageValueCents: number }>;
    mostPopular: { packageCode: string; currentName: string; bookings: number } | null;
    leastPopular: { packageCode: string; currentName: string; bookings: number } | null;
  };
  utilization: {
    available: boolean;
    reason: string | null;
    percent: number | null;
    bookedMinutes: number;
    availableMinutes: number;
    machines: Array<{ machineId: string; name: string; bookedMinutes: number; availableMinutes: number; percent: number | null; bookings: number }>;
    series: Array<{ bucket: string; percent: number | null; bookedMinutes: number }>;
  };
  demand: {
    peakHour: number | null;
    hours: Array<{ hour: number; count: number }>;
    weekday: number;
    weekend: number;
    heatmap: Array<{ weekday: number; hour: number; count: number }>;
  };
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
type RecordDrilldown = {
  title: string;
  metric: RecordMetric;
  packageCode?: string;
  scopeVenueId?: string;
  hour?: number;
  weekday?: number;
  bucket?: string;
  valueKind: 'count' | 'money' | 'rate' | 'minutes';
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
type TransactionPage = { rows: TransactionRow[]; page: number; pageSize: number; totalRows: number; totalPages: number; totalCents: number };
type RecordRow = {
  id: string;
  startAt: string;
  bookingNumber: string;
  kind: 'PARTY' | 'MACHINE';
  status: string;
  paymentStatus: string;
  packageCode: string | null;
  guestCount: number | null;
  durationMinutes: number;
  amountCents: number;
};
type RecordPage = { rows: RecordRow[]; page: number; pageSize: number; totalRows: number; totalPages: number; totalCents: number };

const amountLabels: Record<Metric, string> = {
  netCash: 'Net cash', grossCash: 'Gross cash', refunds: 'Refund', netGst: 'Net GST', gstReversed: 'GST reversed',
  netTaxableRevenue: 'Net taxable revenue', taxableCollected: 'Taxable amount', netCgst: 'Net CGST', netSgst: 'Net SGST',
  netIgst: 'Net IGST', gatewayFee: 'Estimated fee', gatewayTax: 'Estimated fee GST', missingGatewayEstimate: 'Missing estimate',
  party: 'Net cash', machine: 'Net cash', confirmed: 'Net cash', completed: 'Net cash', cancelled: 'Net cash',
  coupon: 'Coupon discount', promotion: 'Promotion discount', loyalty: 'Loyalty discount', listValue: 'List value',
  venue: 'Net cash', provider: 'Net cash',
};

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const analyticsTabs: Array<{ id: AnalyticsTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'revenue', label: 'Revenue' },
  { id: 'bookings', label: 'Bookings' },
  { id: 'performance', label: 'Performance' },
  { id: 'demand', label: 'Demand' },
];

export function AnalyticsPage() {
  const [preset, setPreset] = useState<Preset>('month');
  const [grain, setGrain] = useState<Grain>('day');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [venueId, setVenueId] = useState('');
  const [kind, setKind] = useState('');
  const [bookingStatus, setBookingStatus] = useState('');
  const [paymentStatus, setPaymentStatus] = useState('');
  const [venues, setVenues] = useState<Venue[]>([]);
  const [report, setReport] = useState<Revenue | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [drilldown, setDrilldown] = useState<Drilldown | null>(null);
  const [recordDrilldown, setRecordDrilldown] = useState<RecordDrilldown | null>(null);
  const [tab, setTab] = useState<AnalyticsTab>('overview');
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  useEffect(() => {
    void api<{ success: true; data: Venue[] }>('/api/catalog/venues')
      .then((body) => setVenues(Array.isArray(body.data) ? body.data : []))
      .catch(() => setVenues([]));
  }, []);

  useEffect(() => {
    const params = filterParams({ preset, grain, from, to, venueId, kind, bookingStatus, paymentStatus });
    if (!params) return;
    setStatus('loading');
    void Promise.all([
      api<{ success: true; data: Revenue }>(`/api/analytics/revenue?${params}`),
      api<{ success: true; data: Overview }>(`/api/analytics/overview?${params}`),
    ])
      .then(([revenue, next]) => {
        setReport(revenue.data);
        setOverview(next.data);
        setStatus('ready');
        setError(null);
      })
      .catch((reason: unknown) => {
        setReport(null);
        setOverview(null);
        setStatus('failed');
        setError(reason instanceof Error ? reason.message : 'Analytics could not be loaded');
      });
  }, [preset, grain, from, to, venueId, kind, bookingStatus, paymentStatus]);

  const chart = useMemo(() => (report?.series ?? []).map((point) => ({
    bucket: point.bucket,
    cash: point.netCents / 100,
    taxable: point.netTaxableRevenueCents / 100,
  })), [report]);

  function openCard(title: string, metric: Metric, extra: Partial<Drilldown> = {}) {
    setDrilldown({ title, metric, amountLabel: amountLabels[metric], ...extra });
  }

  function resetFilters() {
    setPreset('month');
    setGrain('day');
    setFrom('');
    setTo('');
    setVenueId('');
    setKind('');
    setBookingStatus('');
    setPaymentStatus('');
  }

  async function downloadReport() {
    if (!report || !overview) return;
    const params = filterParams({ preset, grain, from, to, venueId, kind, bookingStatus, paymentStatus });
    if (!params) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      const bookings = tab === 'overview' || tab === 'bookings' ? await loadReportBookings(params) : [];
      const sheets = buildAnalyticsSheets({
        tab,
        report,
        overview,
        bookings,
        filters: {
          preset,
          grain,
          from,
          to,
          venue: venues.find((venue) => venue.id === venueId)?.name ?? 'All venues',
          kind: kind || 'All',
          bookingStatus: bookingStatus || 'All',
          paymentStatus: paymentStatus || 'All',
        },
      });
      const blob = excelBlob(sheets);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `analytics-${tab === 'overview' ? 'full' : tab}-${preset}-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      setDownloadError(reason instanceof Error ? reason.message : 'Report could not be downloaded');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <>
      <PageTitle
        eyebrow="ADMINISTRATION"
        title="Analytics"
        action={(
          <button type="button" className={toolbarPrimaryButtonClass()} onClick={() => void downloadReport()} disabled={status !== 'ready' || !report || !overview || downloading}>
            {downloading ? 'Preparing Excel…' : tab === 'overview' ? 'Download full Excel' : `Download ${analyticsTabs.find((item) => item.id === tab)?.label ?? 'tab'} Excel`}
          </button>
        )}
      />
      <p className="mb-5 max-w-3xl text-sm leading-6 text-muted">
        Revenue uses payment capture dates. Booking volume, cancellations, average booking value, packages, utilization, and peak hours use visit start times. GST collected from customers is inside cash and is not arcade revenue.
      </p>
      <div className="mb-5 grid gap-3 md:grid-cols-4">
        <label className={fieldClass}>
          Period
          <Select value={preset} onChange={(event) => setPreset(event.target.value as Preset)}>
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="last7">Last 7 days</option>
            <option value="last30">Last 30 days</option>
            <option value="week">This week</option>
            <option value="month">This month</option>
            <option value="previousMonth">Previous month</option>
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
        <label className={fieldClass}>
          Booking type
          <Select value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="">All</option>
            <option value="PARTY">Party</option>
            <option value="MACHINE">Machine</option>
          </Select>
        </label>
        <label className={fieldClass}>
          Booking status
          <Select value={bookingStatus} onChange={(event) => setBookingStatus(event.target.value)}>
            <option value="">All</option>
            <option value="CONFIRMED">Confirmed</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
            <option value="PENDING_PAYMENT">Pending payment</option>
            <option value="PAYMENT_FAILED">Payment failed</option>
            <option value="EXPIRED">Expired</option>
          </Select>
        </label>
        <label className={fieldClass}>
          Payment status
          <Select value={paymentStatus} onChange={(event) => setPaymentStatus(event.target.value)}>
            <option value="">All</option>
            <option value="COMPLETED">Completed</option>
            <option value="PENDING">Pending</option>
            <option value="FAILED">Failed</option>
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
        <div className="flex items-end">
          <button type="button" className={secondaryButtonClass()} onClick={resetFilters}>Reset filters</button>
        </div>
      </div>
      {downloadError && <ResourceMessage kind="error">{downloadError}</ResourceMessage>}
      {status === 'loading' && <ResourceMessage kind="loading">Loading analytics…</ResourceMessage>}
      {status === 'failed' && <ResourceMessage kind="error">{error}</ResourceMessage>}
      {status === 'ready' && report && overview && report.grossCents === 0 && report.refundCents === 0 && overview.bookings.total === 0 && (
        <ResourceMessage kind="empty">No captured payments or paid visits in this period.</ResourceMessage>
      )}
      {status === 'ready' && report && overview && (
        <>
          {report.machineRevenueExcluded && (
            <p className={noteClass}>This venue view shows party cash only. Machine cash is not assigned to a venue.</p>
          )}
          <div className="mb-5 flex flex-wrap gap-2" role="tablist" aria-label="Analytics sections">
            {analyticsTabs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={`rounded border px-4 py-2 text-sm ${tab === item.id ? 'border-mint text-mint' : 'border-line text-muted'}`}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          {tab === 'overview' && (
          <div className="mb-4 grid gap-3.5 md:grid-cols-5">
            <Stat label="Total revenue" title="Net cash collected on the cash clock: completed payments minus refunds." value={money(report.netCents, report.currency)} detail={delta(report.netCents, report.previous.netCents)} accent onClick={() => openCard('Net cash collected', 'netCash')} />
            <Stat label="Total bookings" title="Paid bookings whose visit starts in this period." value={String(overview.bookings.total)} detail={countDelta(overview.bookings.total, overview.bookings.previousTotal)} onClick={() => setRecordDrilldown({ title: 'Total bookings', metric: 'totalBookings', valueKind: 'count' })} />
            <Stat label="Average booking value" title="Net cash of paid visits in this period, divided by those bookings. Refunds reduce the value." value={money(overview.abv.cents, report.currency)} detail={delta(overview.abv.cents, overview.abv.previousCents)} onClick={() => setRecordDrilldown({ title: 'Average booking value', metric: 'abv', valueKind: 'money' })} />
            <Stat label="Cancellation rate" title="Cancelled paid visits divided by paid visits. Expired and failed payments are not cancellations." value={percent(overview.cancellations.rate)} detail={percentDelta(overview.cancellations.rate, overview.cancellations.previousRate)} onClick={() => setRecordDrilldown({ title: 'Cancellation rate', metric: 'cancellationRate', valueKind: 'rate' })} />
            <Stat label="Machine utilization" title="Booked machine minutes divided by available operating minutes. Booking count is not utilization." value={overview.utilization.percent == null ? '—' : percent(overview.utilization.percent)} detail={overview.utilization.available ? `${overview.utilization.bookedMinutes} booked / ${Math.round(overview.utilization.availableMinutes)} available minutes` : overview.utilization.reason ?? ''} onClick={() => setRecordDrilldown({ title: 'Machine utilization', metric: 'utilization', valueKind: 'minutes' })} />
          </div>
          )}

          {tab === 'revenue' && (
          <>
          <h2 className="mb-3 text-lg">Revenue</h2>
          <div className="mb-4 grid gap-3.5 md:grid-cols-3">
            <Stat label="Net cash collected" value={money(report.netCents, report.currency)} detail={delta(report.netCents, report.previous.netCents)} onClick={() => openCard('Net cash collected', 'netCash')} />
            <Stat label="Gross cash collected" value={money(report.grossCents, report.currency)} onClick={() => openCard('Gross cash collected', 'grossCash')} />
            <Stat label="Refunds recorded" value={money(report.refundCents, report.currency)} onClick={() => openCard('Refunds recorded', 'refunds')} />
            <Stat label="Net GST collected" value={money(report.netGstCents, report.currency)} detail={delta(report.netGstCents, report.previous.netGstCents)} onClick={() => openCard('Net GST collected', 'netGst')} />
            <Stat label="Net taxable revenue" value={money(report.netTaxableRevenueCents, report.currency)} detail={delta(report.netTaxableRevenueCents, report.previous.netTaxableRevenueCents)} onClick={() => openCard('Net taxable revenue', 'netTaxableRevenue')} />
            <Stat label="Taxable amount collected" value={money(report.taxableCollectedCents, report.currency)} onClick={() => openCard('Taxable amount collected', 'taxableCollected')} />
          </div>
          <div className="my-4 grid gap-3.5 md:grid-cols-4">
            <Stat label="Net CGST" value={money(report.netCgstCents, report.currency)} onClick={() => openCard('Net CGST', 'netCgst')} />
            <Stat label="Net SGST" value={money(report.netSgstCents, report.currency)} onClick={() => openCard('Net SGST', 'netSgst')} />
            <Stat label="Net IGST" value={money(report.netIgstCents, report.currency)} onClick={() => openCard('Net IGST', 'netIgst')} />
            <Stat label="GST reversed" value={money(report.gstReversedCents, report.currency)} onClick={() => openCard('GST reversed', 'gstReversed')} />
          </div>
          <div className="my-4 grid gap-3.5 md:grid-cols-3">
            <Stat label="Estimated gateway fee" value={money(report.gatewayFeeEstimateCents, report.currency)} onClick={() => openCard('Estimated gateway fee', 'gatewayFee')} />
            <Stat label="Estimated GST on gateway fee" value={money(report.gatewayTaxEstimateCents, report.currency)} onClick={() => openCard('Estimated GST on gateway fee', 'gatewayTax')} />
            <Stat label="Payments without a fee estimate" value={String(report.paymentsMissingGatewayEstimate)} onClick={() => openCard('Payments without a fee estimate', 'missingGatewayEstimate', { countOnly: true })} />
          </div>
          <div className="my-4 grid gap-3.5 md:grid-cols-2">
            {report.byKind.map((row) => (
              <Stat key={row.kind} label={row.kind === 'PARTY' ? 'Party net cash' : 'Machine net cash'} value={money(row.netCents, report.currency)} detail={`GST ${money(row.netGstCents, report.currency)} · Taxable ${money(row.netTaxableRevenueCents, report.currency)}`} onClick={() => openCard(row.kind === 'PARTY' ? 'Party net cash' : 'Machine net cash', row.kind === 'PARTY' ? 'party' : 'machine')} />
            ))}
          </div>
          <div className="my-4 grid gap-3.5 md:grid-cols-4">
            <Stat label="Coupon discounts" value={money(report.discounts.couponCents, report.currency)} onClick={() => openCard('Coupon discounts', 'coupon')} />
            <Stat label="Promotion discounts" value={money(report.discounts.promotionCents, report.currency)} onClick={() => openCard('Promotion discounts', 'promotion')} />
            <Stat label="Loyalty discounts" value={money(report.discounts.loyaltyCents, report.currency)} onClick={() => openCard('Loyalty discounts', 'loyalty')} />
            <Stat label="List value" value={money(report.discounts.listValueCents, report.currency)} onClick={() => openCard('List value', 'listValue')} />
          </div>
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
          <MoneyTable title="Revenue by venue" currency={report.currency} rows={report.byVenue.map((row) => ({ key: row.venueId ?? 'machines', name: row.name, netCents: row.netCents, netGstCents: row.netGstCents, netTaxableRevenueCents: row.netTaxableRevenueCents }))} onOpen={(row) => openCard(row.name, 'venue', row.key === 'machines' ? { scopeMachines: true } : { scopeVenueId: row.key })} />
          <MoneyTable title="Revenue by payment provider" currency={report.currency} rows={report.byProvider.map((row) => ({ key: row.provider, name: row.provider, netCents: row.netCents, netGstCents: row.netGstCents, netTaxableRevenueCents: row.netTaxableRevenueCents }))} onOpen={(row) => openCard(row.name, 'provider', { provider: row.key })} />
          </>
          )}

          {tab === 'bookings' && (
          <>
          <h2 className="mb-3 text-lg">Bookings</h2>
          <div className="mb-4 grid gap-3.5 md:grid-cols-4">
            <Stat label="Party bookings" value={String(overview.bookings.party)} onClick={() => setRecordDrilldown({ title: 'Party bookings', metric: 'partyBookings', valueKind: 'count' })} />
            <Stat label="Machine bookings" value={String(overview.bookings.machine)} onClick={() => setRecordDrilldown({ title: 'Machine bookings', metric: 'machineBookings', valueKind: 'count' })} />
            <Stat label="New paid bookings" title="Paid bookings created in this period, not visit date." value={String(overview.bookings.created)} onClick={() => setRecordDrilldown({ title: 'New paid bookings', metric: 'newBookings', valueKind: 'count' })} />
            <Stat label="Cancelled bookings" value={String(overview.bookings.cancelled)} onClick={() => setRecordDrilldown({ title: 'Cancelled bookings', metric: 'cancelledBookings', valueKind: 'count' })} />
          </div>
          <div className="mb-4 grid gap-3.5 md:grid-cols-3">
            {overview.bookings.byStatus.map((row) => (
              <Stat key={row.status} label={`${statusLabel(row.status)} visits`} value={String(row.count)} onClick={() => setRecordDrilldown({ title: `${statusLabel(row.status)} visits`, metric: row.status === 'COMPLETED' ? 'completedBookings' : row.status === 'CANCELLED' ? 'cancelledBookings' : 'confirmedBookings', valueKind: 'count' })} />
            ))}
          </div>
          <div className="mb-4 grid gap-3.5 md:grid-cols-3">
            <Stat label="Unpaid pending" title="Not counted as bookings or cancellations." value={String(overview.bookings.unpaid.pending)} onClick={() => setRecordDrilldown({ title: 'Unpaid pending', metric: 'unpaidPending', valueKind: 'count' })} />
            <Stat label="Payment failed" title="Not counted as cancellations." value={String(overview.bookings.unpaid.failed)} onClick={() => setRecordDrilldown({ title: 'Payment failed', metric: 'unpaidFailed', valueKind: 'count' })} />
            <Stat label="Expired unpaid" title="Hold or payment-grace timeout. Not a cancellation." value={String(overview.bookings.unpaid.expired)} onClick={() => setRecordDrilldown({ title: 'Expired unpaid', metric: 'unpaidExpired', valueKind: 'count' })} />
          </div>
          <div className="my-6 h-72 rounded-lg border border-line p-4">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={overview.bookings.series} onClick={(state) => {
                const bucket = typeof state?.activeLabel === 'string' ? state.activeLabel : undefined;
                if (bucket) setRecordDrilldown({ title: `Visits ${bucket}`, metric: 'totalBookings', bucket, valueKind: 'count' });
              }}>
                <CartesianGrid stroke="#2a2d45" />
                <XAxis dataKey="bucket" stroke="#9aa0b5" />
                <YAxis stroke="#9aa0b5" allowDecimals={false} />
                <Tooltip />
                <Legend />
                <Bar dataKey="party" name="Party" fill="#55f8d2" />
                <Bar dataKey="machine" name="Machine" fill="#8b5cf6" />
                <Bar dataKey="cancelled" name="Cancelled" fill="#f87171" />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mb-4 grid gap-3.5 md:grid-cols-4">
            <Stat label="Party cancellation rate" value={percent(overview.cancellations.partyRate)} onClick={() => setRecordDrilldown({ title: 'Party cancellation rate', metric: 'partyCancellation', valueKind: 'rate' })} />
            <Stat label="Machine cancellation rate" value={percent(overview.cancellations.machineRate)} onClick={() => setRecordDrilldown({ title: 'Machine cancellation rate', metric: 'machineCancellation', valueKind: 'rate' })} />
            <Stat label="Pending cancellation requests" value={String(overview.cancellations.pendingRequests)} onClick={() => setRecordDrilldown({ title: 'Pending cancellation requests', metric: 'pendingCancellations', valueKind: 'count' })} />
            <Stat label="Refund-related cancellations" value={String(overview.cancellations.refundRelated)} onClick={() => setRecordDrilldown({ title: 'Refund-related cancellations', metric: 'refundCancellations', valueKind: 'count' })} />
          </div>
          <p className={noteClass}>
            Cancellation reasons: {overview.cancellations.reasons.rows.map((row) => `${row.reason.replaceAll('_', ' ')} ${row.count}`).join(' · ') || 'none recorded'}.
            {overview.cancellations.reasons.withoutReason > 0 ? ` ${overview.cancellations.reasons.withoutReason} cancelled bookings have no cancellation record.` : ''}
          </p>
          <div className="mb-4 grid gap-3.5 md:grid-cols-2">
            <Stat label="Party average value" value={money(overview.abv.partyCents, report.currency)} onClick={() => setRecordDrilldown({ title: 'Party average value', metric: 'partyAbv', valueKind: 'money' })} />
            <Stat label="Machine average value" value={money(overview.abv.machineCents, report.currency)} onClick={() => setRecordDrilldown({ title: 'Machine average value', metric: 'machineAbv', valueKind: 'money' })} />
          </div>
          </>
          )}

          {tab === 'performance' && (
          <>
          <h2 className="mb-3 text-lg">Venue and package performance</h2>
          {overview.venues.top && <p className={noteClass}>Top venue by visit net cash: {overview.venues.top.name}. Lowest active venue: {overview.venues.lowest?.name ?? '—'}. No activity: {overview.venues.inactive.join(', ') || 'none'}.</p>}
          <div className={tableWrapClass + ' mb-6'}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Venue</th>
                  <th className={thClass}>Bookings</th>
                  <th className={thClass}>Visit net cash</th>
                  <th className={thClass}>Average value</th>
                  <th className={thClass}>Cancellation</th>
                  <th className={thClass}>Contribution</th>
                </tr>
              </thead>
              <tbody>
                {overview.venues.rows.map((row) => (
                  <tr key={row.venueId} className="cursor-pointer" onClick={() => setRecordDrilldown({ title: row.name, metric: 'venueBookings', scopeVenueId: row.venueId, valueKind: 'money' })}>
                    <td className={tdClass}>{row.name}</td>
                    <td className={tdClass}>{row.bookings}</td>
                    <td className={tdClass}>{money(row.netCents, report.currency)}</td>
                    <td className={tdClass}>{money(row.averageValueCents, report.currency)}</td>
                    <td className={tdClass}>{percent(row.cancellationRate)}</td>
                    <td className={tdClass}>{percent(row.contribution)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className={noteClass}>Package revenue uses the price frozen on each booking. The name shown is the current catalog name.</p>
          {overview.packages.mostPopular && <p className={noteClass}>Most popular: {overview.packages.mostPopular.currentName} ({overview.packages.mostPopular.packageCode}). Least popular: {overview.packages.leastPopular?.currentName ?? '—'}.</p>}
          <div className={tableWrapClass + ' mb-6'}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className={thClass}>Package</th>
                  <th className={thClass}>Current name</th>
                  <th className={thClass}>Bookings</th>
                  <th className={thClass}>Package revenue</th>
                  <th className={thClass}>Average guests</th>
                  <th className={thClass}>Average value</th>
                </tr>
              </thead>
              <tbody>
                {overview.packages.rows.map((row) => (
                  <tr key={`${row.venueId}-${row.packageCode}`} className="cursor-pointer" onClick={() => setRecordDrilldown({ title: `${row.packageCode} ${row.currentName}`, metric: 'package', packageCode: row.packageCode, scopeVenueId: row.venueId, valueKind: 'money' })}>
                    <td className={tdClass}>{row.packageCode}</td>
                    <td className={tdClass}>{row.currentName}</td>
                    <td className={tdClass}>{row.bookings}</td>
                    <td className={tdClass}>{money(row.packageCents, report.currency)}</td>
                    <td className={tdClass}>{row.averageGuests}</td>
                    <td className={tdClass}>{money(row.averageValueCents, report.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <h2 className="mb-3 mt-8 text-lg">Machine utilization</h2>
          {!overview.utilization.available && <p className={noteClass}>{overview.utilization.reason}</p>}
          {overview.utilization.available && (
            <>
            <div className="my-6 h-72 rounded-lg border border-line p-4">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={overview.utilization.series.map((point) => ({ bucket: point.bucket, utilization: point.percent == null ? 0 : point.percent * 100 }))}>
                  <CartesianGrid stroke="#2a2d45" />
                  <XAxis dataKey="bucket" stroke="#9aa0b5" />
                  <YAxis stroke="#9aa0b5" />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="utilization" name="Utilization %" stroke="#55f8d2" dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className={tableWrapClass + ' mb-6'}>
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th className={thClass}>Machine</th>
                    <th className={thClass}>Bookings</th>
                    <th className={thClass}>Booked minutes</th>
                    <th className={thClass}>Available minutes</th>
                    <th className={thClass}>Utilization</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.utilization.machines.map((row) => (
                    <tr key={row.machineId}>
                      <td className={tdClass}>{row.name}</td>
                      <td className={tdClass}>{row.bookings}</td>
                      <td className={tdClass}>{row.bookedMinutes}</td>
                      <td className={tdClass}>{Math.round(row.availableMinutes)}</td>
                      <td className={tdClass}>{row.percent == null ? '—' : percent(row.percent)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
          </>
          )}

          {tab === 'demand' && (
          <>
          <h2 className="mb-3 text-lg">Peak booking hours</h2>
          <p className={noteClass}>Hours use each venue’s local timezone. Party starts currently fall on the stored slot times, including 11:00, 15:00, and 19:00.</p>
          <div className="mb-4 grid gap-3.5 md:grid-cols-3">
            <Stat label="Peak hour" value={overview.demand.peakHour == null ? '—' : `${String(overview.demand.peakHour).padStart(2, '0')}:00`} onClick={() => setRecordDrilldown({ title: 'Peak hour bookings', metric: 'peak', hour: overview.demand.peakHour ?? undefined, valueKind: 'count' })} />
            <Stat label="Weekday visits" value={String(overview.demand.weekday)} onClick={() => setRecordDrilldown({ title: 'Weekday visits', metric: 'weekdayVisits', valueKind: 'count' })} />
            <Stat label="Weekend visits" value={String(overview.demand.weekend)} onClick={() => setRecordDrilldown({ title: 'Weekend visits', metric: 'weekendVisits', valueKind: 'count' })} />
          </div>
          <Heatmap cells={overview.demand.heatmap} onOpen={(weekday, hour) => setRecordDrilldown({ title: `${weekdays[weekday]} ${String(hour).padStart(2, '0')}:00`, metric: 'peak', weekday, hour, valueKind: 'count' })} />
          </>
          )}
        </>
      )}
      {report && (
        <TransactionModal
          key={drilldown ? `${drilldown.metric}:${drilldown.title}` : 'closed'}
          drilldown={drilldown}
          currency={report.currency}
          preset={preset}
          grain={grain}
          from={from}
          to={to}
          venueId={venueId}
          kind={kind}
          bookingStatus={bookingStatus}
          paymentStatus={paymentStatus}
          onClose={() => setDrilldown(null)}
        />
      )}
      {report && (
        <RecordModal
          key={recordDrilldown ? `${recordDrilldown.metric}:${recordDrilldown.title}` : 'records-closed'}
          drilldown={recordDrilldown}
          currency={report.currency}
          preset={preset}
          grain={grain}
          from={from}
          to={to}
          venueId={venueId}
          kind={kind}
          bookingStatus={bookingStatus}
          paymentStatus={paymentStatus}
          onClose={() => setRecordDrilldown(null)}
        />
      )}
    </>
  );
}

function filterParams(input: { preset: Preset; grain: Grain; from: string; to: string; venueId: string; kind: string; bookingStatus: string; paymentStatus: string }) {
  const params = new URLSearchParams({ preset: input.preset, grain: input.grain });
  if (input.venueId) params.set('venueId', input.venueId);
  if (input.kind) params.set('kind', input.kind);
  if (input.bookingStatus) params.set('status', input.bookingStatus);
  if (input.paymentStatus) params.set('paymentStatus', input.paymentStatus);
  if (input.preset === 'custom') {
    if (!input.from || !input.to) return null;
    params.set('from', input.from);
    params.set('to', input.to);
  }
  return params;
}

function TransactionModal({
  drilldown, currency, preset, grain, from, to, venueId, kind, bookingStatus, paymentStatus, onClose,
}: {
  drilldown: Drilldown | null;
  currency: string;
  preset: Preset;
  grain: Grain;
  from: string;
  to: string;
  venueId: string;
  kind: string;
  bookingStatus: string;
  paymentStatus: string;
  onClose: () => void;
}) {
  const [bookingNumber, setBookingNumber] = useState('');
  const [rowKind, setRowKind] = useState('');
  const [rowStatus, setRowStatus] = useState('');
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
    const params = filterParams({ preset, grain, from, to, venueId, kind, bookingStatus, paymentStatus });
    if (!params) return;
    params.set('metric', drilldown.metric);
    params.set('page', String(page));
    params.set('pageSize', String(pageSize));
    if (bookingNumber.trim()) params.set('bookingNumber', bookingNumber.trim());
    if (rowKind) params.set('kind', rowKind);
    if (rowStatus) params.set('status', rowStatus);
    if (provider) params.set('provider', provider);
    if (entry) params.set('entry', entry);
    if (drilldown.scopeVenueId) params.set('scopeVenueId', drilldown.scopeVenueId);
    if (drilldown.scopeMachines) params.set('scopeMachines', 'true');
    setLoadState('loading');
    void api<{ success: true; data: TransactionPage }>(`/api/analytics/revenue/transactions?${params}`)
      .then((body) => { setData(body.data); setLoadState('ready'); setLoadError(null); })
      .catch((reason: unknown) => { setData(null); setLoadState('failed'); setLoadError(reason instanceof Error ? reason.message : 'Transactions could not be loaded'); });
  }, [drilldown, preset, grain, from, to, venueId, kind, bookingStatus, paymentStatus, bookingNumber, rowKind, rowStatus, provider, entry, page, pageSize]);

  const cellClass = dense ? `${tdClass} py-2` : tdClass;
  return (
    <Modal open={drilldown !== null} wider title={drilldown?.title ?? 'Transactions'} subtitle="Latest transactions first. The total is for every matching row, not only this page." onClose={onClose} footer={<button type="button" className={secondaryButtonClass()} onClick={onClose}>Close</button>}>
      <div className="mb-4 grid gap-3 md:grid-cols-5">
        <label className={fieldClass}>Booking number<input className={inputClass} value={bookingNumber} onChange={(event) => { setBookingNumber(event.target.value); setPage(1); }} /></label>
        <label className={fieldClass}>Party or machine<Select value={rowKind} onChange={(event) => { setRowKind(event.target.value); setPage(1); }}><option value="">All</option><option value="PARTY">Party</option><option value="MACHINE">Machine</option></Select></label>
        <label className={fieldClass}>Status<Select value={rowStatus} onChange={(event) => { setRowStatus(event.target.value); setPage(1); }}><option value="">All</option><option value="CONFIRMED">Confirmed</option><option value="COMPLETED">Completed</option><option value="CANCELLED">Cancelled</option></Select></label>
        <label className={fieldClass}>Provider<input className={inputClass} value={provider} onChange={(event) => { setProvider(event.target.value); setPage(1); }} /></label>
        <label className={fieldClass}>Payment or refund<Select value={entry} onChange={(event) => { setEntry(event.target.value); setPage(1); }}><option value="">All</option><option value="PAYMENT">Payment</option><option value="REFUND">Refund</option></Select></label>
      </div>
      {loadState === 'loading' && <ResourceMessage kind="loading">Loading transactions…</ResourceMessage>}
      {loadState === 'failed' && <ResourceMessage kind="error">{loadError}</ResourceMessage>}
      {loadState === 'ready' && data && data.totalRows === 0 && <ResourceMessage kind="empty">No transactions for this card in the selected period.</ResourceMessage>}
      {loadState === 'ready' && data && data.totalRows > 0 && (
        <div className={tableWrapClass}>
          <table className={tableClass}>
            <thead><tr><th className={thClass}>Date</th><th className={thClass}>Booking</th><th className={thClass}>Kind</th><th className={thClass}>Status</th><th className={thClass}>Entry</th><th className={thClass}>Provider</th><th className={thClass}>{drilldown?.amountLabel ?? 'Amount'}</th></tr></thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={`${row.entry}-${row.id}`}>
                  <td className={cellClass}>{new Date(row.at).toLocaleString()}</td>
                  <td className={cellClass}>{row.bookingNumber}</td>
                  <td className={cellClass}>{row.kind === 'PARTY' ? 'Party' : 'Machine'}</td>
                  <td className={cellClass}>{row.status.replaceAll('_', ' ')}</td>
                  <td className={cellClass}>{row.entry === 'REFUND' ? 'Refund' : row.entry === 'BOOKING' ? 'Booking' : 'Payment'}</td>
                  <td className={cellClass}>{row.provider || '—'}</td>
                  <td className={cellClass}>{drilldown?.countOnly ? '1' : money(row.amountCents, currency)}</td>
                </tr>
              ))}
              <tr><td className={cellClass} colSpan={6}><strong>Total</strong></td><td className={cellClass}><strong>{drilldown?.countOnly ? String(data.totalCents) : money(data.totalCents, currency)}</strong></td></tr>
            </tbody>
          </table>
          <TableFooter dense={dense} onDenseChange={setDense} pageSize={pageSize} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} totalRecords={data.totalRows} currentPage={data.page} totalPages={data.totalPages} onPageChange={setPage} />
        </div>
      )}
    </Modal>
  );
}

function RecordModal({
  drilldown, currency, preset, grain, from, to, venueId, kind, bookingStatus, paymentStatus, onClose,
}: {
  drilldown: RecordDrilldown | null;
  currency: string;
  preset: Preset;
  grain: Grain;
  from: string;
  to: string;
  venueId: string;
  kind: string;
  bookingStatus: string;
  paymentStatus: string;
  onClose: () => void;
}) {
  const [bookingNumber, setBookingNumber] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [dense, setDense] = useState(false);
  const [data, setData] = useState<RecordPage | null>(null);
  const [loadState, setLoadState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!drilldown) return;
    const params = filterParams({ preset, grain, from, to, venueId, kind, bookingStatus, paymentStatus });
    if (!params) return;
    params.set('metric', drilldown.metric);
    params.set('page', String(page));
    params.set('pageSize', String(pageSize));
    if (bookingNumber.trim()) params.set('bookingNumber', bookingNumber.trim());
    if (drilldown.packageCode) params.set('packageCode', drilldown.packageCode);
    if (drilldown.scopeVenueId) params.set('scopeVenueId', drilldown.scopeVenueId);
    if (drilldown.hour != null) params.set('hour', String(drilldown.hour));
    if (drilldown.weekday != null) params.set('weekday', String(drilldown.weekday));
    if (drilldown.bucket) params.set('bucket', drilldown.bucket);
    setLoadState('loading');
    void api<{ success: true; data: RecordPage }>(`/api/analytics/bookings/records?${params}`)
      .then((body) => { setData(body.data); setLoadState('ready'); setLoadError(null); })
      .catch((reason: unknown) => { setData(null); setLoadState('failed'); setLoadError(reason instanceof Error ? reason.message : 'Bookings could not be loaded'); });
  }, [drilldown, preset, grain, from, to, venueId, kind, bookingStatus, paymentStatus, bookingNumber, page, pageSize]);

  const cellClass = dense ? `${tdClass} py-2` : tdClass;
  const totalLabel = !data || !drilldown ? ''
    : drilldown.valueKind === 'money' && (drilldown.metric === 'abv' || drilldown.metric === 'partyAbv' || drilldown.metric === 'machineAbv')
      ? money(data.totalCents, currency)
      : drilldown.valueKind === 'rate'
        ? `${(data.totalCents / 10).toFixed(1)}%`
        : drilldown.valueKind === 'minutes'
          ? `${data.totalCents} min`
          : drilldown.metric === 'package' || drilldown.metric === 'venueBookings'
            ? money(data.totalCents, currency)
            : String(data.totalCents);

  return (
    <Modal open={drilldown !== null} wider title={drilldown?.title ?? 'Bookings'} subtitle="Latest visits first. The total is for every matching booking, not only this page." onClose={onClose} footer={<button type="button" className={secondaryButtonClass()} onClick={onClose}>Close</button>}>
      <label className={`${fieldClass} mb-4`}>
        Booking number
        <input className={inputClass} value={bookingNumber} onChange={(event) => { setBookingNumber(event.target.value); setPage(1); }} />
      </label>
      {loadState === 'loading' && <ResourceMessage kind="loading">Loading bookings…</ResourceMessage>}
      {loadState === 'failed' && <ResourceMessage kind="error">{loadError}</ResourceMessage>}
      {loadState === 'ready' && data && data.totalRows === 0 && <ResourceMessage kind="empty">No bookings for this card in the selected period.</ResourceMessage>}
      {loadState === 'ready' && data && data.totalRows > 0 && (
        <div className={tableWrapClass}>
          <table className={tableClass}>
            <thead><tr><th className={thClass}>Visit</th><th className={thClass}>Booking</th><th className={thClass}>Kind</th><th className={thClass}>Status</th><th className={thClass}>Payment</th><th className={thClass}>Amount</th></tr></thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.id}>
                  <td className={cellClass}>{new Date(row.startAt).toLocaleString()}</td>
                  <td className={cellClass}>{row.bookingNumber}</td>
                  <td className={cellClass}>{row.kind === 'PARTY' ? 'Party' : 'Machine'}</td>
                  <td className={cellClass}>{row.status.replaceAll('_', ' ')}</td>
                  <td className={cellClass}>{row.paymentStatus}</td>
                  <td className={cellClass}>{drilldown?.valueKind === 'minutes' ? `${row.amountCents} min` : drilldown?.valueKind === 'count' || drilldown?.valueKind === 'rate' ? '1' : money(row.amountCents, currency)}</td>
                </tr>
              ))}
              <tr><td className={cellClass} colSpan={5}><strong>Total</strong></td><td className={cellClass}><strong>{totalLabel}</strong></td></tr>
            </tbody>
          </table>
          <TableFooter dense={dense} onDenseChange={setDense} pageSize={pageSize} onPageSizeChange={(size) => { setPageSize(size); setPage(1); }} totalRecords={data.totalRows} currentPage={data.page} totalPages={data.totalPages} onPageChange={setPage} />
        </div>
      )}
    </Modal>
  );
}

function Heatmap({ cells, onOpen }: { cells: Array<{ weekday: number; hour: number; count: number }>; onOpen: (weekday: number, hour: number) => void }) {
  const hours = [...new Set([11, 15, 19, ...cells.map((cell) => cell.hour)])].sort((left, right) => left - right);
  const shown = hours;
  const max = Math.max(1, ...cells.map((cell) => cell.count));
  const lookup = new Map(cells.map((cell) => [`${cell.weekday}-${cell.hour}`, cell.count]));
  return (
    <div className={tableWrapClass + ' mb-6'}>
      <table className={tableClass}>
        <thead>
          <tr>
            <th className={thClass}>Day</th>
            {shown.map((hour) => <th key={hour} className={thClass}>{String(hour).padStart(2, '0')}:00</th>)}
          </tr>
        </thead>
        <tbody>
          {weekdays.map((label, weekday) => (
            <tr key={label}>
              <td className={tdClass}>{label}</td>
              {shown.map((hour) => {
                const count = lookup.get(`${weekday}-${hour}`) ?? 0;
                return (
                  <td key={hour} className={tdClass}>
                    <button type="button" className="w-full rounded px-2 py-1 text-left" style={{ background: count ? `rgba(85,248,210,${0.15 + (count / max) * 0.55})` : 'transparent' }} onClick={() => onOpen(weekday, hour)}>
                      {count}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
          <thead><tr><th className={thClass}>Name</th><th className={thClass}>Net cash</th><th className={thClass}>Net GST</th><th className={thClass}>Taxable revenue</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td className={tdClass} colSpan={4}>No rows in this period.</td></tr>}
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

function Stat({ label, value, detail, title, accent = false, onClick }: { label: string; value: string; detail?: string; title?: string; accent?: boolean; onClick: () => void }) {
  return (
    <button type="button" title={title} onClick={onClick} className={`flex min-h-28 flex-col justify-between rounded-lg border p-5 text-left ${accent ? 'border-mint/47' : 'border-line'}`}>
      <span className="text-xs uppercase text-muted">{label}</span>
      <strong className="text-[26px]">{value}</strong>
      {detail ? <span className="text-xs text-muted">{detail}</span> : null}
    </button>
  );
}

function money(cents: number, currency: string) {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(cents / 100); }
  catch { return `${currency} ${(cents / 100).toFixed(2)}`; }
}
function percent(value: number) { return `${(value * 100).toFixed(1)}%`; }
function delta(current: number, previous: number) {
  if (previous === 0) return 'Previous period —';
  const change = ((current - previous) / previous) * 100;
  return `${change >= 0 ? '+' : ''}${change.toFixed(1)}% vs previous period`;
}
function countDelta(current: number, previous: number) { return delta(current, previous); }
function percentDelta(current: number, previous: number) {
  const change = (current - previous) * 100;
  return `${change >= 0 ? '+' : ''}${change.toFixed(1)} pts vs previous period`;
}
function statusLabel(status: string) {
  if (status === 'CONFIRMED') return 'Confirmed';
  if (status === 'COMPLETED') return 'Completed';
  return 'Cancelled';
}

async function loadReportBookings(base: URLSearchParams) {
  const metrics: RecordMetric[] = ['totalBookings', 'newBookings', 'unpaidPending', 'unpaidFailed', 'unpaidExpired'];
  const rows: RecordRow[] = [];
  const seen = new Set<string>();
  for (const metric of metrics) {
    let page = 1;
    let totalPages = 1;
    do {
      const params = new URLSearchParams(base);
      params.set('metric', metric);
      params.set('page', String(page));
      params.set('pageSize', '25');
      const body = await api<{ success: true; data: RecordPage }>(`/api/analytics/bookings/records?${params}`);
      for (const row of body.data.rows) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        rows.push(row);
      }
      totalPages = body.data.totalPages;
      page += 1;
    } while (page <= totalPages && page <= 200);
  }
  return rows;
}

function buildAnalyticsSheets(input: {
  tab: AnalyticsTab;
  report: Revenue;
  overview: Overview;
  bookings: RecordRow[];
  filters: { preset: string; grain: string; from: string; to: string; venue: string; kind: string; bookingStatus: string; paymentStatus: string };
}): ExcelSheet[] {
  const { tab, report, overview, bookings, filters } = input;
  const filterSheet: ExcelSheet = {
    name: 'Filters',
    rows: [
      ['Arcade analytics report'],
      ['Scope', tab === 'overview' ? 'Full report' : analyticsTabs.find((item) => item.id === tab)?.label ?? tab],
      ['Period', filters.preset],
      ['Grain', filters.grain],
      ['From', filters.from || report.from],
      ['To', filters.to || report.to],
      ['Venue', filters.venue],
      ['Booking type', filters.kind],
      ['Booking status', filters.bookingStatus],
      ['Payment status', filters.paymentStatus],
      ['Revenue clock', 'Payment capture and refund dates'],
      ['Demand clock', 'Visit start time'],
    ],
  };
  const summary: ExcelSheet = {
    name: 'Summary',
    rows: [
      ['Metric', 'Value'],
      ['Total revenue', moneyNumber(report.netCents)],
      ['Total bookings', overview.bookings.total],
      ['Average booking value', moneyNumber(overview.abv.cents)],
      ['Cancellation rate', percent(overview.cancellations.rate)],
      ['Machine utilization', overview.utilization.percent == null ? '' : percent(overview.utilization.percent)],
    ],
  };
  const revenue: ExcelSheet[] = [
    {
      name: 'Revenue',
      rows: [
        ['Metric', 'Value'],
        ['Gross cash', moneyNumber(report.grossCents)],
        ['Refunds', moneyNumber(report.refundCents)],
        ['Net cash', moneyNumber(report.netCents)],
        ['Net GST', moneyNumber(report.netGstCents)],
        ['Net taxable revenue', moneyNumber(report.netTaxableRevenueCents)],
        ['Taxable amount collected', moneyNumber(report.taxableCollectedCents)],
        ['Net CGST', moneyNumber(report.netCgstCents)],
        ['Net SGST', moneyNumber(report.netSgstCents)],
        ['Net IGST', moneyNumber(report.netIgstCents)],
        ['GST reversed', moneyNumber(report.gstReversedCents)],
        ['Coupon discounts', moneyNumber(report.discounts.couponCents)],
        ['Promotion discounts', moneyNumber(report.discounts.promotionCents)],
        ['Loyalty discounts', moneyNumber(report.discounts.loyaltyCents)],
        ['List value', moneyNumber(report.discounts.listValueCents)],
      ],
    },
    {
      name: 'Revenue series',
      rows: [
        ['Bucket', 'Net cash', 'Net taxable revenue'],
        ...report.series.map((row) => [row.bucket, moneyNumber(row.netCents), moneyNumber(row.netTaxableRevenueCents)]),
      ],
    },
    {
      name: 'Revenue by venue',
      rows: [
        ['Venue', 'Net cash', 'Net GST', 'Taxable revenue'],
        ...report.byVenue.map((row) => [row.name, moneyNumber(row.netCents), moneyNumber(row.netGstCents), moneyNumber(row.netTaxableRevenueCents)]),
      ],
    },
    {
      name: 'Revenue by provider',
      rows: [
        ['Provider', 'Net cash', 'Net GST', 'Taxable revenue'],
        ...report.byProvider.map((row) => [row.provider, moneyNumber(row.netCents), moneyNumber(row.netGstCents), moneyNumber(row.netTaxableRevenueCents)]),
      ],
    },
  ];
  const bookingSheets: ExcelSheet[] = [
    {
      name: 'Bookings',
      rows: [
        ['Metric', 'Value'],
        ['Party bookings', overview.bookings.party],
        ['Machine bookings', overview.bookings.machine],
        ['New paid bookings', overview.bookings.created],
        ['Cancelled bookings', overview.bookings.cancelled],
        ['Unpaid pending', overview.bookings.unpaid.pending],
        ['Payment failed', overview.bookings.unpaid.failed],
        ['Expired unpaid', overview.bookings.unpaid.expired],
        ['Party cancellation rate', percent(overview.cancellations.partyRate)],
        ['Machine cancellation rate', percent(overview.cancellations.machineRate)],
        ['Pending cancellation requests', overview.cancellations.pendingRequests],
        ['Refund-related cancellations', overview.cancellations.refundRelated],
        ['Party average value', moneyNumber(overview.abv.partyCents)],
        ['Machine average value', moneyNumber(overview.abv.machineCents)],
      ],
    },
    {
      name: 'Booking series',
      rows: [
        ['Bucket', 'Total', 'Party', 'Machine', 'Cancelled'],
        ...overview.bookings.series.map((row) => [row.bucket, row.total, row.party, row.machine, row.cancelled]),
      ],
    },
    {
      name: 'Booking rows',
      rows: [
        ['Visit', 'Booking', 'Kind', 'Status', 'Payment', 'Package', 'Guests'],
        ...bookings.map((row) => [
          row.startAt,
          row.bookingNumber,
          row.kind,
          row.status,
          row.paymentStatus,
          row.packageCode ?? '',
          row.guestCount ?? '',
        ]),
      ],
    },
  ];
  const performance: ExcelSheet[] = [
    {
      name: 'Venue performance',
      rows: [
        ['Venue', 'Bookings', 'Visit net cash', 'Average value', 'Cancellation', 'Contribution'],
        ...overview.venues.rows.map((row) => [row.name, row.bookings, moneyNumber(row.netCents), moneyNumber(row.averageValueCents), percent(row.cancellationRate), percent(row.contribution)]),
      ],
    },
    {
      name: 'Packages',
      rows: [
        ['Package', 'Current name', 'Bookings', 'Package revenue', 'Average guests', 'Average value'],
        ...overview.packages.rows.map((row) => [row.packageCode, row.currentName, row.bookings, moneyNumber(row.packageCents), row.averageGuests, moneyNumber(row.averageValueCents)]),
      ],
    },
    {
      name: 'Utilization',
      rows: [
        ['Machine', 'Bookings', 'Booked minutes', 'Available minutes', 'Utilization'],
        ...overview.utilization.machines.map((row) => [row.name, row.bookings, row.bookedMinutes, Math.round(row.availableMinutes), row.percent == null ? '' : percent(row.percent)]),
      ],
    },
  ];
  const demand: ExcelSheet[] = [
    {
      name: 'Demand',
      rows: [
        ['Metric', 'Value'],
        ['Peak hour', overview.demand.peakHour == null ? '' : `${String(overview.demand.peakHour).padStart(2, '0')}:00`],
        ['Weekday visits', overview.demand.weekday],
        ['Weekend visits', overview.demand.weekend],
      ],
    },
    {
      name: 'Heatmap',
      rows: [
        ['Day', 'Hour', 'Visits'],
        ...overview.demand.heatmap.map((cell) => [weekdays[cell.weekday] ?? String(cell.weekday), `${String(cell.hour).padStart(2, '0')}:00`, cell.count]),
      ],
    },
  ];
  if (tab === 'revenue') return [...revenue, filterSheet];
  if (tab === 'bookings') return [...bookingSheets, filterSheet];
  if (tab === 'performance') return [...performance, filterSheet];
  if (tab === 'demand') return [...demand, filterSheet];
  return [summary, ...revenue, ...bookingSheets, ...performance, ...demand, filterSheet];
}

function moneyNumber(cents: number) {
  return Number((cents / 100).toFixed(2));
}
