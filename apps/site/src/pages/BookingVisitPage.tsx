import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, gateway } from '../api';
import { useAuth } from '../auth';
import { formatMoney } from '../money';
import { payForBooking } from '../pay';
import { BookingDetail, type BookingBill } from './BookingDetail';
import { readTaxSnapshot } from '../components/TaxBreakdown';
import { RescheduleForm } from './RescheduleForm';
import { ReviewForm, type VisitReview } from './ReviewForm';

type Visit = BookingBill & {
  machineId: string | null;
  venueId: string | null;
  status: string;
  paymentStatus?: string;
  bookingNumber?: string | null;
  addons: Array<BookingBill['addons'][number] & { addonId: string; lineKey: string }>;
};

type PaymentRow = { id: string; purpose?: string; provider?: string; amountCents: number; currency: string; status: string; createdAt?: string };
type DocumentRow = { documentNumber: string; kind: string; amountCents: number; currency: string; issuedAt: string; paymentId: string | null };
type CancellationRow = { id: string; status: string; reason: string; note: string | null; refundCents: number; currency: string; decisionNote: string | null; createdAt: string; message: string };

const cancelReasons = [
  ['CHANGE_OF_PLANS', 'Change of plans'],
  ['BOOKED_BY_MISTAKE', 'Booked by mistake'],
  ['FOUND_ANOTHER_TIME', 'Found another time'],
  ['OTHER', 'Other'],
] as const;

