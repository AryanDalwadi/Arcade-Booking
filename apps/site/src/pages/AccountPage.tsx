import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, gateway } from '../api';
import { useAuth } from '../auth';
import { formatMoney } from '../money';
import { ListPager, useListPage } from '../Pager';
import { payForBooking } from '../pay';
import { type BookingBill } from './BookingDetail';
import { readTaxSnapshot } from '../components/TaxBreakdown';
import { RescheduleForm } from './RescheduleForm';

function visitFinished(row: BookingRow) {
  if (!['CONFIRMED', 'COMPLETED'].includes(row.status)) return false;
  const start = Date.parse(row.startAt);
  return Number.isFinite(start) && Date.now() >= start + row.durationMinutes * 60_000;
}

function canReschedule(row: BookingRow, staff: boolean, cutoffHours: number) {
  if (row.status !== 'CONFIRMED' || row.paymentStatus !== 'COMPLETED') return false;
  if (staff) return true;
  const start = Date.parse(row.startAt);
  return Number.isFinite(start) && start - Date.now() >= cutoffHours * 3_600_000;
}

function canCancel(row: BookingRow, staff: boolean, cutoffHours: number) {
  if (row.cancellationStatus === 'REQUESTED' || row.cancellationStatus === 'REJECTED') return false;
  if (!['PENDING_PAYMENT', 'PAYMENT_FAILED', 'CONFIRMED'].includes(row.status)) return false;
  const start = Date.parse(row.startAt);
  if (Number.isFinite(start) && start <= Date.now()) return false;
  if (row.status !== 'CONFIRMED' || staff) return true;
  return start - Date.now() >= cutoffHours * 3_600_000;
}

const cancelReasons = [
  ['CHANGE_OF_PLANS', 'Change of plans'],
  ['BOOKED_BY_MISTAKE', 'Booked by mistake'],
  ['FOUND_ANOTHER_TIME', 'Found another time'],
  ['OTHER', 'Other'],
] as const;

type BookingRow = BookingBill & {
  machineId: string | null;
  venueId: string | null;
  status: string;
  paymentStatus?: string;
  cancellationStatus?: string | null;
  cancellationReason?: string | null;
  bookingNumber?: string | null;
  addons: Array<BookingBill['addons'][number] & { addonId: string; lineKey: string }>;
};