export function BookingVisitPage() {
  const { id = '' } = useParams();
  const { token, user } = useAuth();
  const [booking, setBooking] = useState<Visit | null>(null);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [review, setReview] = useState<VisitReview | null>(null);
  const [cancellations, setCancellations] = useState<CancellationRow[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [paying, setPaying] = useState(false);
  const [downloading, setDownloading] = useState('');
  const [moving, setMoving] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState<(typeof cancelReasons)[number][0]>('CHANGE_OF_PLANS');
  const [note, setNote] = useState('');
  const [cutoffHours, setCutoffHours] = useState(24);
  const [cancelCutoff, setCancelCutoff] = useState(24);
  const staff = Boolean(user?.roles.includes('ADMIN') || user?.roles.includes('STAFF'));

  async function downloadReceipt(documentNumber: string) {
    if (!token) return;
    setDownloading(documentNumber);
    setError('');
    try {
      const response = await fetch(`${gateway}/api/booking/bookings/${id}/documents/${encodeURIComponent(documentNumber)}.pdf`, {
        headers: { authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { message?: string } | null;
        throw new Error(body?.message || 'Receipt is not available');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = url;
      link.download = `${documentNumber.replaceAll('/', '-')}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Receipt is not available');
    } finally {
      setDownloading('');
    }
  }

  function load() {
    if (!token || !id) return;
    api<Record<string, unknown>>(`/api/booking/bookings/${id}`, {}, token)
      .then((row) => setBooking(readVisit(row)))
      .catch((reasonError: Error) => setError(reasonError.message));
    api<PaymentRow[]>(`/api/payment/payments/by-booking/${id}/list`, {}, token).then(setPayments).catch(() => setPayments([]));
    api<DocumentRow[]>(`/api/booking/bookings/${id}/documents`, {}, token).then(setDocuments).catch(() => setDocuments([]));
    api<CancellationRow[]>(`/api/booking/bookings/${id}/cancellations`, {}, token).then(setCancellations).catch(() => setCancellations([]));
    api<VisitReview>(`/api/booking/bookings/${id}/review`, {}, token).then(setReview).catch(() => setReview(null));
  }

  useEffect(load, [token, id]);
  useEffect(() => {
    api<{ rescheduleCutoffHours?: number; cancellationCutoffHours?: number }>('/api/catalog/booking-rules')
      .then((rules) => {
        if (typeof rules.rescheduleCutoffHours === 'number') setCutoffHours(rules.rescheduleCutoffHours);
        if (typeof rules.cancellationCutoffHours === 'number') setCancelCutoff(rules.cancellationCutoffHours);
      })
      .catch(() => undefined);
  }, []);

  async function pay() {
    if (!token || !booking) return;
    setPaying(true);
    setError('');
    try {
      await payForBooking(booking.id, token);
      load();
    } catch (reasonError) {
      setError(reasonError instanceof Error ? reasonError.message : 'Payment failed');
    } finally {
      setPaying(false);
    }
  }

  async function submitCancel() {
    if (!token || !booking) return;
    setError('');
    const body: { reasonCode: string; note?: string } = { reasonCode: reason };
    if (note.trim()) body.note = note.trim();
    try {
      const result = await api<{ message: string }>(`/api/booking/bookings/${booking.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify(body),
      }, token);
      setNotice(result.message);
      setCancelling(false);
      load();
    } catch (reasonError) {
      setError(reasonError instanceof Error ? reasonError.message : 'Cancellation failed');
    }
  }

  if (!booking || !token || !user) {
    return (
      <div>
        <Link to="/account/bookings" className="rounded-full border border-line px-4 py-2 text-sm font-semibold text-mint">Back</Link>
        {error && <p className="mt-4 text-danger">{error}</p>}
      </div>
    );
  }

  const payable = booking.status === 'PENDING_PAYMENT' || booking.status === 'PAYMENT_FAILED';
  const start = Date.parse(booking.startAt);
  const future = Number.isFinite(start) && start > Date.now();
  const canCancel = future
    && ['PENDING_PAYMENT', 'PAYMENT_FAILED', 'CONFIRMED'].includes(booking.status)
    && !cancellations.some((row) => row.status === 'REQUESTED' || row.status === 'REJECTED')
    && (booking.status !== 'CONFIRMED' || staff || start - Date.now() >= cancelCutoff * 3_600_000);
  const canMove = booking.status === 'CONFIRMED'
    && booking.paymentStatus === 'COMPLETED'
    && (staff || start - Date.now() >= cutoffHours * 3_600_000);
  const canRate = user.id === booking.userId
    && ['CONFIRMED', 'COMPLETED'].includes(booking.status)
    && Number.isFinite(start)
    && Date.now() >= start + booking.durationMinutes * 60_000;

  return (
    <div>
      <Link to="/account/bookings" className="rounded-full border border-line px-4 py-2 text-sm font-semibold text-mint">Back</Link>
      <h1 className="mt-3 font-display text-4xl">{booking.bookingNumber || 'Booking'}</h1>
      <p className="mt-2 text-sm text-muted">
        {booking.packageCode ? `${booking.packageCode} party` : 'Machine booking'}
        {' · '}{booking.status.replaceAll('_', ' ')}
        {booking.paymentStatus ? ` · Payment ${booking.paymentStatus.replaceAll('_', ' ')}` : ''}
      </p>
      {error && <p className="mt-4 text-danger">{error}</p>}
      {notice && <p className="mt-4 text-mint">{notice}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        {payable && (
          <button type="button" disabled={paying} onClick={() => void pay()} className="rounded-full bg-mint px-4 py-2 font-semibold text-mint-ink">
            {paying ? 'Paying…' : booking.status === 'PAYMENT_FAILED' ? 'Retry payment' : 'Pay now'}
          </button>
        )}
        {canCancel && (
          <button type="button" onClick={() => setCancelling((value) => !value)} className="rounded-full border border-line px-4 py-2 text-sm">Cancel</button>
        )}
        {canMove && (
          <button type="button" onClick={() => setMoving((value) => !value)} className="rounded-full border border-line px-4 py-2 text-sm">Reschedule</button>
        )}
      </div>
      {cancelling && (
        <form className="mt-4 grid max-w-lg gap-2" onSubmit={(event) => { event.preventDefault(); void submitCancel(); }}>
          <select className="rounded-2xl border border-line bg-transparent px-3 py-2 text-sm" value={reason} onChange={(event) => setReason(event.target.value as (typeof cancelReasons)[number][0])}>
            {cancelReasons.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
          </select>
          <textarea className="rounded-2xl border border-line bg-transparent px-3 py-2 text-sm" rows={3} maxLength={500} value={note} placeholder="Note (optional)" onChange={(event) => setNote(event.target.value)} />
          <button type="submit" className="w-fit rounded-full bg-mint px-4 py-2 text-sm font-semibold text-mint-ink">Confirm cancel</button>
        </form>
      )}
      {moving && (
        <RescheduleForm
          bookingId={booking.id}
          party={Boolean(booking.packageCode)}
          venueId={booking.venueId}
          startAt={booking.startAt}
          packageCode={booking.packageCode}
          guestCount={booking.guestCount}
          bookedAddons={booking.addons}
          token={token}
          onDone={() => { setMoving(false); load(); }}
          onClose={() => setMoving(false)}
        />
      )}
      <BookingDetail booking={booking} token={token} viewerId={user.id} />
      <section className="mt-6 text-sm">
        <p className="font-semibold">Payments</p>
        {payments.length === 0 && <p className="mt-2 text-muted">No payment recorded.</p>}
        {payments.map((payment) => (
          <p key={payment.id} className="mt-2">
            {payment.purpose === 'RESCHEDULE' ? 'Reschedule difference' : 'Booking payment'}
            {' · '}{payment.provider === 'RAZORPAY' ? 'Razorpay' : 'Simulated checkout'}
            {' · '}{formatMoney(payment.amountCents, payment.currency)}
            {' · '}{payment.status.replaceAll('_', ' ')}
          </p>
        ))}
      </section>
      <section id="receipts" className="mt-6 text-sm">
        <p className="font-semibold">Receipts</p>
        {documents.length === 0 && <p className="mt-2 text-muted">A receipt is issued when a payment is captured.</p>}
        {documents.length > 0 && (
          <div className="mt-2 overflow-hidden rounded-2xl border border-line">
            <table className="w-full text-left">
              <thead className="bg-panel text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">Bill</th>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 text-right font-medium">Amount</th>
                  <th className="px-3 py-2 text-right font-medium"> </th>
                </tr>
              </thead>
              <tbody>
                {documents.map((document) => (
                  <tr key={document.documentNumber} className="border-t border-line">
                    <td className="px-3 py-3">
                      <Link className="text-mint" to={`/account/bookings/${booking.id}/receipts/${encodeURIComponent(document.documentNumber)}`}>
                        {document.documentNumber}
                      </Link>
                    </td>
                    <td className="px-3 py-3">{document.kind === 'CREDIT_NOTE' ? 'Credit note' : 'Bill'}</td>
                    <td className="px-3 py-3 text-right">{formatMoney(document.amountCents, document.currency)}</td>
                    <td className="px-3 py-3 text-right">
                      <button
                        type="button"
                        className="rounded-full border border-mint px-3 py-1 text-xs font-semibold text-mint"
                        disabled={downloading === document.documentNumber}
                        onClick={() => void downloadReceipt(document.documentNumber)}
                      >
                        Download PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {canRate && (
        <ReviewForm bookingId={booking.id} token={token} review={review} onSaved={load} />
      )}
      <section className="mt-6 text-sm">
        <p className="font-semibold">Cancellation history</p>
        {cancellations.length === 0 && <p className="mt-2 text-muted">This visit has no cancellation request.</p>}
        {cancellations.map((row) => (
          <div key={row.id} className="mt-3">
            <p>{row.status.replaceAll('_', ' ')} · {row.reason}</p>
            {row.note && <p className="text-muted">Note: {row.note}</p>}
            {row.decisionNote && <p className="text-muted">Decision: {row.decisionNote}</p>}
            <p className="text-muted">{row.message}{row.refundCents > 0 ? ` · ${formatMoney(row.refundCents, row.currency)}` : ''}</p>
          </div>
        ))}
      </section>
    </div>
  );
}

function readVisit(row: Record<string, unknown>): Visit {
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
    currency: String(row.currency ?? 'INR'),
    status: String(row.status),
    paymentStatus: read('paymentStatus', 'payment_status') ? String(read('paymentStatus', 'payment_status')) : undefined,
    bookingNumber: read('bookingNumber', 'booking_number') ? String(read('bookingNumber', 'booking_number')) : null,
    addons: Array.isArray(row.addons) ? row.addons as Visit['addons'] : [],
  };
}