export function AccountPage() {
  const { token, user } = useAuth();
  const [rows, setRows] = useState<BookingRow[] | null>(null);
  const [error, setError] = useState('');
  const [paying, setPaying] = useState('');
  const [moving, setMoving] = useState('');
  const [kind, setKind] = useState<'all' | 'party' | 'machine'>('all');
  const [statusFilter, setStatusFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [cutoffHours, setCutoffHours] = useState(24);
  const [cancelCutoff, setCancelCutoff] = useState(24);
  const [cancelling, setCancelling] = useState('');
  const [reason, setReason] = useState<(typeof cancelReasons)[number][0]>('CHANGE_OF_PLANS');
  const [note, setNote] = useState('');
  const [refundRupees, setRefundRupees] = useState('');
  const [savingCancel, setSavingCancel] = useState(false);
  const [notice, setNotice] = useState('');
  const [reviews, setReviews] = useState<Map<string, number>>(new Map());
  const [downloading, setDownloading] = useState('');
  const staff = Boolean(user?.roles.includes('ADMIN') || user?.roles.includes('STAFF'));

  useEffect(() => {
    api<{ rescheduleCutoffHours?: number; cancellationCutoffHours?: number }>('/api/catalog/booking-rules')
      .then((rules) => {
        if (typeof rules.rescheduleCutoffHours === 'number') setCutoffHours(rules.rescheduleCutoffHours);
        if (typeof rules.cancellationCutoffHours === 'number') setCancelCutoff(rules.cancellationCutoffHours);
      })
      .catch(() => undefined);
  }, []);

  function load() {
    if (!token) return;
    api<Array<Record<string, unknown>>>('/api/booking/bookings', {}, token)
      .then((data) => setRows(data.map(normalize)))
      .catch((reason: Error) => setError(reason.message));
  }

  useEffect(load, [token]);

  useEffect(() => {
    if (!token) return;
    api<Array<{ bookingId: string; rating: number }>>('/api/booking/reviews/mine', {}, token)
      .then((items) => setReviews(new Map(items.map((item) => [item.bookingId, item.rating]))))
      .catch(() => setReviews(new Map()));
  }, [token, rows]);

  async function downloadInvoice(bookingId: string) {
    if (!token) return;
    setDownloading(bookingId);
    setError('');
    try {
      const documents = await api<Array<{ documentNumber: string; kind: string }>>(`/api/booking/bookings/${bookingId}/documents`, {}, token);
      const bill = [...documents].reverse().find((document) => document.kind === 'BILL') ?? documents.at(-1);
      if (!bill) throw new Error('Invoice is not available');
      const response = await fetch(`${gateway}/api/booking/bookings/${bookingId}/documents/${encodeURIComponent(bill.documentNumber)}.pdf`, {
        headers: { authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { message?: string } | null;
        throw new Error(body?.message || 'Invoice is not available');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = url;
      link.download = `${bill.documentNumber.replaceAll('/', '-')}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Invoice is not available');
    } finally {
      setDownloading('');
    }
  }

  async function pay(id: string) {
    if (!token) return;
    setPaying(id);
    setError('');
    try {
      await payForBooking(id, token);
      load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Payment failed');
    } finally {
      setPaying('');
    }
  }

  async function startCancel(id: string) {
    if (!token) return;
    setError('');
    setNotice('');
    try {
      const history = await api<Array<{ status: string; message?: string }>>(`/api/booking/bookings/${id}/cancellations`, {}, token);
      const current = history.find((row) => row.status === 'REQUESTED' || row.status === 'APPLIED');
      if (current?.message) {
        setNotice(current.message);
        setCancelling('');
        return;
      }
    } catch {
      // The form can still be submitted. The server decides.
    }
    setReason('CHANGE_OF_PLANS');
    setNote('');
    setRefundRupees('');
    setCancelling(id);
  }

  async function submitCancel(id: string) {
    if (!token) return;
    setSavingCancel(true);
    setError('');
    const body: { reasonCode: string; note?: string; refundCents?: number } = { reasonCode: reason };
    if (note.trim()) body.note = note.trim();
    if (staff && refundRupees.trim()) {
      const rupees = Number(refundRupees);
      if (!Number.isFinite(rupees) || rupees < 0) {
        setError('Enter a refund amount in rupees.');
        setSavingCancel(false);
        return;
      }
      body.refundCents = Math.round(rupees * 100);
    }
    try {
      const result = await api<{ message: string }>(`/api/booking/bookings/${id}/cancel`, {
        method: 'POST',
        body: JSON.stringify(body),
      }, token);
      setNotice(result.message);
      setCancelling('');
      load();
    } catch (reasonError) {
      setError(reasonError instanceof Error ? reasonError.message : 'Cancellation failed');
    } finally {
      setSavingCancel(false);
    }
  }

  const list = (rows ?? []).filter((row) => {
    if (kind === 'party' && !row.venueId) return false;
    if (kind === 'machine' && !row.machineId) return false;
    if (statusFilter && row.status !== statusFilter) return false;
    const start = Date.parse(row.startAt);
    if (fromDate && Number.isFinite(start) && start < dayStart(fromDate)) return false;
    if (toDate && Number.isFinite(start) && start > dayEnd(toDate)) return false;
    return true;
  });
  const paging = useListPage(list.length, `${kind}|${statusFilter}|${fromDate}|${toDate}`);
  const visible = list.slice(paging.start, paging.start + paging.pageSize);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-display text-4xl">My bookings</h1>
        <Link to="/account/rewards" className="text-sm text-mint">Rewards</Link>
      </div>
      {error && <p className="mt-4 text-danger">{error}</p>}
      {notice && <p className="mt-4 text-mint">{notice}</p>}
      {rows && rows.length === 0 && <p className="mt-6">No bookings yet. <Link to="/book" className="text-mint">Book a machine or a party</Link>.</p>}
      {rows && rows.length > 0 && (
        <div className="mt-6 flex flex-wrap items-end gap-3">
          <div className="flex gap-2">
            {(['all', 'party', 'machine'] as const).map((value) => (
              <button key={value} type="button" onClick={() => setKind(value)} className={`rounded-full border px-4 py-2 text-sm ${kind === value ? 'border-mint bg-mint text-mint-ink' : 'border-line'}`}>
                {value === 'all' ? 'All' : value === 'party' ? 'Parties' : 'Machines'}
              </button>
            ))}
          </div>
          <label className="text-sm">
            Status
            <select className="ml-2 rounded-2xl border border-line bg-transparent px-3 py-2" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="">All statuses</option>
              {['PENDING_PAYMENT', 'PAYMENT_FAILED', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'COMPLETED'].map((value) => (
                <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            From
            <input className="ml-2 rounded-2xl border border-line bg-transparent px-3 py-2" type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} />
          </label>
          <label className="text-sm">
            To
            <input className="ml-2 rounded-2xl border border-line bg-transparent px-3 py-2" type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} />
          </label>
        </div>
      )}
      {rows && rows.length > 0 && list.length === 0 && <p className="mt-6">No bookings match these filters.</p>}
      <ul className="mt-6 space-y-3">
        {visible.map((row) => (
          <li key={row.id} className="rounded-3xl border border-line bg-panel p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-display text-xl">{row.bookingNumber || (row.packageCode ? `${row.packageCode} party` : 'Machine booking')}</p>
                {row.bookingNumber && <p className="text-sm text-muted">{row.packageCode ? `${row.packageCode} party` : 'Machine booking'}</p>}
              </div>
              <p className="rounded-full border border-line px-3 py-1 text-xs uppercase tracking-wide">{row.status.replaceAll('_', ' ')}</p>
            </div>
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-xs uppercase tracking-wide text-muted">Visit</dt>
                <dd className="mt-1">
                  {new Date(row.startAt).toLocaleString()} · {row.durationMinutes} min
                  {row.guestCount ? ` · ${row.guestCount} guests` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-muted">Amount</dt>
                <dd className="mt-1">{formatMoney(row.amountCents, row.currency)}</dd>
              </div>
              <div>
                <dt className="text-xs uppercase tracking-wide text-muted">Payment</dt>
                <dd className="mt-1">{row.paymentStatus ? row.paymentStatus.replaceAll('_', ' ') : 'Not recorded'}</dd>
              </div>
            </dl>
            {row.addons.length > 0 && (
              <div className="mt-4">
                <p className="text-xs uppercase tracking-wide text-muted">Add-ons</p>
                <ul className="mt-2 divide-y divide-line rounded-2xl border border-line">
                  {row.addons.map((line, index) => (
                    <li key={`${line.name}-${line.quantity}-${index}`} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                      <span>{line.name}</span>
                      <span className="text-muted">× {line.quantity}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {row.cancellationStatus === 'REQUESTED' && (
              <p className="mt-3 text-sm text-mint">Cancellation requested{row.cancellationReason ? ` · ${row.cancellationReason}` : ''}</p>
            )}
            {row.cancellationStatus === 'REJECTED' && (
              <p className="mt-3 text-sm">Cancellation rejected. This visit stays booked.</p>
            )}
            {reviews.has(row.id) && (
              <p className="mt-3 text-sm text-mint">
                Review submitted
                <span className="ml-2 tracking-wide text-warn" aria-label={`${reviews.get(row.id)} out of 5`}>
                  {'★'.repeat(reviews.get(row.id) ?? 0)}{'☆'.repeat(5 - (reviews.get(row.id) ?? 0))}
                </span>
              </p>
            )}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
              <div className="flex flex-wrap gap-2">
                {token && (
                  <Link to={`/account/bookings/${row.id}`} className="rounded-full border border-line px-4 py-2 text-sm">Details</Link>
                )}
                {token && row.paymentStatus === 'COMPLETED' && (
                  <button
                    type="button"
                    disabled={downloading === row.id}
                    onClick={() => void downloadInvoice(row.id)}
                    className="rounded-full border border-mint px-4 py-2 text-sm font-semibold text-mint"
                  >
                    {downloading === row.id ? 'Downloading…' : 'Download invoice'}
                  </button>
                )}
                {token && visitFinished(row) && !reviews.has(row.id) && (
                  <Link to={`/account/bookings/${row.id}#review`} className="rounded-full border border-mint px-4 py-2 text-sm font-semibold text-mint">Rate this visit</Link>
                )}
                {token && reviews.has(row.id) && (
                  <Link to={`/account/bookings/${row.id}#review`} className="rounded-full border border-line px-4 py-2 text-sm">Your review</Link>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {(row.status === 'PENDING_PAYMENT' || row.status === 'PAYMENT_FAILED') && (
                  <button type="button" disabled={paying === row.id} onClick={() => pay(row.id)} className="rounded-full bg-mint px-4 py-2 font-semibold text-mint-ink">
                    {paying === row.id ? 'Paying…' : row.status === 'PAYMENT_FAILED' ? 'Retry payment' : 'Pay now'}
                  </button>
                )}
                {canReschedule(row, staff, cutoffHours) && token && (
                  <button type="button" onClick={() => setMoving(moving === row.id ? '' : row.id)} className="rounded-full border border-line px-4 py-2 text-sm">
                    Reschedule
                  </button>
                )}
                {canCancel(row, staff, cancelCutoff) && token && (
                  <button type="button" onClick={() => void startCancel(row.id)} className="rounded-full border border-line px-4 py-2 text-sm">
                    Cancel
                  </button>
                )}
              </div>
            </div>
            {cancelling === row.id && (
              <form className="mt-4 grid gap-2" onSubmit={(event) => { event.preventDefault(); void submitCancel(row.id); }}>
                <select className="rounded-2xl border border-line bg-transparent px-3 py-2 text-sm" value={reason} onChange={(event) => setReason(event.target.value as (typeof cancelReasons)[number][0])}>
                  {cancelReasons.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                </select>
                <textarea className="rounded-2xl border border-line bg-transparent px-3 py-2 text-sm" rows={3} maxLength={500} value={note} placeholder="Note (optional)" onChange={(event) => setNote(event.target.value)} />
                {staff && row.status === 'CONFIRMED' && (
                  <input className="rounded-2xl border border-line bg-transparent px-3 py-2 text-sm" inputMode="decimal" value={refundRupees} placeholder="Refund in rupees (optional)" onChange={(event) => setRefundRupees(event.target.value)} />
                )}
                <div className="flex gap-2">
                  <button type="submit" disabled={savingCancel} className="rounded-full bg-mint px-4 py-2 text-sm font-semibold text-mint-ink">
                    {savingCancel ? 'Cancelling…' : 'Confirm cancel'}
                  </button>
                  <button type="button" onClick={() => setCancelling('')} className="rounded-full border border-line px-4 py-2 text-sm">Close</button>
                </div>
              </form>
            )}
            {moving === row.id && token && (
              <div className="mt-4">
                <RescheduleForm
                  bookingId={row.id}
                  party={Boolean(row.packageCode)}
                  venueId={row.venueId}
                  startAt={row.startAt}
                  packageCode={row.packageCode}
                  guestCount={row.guestCount}
                  bookedAddons={row.addons}
                  token={token}
                  onDone={() => { setMoving(''); load(); }}
                  onClose={() => setMoving('')}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
      <ListPager
        page={paging.page}
        pageSize={paging.pageSize}
        total={list.length}
        onPage={paging.setPage}
        onPageSize={paging.setPageSize}
      />
    </div>
  );
}

function dayStart(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year ?? 0, (month ?? 1) - 1, day ?? 1).getTime();
}

function dayEnd(value: string) {
  return dayStart(value) + 86_400_000 - 1;
}

function normalize(row: Record<string, unknown>): BookingRow {
  const read = (camel: string, snake: string) => row[camel] ?? row[snake];
  return {
    id: String(row.id),
    userId: String(read('userId', 'user_id') ?? ''),
    machineId: read('machineId', 'machine_id') ? String(read('machineId', 'machine_id')) : null,
    venueId: read('venueId', 'venue_id') ? String(read('venueId', 'venue_id')) : null,
    packageCode: read('packageCode', 'package_code') ? String(read('packageCode', 'package_code')) : null,
    guestCount: read('guestCount', 'guest_count') == null ? null : Number(read('guestCount', 'guest_count')),
    startAt: new Date(String(read('startAt', 'start_at'))).toISOString(),
    durationMinutes: Number(read('durationMinutes', 'duration_minutes')),
    amountCents: Number(read('amountCents', 'amount_cents')),
    packageCents: Number(read('packageCents', 'package_cents') ?? 0),
    couponCode: read('couponCode', 'coupon_code') ? String(read('couponCode', 'coupon_code')) : null,
    couponDiscountCents: Number(read('couponDiscountCents', 'coupon_discount_cents') ?? 0),
    promotionDiscountCents: Number(read('promotionDiscountCents', 'promotion_discount_cents') ?? 0),
    loyaltyPoints: Number(read('loyaltyPoints', 'loyalty_points') ?? 0),
    loyaltyDiscountCents: Number(read('loyaltyDiscountCents', 'loyalty_discount_cents') ?? 0),
    taxSnapshot: readTaxSnapshot(read('taxSnapshot', 'tax_snapshot')),
    currency: String(row.currency),
    status: String(row.status),
    paymentStatus: read('paymentStatus', 'payment_status') ? String(read('paymentStatus', 'payment_status')) : undefined,
    cancellationStatus: read('cancellationStatus', 'cancellation_status') ? String(read('cancellationStatus', 'cancellation_status')) : null,
    cancellationReason: read('cancellationReason', 'cancellation_reason') ? String(read('cancellationReason', 'cancellation_reason')) : null,
    bookingNumber: read('bookingNumber', 'booking_number') ? String(read('bookingNumber', 'booking_number')) : null,
    addons: Array.isArray(row.addons)
      ? row.addons.flatMap((line) => {
        if (!line || typeof line !== 'object') return [];
        const item = line as { addonId?: unknown; name?: unknown; quantity?: unknown; lineKey?: unknown; lineTotalCents?: unknown; toppings?: unknown };
        const toppings = Array.isArray(item.toppings)
          ? item.toppings.flatMap((topping) => {
            if (!topping || typeof topping !== 'object') return [];
            const choice = topping as { key?: unknown; quantity?: unknown };
            return [{ key: String(choice.key ?? ''), quantity: Number(choice.quantity ?? 1) }];
          })
          : [];
        return [{
          addonId: String(item.addonId ?? ''),
          name: String(item.name ?? ''),
          quantity: Number(item.quantity ?? 1),
          lineKey: String(item.lineKey ?? item.addonId ?? ''),
          lineTotalCents: Number(item.lineTotalCents ?? 0),
          toppings,
        }];
      })
      : [],
  };
}
