import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ApiSuccess } from '@arcade/contracts';
import { api, gatewayUrl } from '../api';
import { fieldClass, inputClass, secondaryButtonClass, textButtonClass, toolbarPrimaryButtonClass } from '../components/ui';
import type { BookingListItem } from '../features/bookingsSlice';
import { TaxBreakdown, taxPercent } from '../components/TaxBreakdown';

type Change = {
  id: string;
  createdAt: string;
  fromStartAt: string;
  toStartAt: string;
  fromAmountCents: number;
  toAmountCents: number;
  fromCouponCode: string | null;
  toCouponCode: string | null;
  fromLoyaltyDiscountCents: number;
  toLoyaltyDiscountCents: number;
  fromPackageCode: string | null;
  toPackageCode: string | null;
  fromGuestCount: number | null;
  toGuestCount: number | null;
  fromAddons: Array<{ name: string; quantity: number }> | null;
  toAddons: Array<{ name: string; quantity: number }> | null;
  fromPromotionName: string | null;
  toPromotionName: string | null;
  pointsDelta: number | null;
};

type PaymentRow = {
  id: string;
  amountCents: number;
  currency: string;
  status: string;
  provider: string;
  purpose?: string;
  createdAt?: string | null;
  gatewayFeeCents?: number | null;
  gatewayTaxCents?: number | null;
  gatewayFeeSource?: string | null;
};

type RefundRow = {
  id: string;
  amountCents: number;
  currency: string;
  status: string;
  reason: string | null;
  createdAt: string;
};

type PointEntry = { bookingId?: string | null; type: string; points: number };

export function AdminBookingDetail(props: { booking: BookingListItem; canDecide?: boolean; canComplete?: boolean; onChanged?: () => void; onCompleted?: () => void }) {
  const booking = props.booking;
  const [promotionName, setPromotionName] = useState<string | null>(null);
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [payments, setPayments] = useState<PaymentRow[] | null>(null);
  const [refunds, setRefunds] = useState<RefundRow[] | null>(null);
  const [documents, setDocuments] = useState<Array<{ documentNumber: string; kind: string; amountCents: number; currency: string }>>([]);
  const [earned, setEarned] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState('');
  const [completing, setCompleting] = useState(false);
  const [visitStatus, setVisitStatus] = useState(booking.status);

  useEffect(() => {
    setVisitStatus(booking.status);
  }, [booking.id, booking.status]);
  const money = (cents: number) => formatMoney(cents, booking.currency);

  useEffect(() => {
    let live = true;
    setError('');
    Promise.all([
      api<ApiSuccess<{ promotionName: string | null; changes: Change[] }>>(`/api/booking/bookings/${booking.id}/reschedules`),
      api<ApiSuccess<PaymentRow[]>>(`/api/payment/payments/by-booking/${booking.id}/list`).catch(() => ({ data: [] as PaymentRow[] })),
      api<ApiSuccess<RefundRow[]>>(`/api/payment/refunds/by-booking/${booking.id}`).catch(() => ({ data: [] as RefundRow[] })),
      api<ApiSuccess<Array<{ documentNumber: string; kind: string; amountCents: number; currency: string }>>>(`/api/booking/bookings/${booking.id}/documents`).catch(() => ({ data: [] })),
      api<ApiSuccess<PointEntry[]>>(`/api/loyalty/customers/${booking.userId}/history`).catch(() => ({ data: [] as PointEntry[] })),
    ]).then(([story, paymentRows, refundRows, documentRows, history]) => {
      if (!live) return;
      setPromotionName(story.data.promotionName);
      setChanges(story.data.changes);
      setPayments(paymentRows.data);
      setRefunds(refundRows.data);
      setDocuments(documentRows.data);
      setEarned(history.data
        .filter((entry) => entry.bookingId === booking.id && (entry.type === 'EARN' || entry.type === 'EARN_PENDING' || entry.type === 'REVERSAL'))
        .reduce((sum, entry) => sum + entry.points, 0));
    }).catch((reason: Error) => {
      if (live) setError(reason.message);
    });
    return () => { live = false; };
  }, [booking.id, booking.userId, booking.amountCents, booking.startAt]);

  async function downloadReceipt(documentNumber: string) {
    setDownloading(documentNumber);
    setError('');
    try {
      const token = localStorage.getItem('arcade.auth.token');
      const response = await fetch(`${gatewayUrl}/api/booking/bookings/${booking.id}/documents/${encodeURIComponent(documentNumber)}.pdf`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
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

  async function completeVisit() {
    setCompleting(true);
    setError('');
    try {
      await api(`/api/booking/bookings/${booking.id}/complete`, { method: 'POST' });
      setVisitStatus('COMPLETED');
      props.onCompleted?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The visit could not be completed');
    } finally {
      setCompleting(false);
    }
  }

  return (
    <div className="grid gap-4 py-2 text-sm">
      {error && <p className="text-rose-300">{error}</p>}
      {props.canComplete && visitStatus === 'CONFIRMED' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line px-4 py-3">
          <p>Mark this visit completed when the guests have finished. They can then rate it.</p>
          <button type="button" className={secondaryButtonClass('w-auto')} disabled={completing} onClick={() => void completeVisit()}>
            {completing ? 'Completing…' : 'Complete visit'}
          </button>
        </div>
      )}
      {visitStatus === 'COMPLETED' && props.canComplete && (
        <p className="text-muted">This visit is completed. The customer can rate it from My bookings.</p>
      )}
      <section>
        <p className="font-semibold">This booking</p>
        <dl className="mt-3 grid gap-3 sm:grid-cols-3">
          {booking.bookingNumber && (
            <div>
              <dt className="text-xs uppercase tracking-wide text-muted">Booking number</dt>
              <dd className="mt-1">{booking.bookingNumber}</dd>
            </div>
          )}
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">Booked on</dt>
            <dd className="mt-1">{new Date(booking.createdAt).toLocaleString()}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">Visit</dt>
            <dd className="mt-1">{new Date(booking.startAt).toLocaleString()} · {booking.durationMinutes} min</dd>
          </div>
        </dl>
        <div className="mt-4 overflow-hidden rounded-2xl border border-line">
          <table className="w-full text-left">
            <thead className="text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-3 py-2 font-medium">Description</th>
                <th className="px-3 py-2 text-right font-medium">Qty</th>
                <th className="px-3 py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {booking.packageCode && (
                <tr className="border-t border-line">
                  <td className="px-3 py-2">{booking.packageCode}{booking.guestCount ? ` · ${booking.guestCount} guests` : ''}</td>
                  <td className="px-3 py-2 text-right">1</td>
                  <td className="px-3 py-2 text-right">{booking.packageCents > 0 ? money(booking.packageCents) : ''}</td>
                </tr>
              )}
              {(booking.addons ?? []).map((line) => (
                <tr key={`${line.addonId}-${line.name}-${line.quantity}`} className="border-t border-line">
                  <td className="px-3 py-2">{line.name}</td>
                  <td className="px-3 py-2 text-right">{line.quantity}</td>
                  <td className="px-3 py-2 text-right">{line.lineTotalCents ? money(line.lineTotalCents) : ''}</td>
                </tr>
              ))}
              {booking.promotionDiscountCents > 0 && (
                <tr className="border-t border-line">
                  <td className="px-3 py-2" colSpan={2}>{promotionName ?? 'Promotion'}</td>
                  <td className="px-3 py-2 text-right">{money(-booking.promotionDiscountCents)}</td>
                </tr>
              )}
              {booking.couponCode && (
                <tr className="border-t border-line">
                  <td className="px-3 py-2" colSpan={2}>Coupon {booking.couponCode}</td>
                  <td className="px-3 py-2 text-right">{money(-booking.couponDiscountCents)}</td>
                </tr>
              )}
              {booking.loyaltyPoints > 0 && (
                <tr className="border-t border-line">
                  <td className="px-3 py-2" colSpan={2}>Points used · {booking.loyaltyPoints}</td>
                  <td className="px-3 py-2 text-right">{money(-booking.loyaltyDiscountCents)}</td>
                </tr>
              )}
              <TaxBreakdown snapshot={booking.taxSnapshot} money={money} />
              <tr className="border-t border-line font-semibold">
                <td className="px-3 py-2" colSpan={2}>Total</td>
                <td className="px-3 py-2 text-right">{money(booking.amountCents)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        {earned != null && (
          <p className="mt-2 text-muted">Reward earned · {earned > 0 ? `${earned} points` : 'No points earned on this booking'}</p>
        )}
      </section>
      <section>
        <p className="font-semibold">Receipts</p>
        {documents.length === 0 && <p className="mt-2 text-muted">A receipt is issued when a payment is captured.</p>}
        {documents.length > 0 && (
          <div className="mt-2 overflow-hidden rounded-2xl border border-line">
            <table className="w-full text-left">
              <thead className="text-xs uppercase tracking-wide text-muted">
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
                    <td className="px-3 py-2">
                      <Link className="underline" to={`/admin/bookings/${booking.id}/receipts/${encodeURIComponent(document.documentNumber)}`}>
                        {document.documentNumber}
                      </Link>
                    </td>
                    <td className="px-3 py-2">{document.kind === 'CREDIT_NOTE' ? 'Credit note' : 'Bill'}</td>
                    <td className="px-3 py-2 text-right">{money(document.amountCents)}</td>
                    <td className="px-3 py-2 text-right">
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
      <section>
        <p className="font-semibold">Payment</p>
        {payments && payments.length === 0 && (!refunds || refunds.length === 0) && <p className="mt-2 text-muted">No payment recorded.</p>}
        {((payments && payments.length > 0) || (refunds && refunds.length > 0)) && (
          <div className="mt-2 overflow-hidden rounded-2xl border border-line">
            <table className="w-full text-left">
              <thead className="text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2 font-medium">Type</th>
                  <th className="px-3 py-2 font-medium">Method</th>
                  <th className="px-3 py-2 text-right font-medium">Amount</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">When</th>
                </tr>
              </thead>
              <tbody>
                {payments?.map((payment) => (
                  <tr key={payment.id} className="border-t border-line">
                    <td className="px-3 py-2">{paymentPurpose(payment.purpose)}</td>
                    <td className="px-3 py-2">{paymentMethod(payment.provider)}</td>
                    <td className="px-3 py-2 text-right">{money(payment.amountCents)}</td>
                    <td className="px-3 py-2">{payment.status.replaceAll('_', ' ')}</td>
                    <td className="px-3 py-2">{payment.createdAt ? new Date(payment.createdAt).toLocaleString() : ''}</td>
                  </tr>
                ))}
                {payments?.filter((payment) => payment.gatewayFeeSource === 'ESTIMATE').map((payment) => (
                  <tr key={`${payment.id}-fee`} className="border-t border-line">
                    <td className="px-3 py-2">Gateway fee estimate</td>
                    <td className="px-3 py-2">Not charged to the customer</td>
                    <td className="px-3 py-2 text-right">{money((payment.gatewayFeeCents ?? 0) + (payment.gatewayTaxCents ?? 0))}</td>
                    <td className="px-3 py-2">Estimate</td>
                    <td className="px-3 py-2">
                      Fee {taxPercent(booking.taxSnapshot?.gatewayFeeBps)} {money(payment.gatewayFeeCents ?? 0)}
                      {' · '}
                      GST on fee {taxPercent(booking.taxSnapshot?.gatewayTaxBps)} {money(payment.gatewayTaxCents ?? 0)}
                    </td>
                  </tr>
                ))}
                {refunds?.map((refund) => (
                  <tr key={refund.id} className="border-t border-line">
                    <td className="px-3 py-2">Refund</td>
                    <td className="px-3 py-2">{refundReason(refund.reason)}</td>
                    <td className="px-3 py-2 text-right">{money(refund.amountCents)}</td>
                    <td className="px-3 py-2">{refund.status.replaceAll('_', ' ')}</td>
                    <td className="px-3 py-2">{new Date(refund.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section>
        <p className="font-semibold">Reschedules</p>
        {changes && changes.length === 0 && <p className="mt-2 text-muted">This visit has not been rescheduled.</p>}
        <div className="mt-2 grid gap-2">
          {changes?.map((change) => <ChangeBlock key={change.id} change={change} money={money} />)}
        </div>
      </section>
      <CancellationSection
        bookingId={booking.id}
        ownerId={booking.userId}
        bookingStatus={booking.status}
        canDecide={Boolean(props.canDecide)}
        onChanged={props.onChanged}
      />
    </div>
  );
}

type CancellationRow = {
  id: string;
  status: string;
  reason: string;
  note: string | null;
  requestedBy: string;
  decidedBy: string | null;
  cutoffHours: number;
  mode: string;
  feePercent: number;
  feeCents: number;
  refundCents: number;
  currency: string;
  refundId: string | null;
  decisionNote: string | null;
  createdAt: string;
  decidedAt: string | null;
  message: string;
};

function CancellationSection(props: {
  bookingId: string;
  ownerId: string;
  bookingStatus: string;
  canDecide: boolean;
  onChanged?: () => void;
}) {
  const [rows, setRows] = useState<CancellationRow[] | null>(null);
  const [refunds, setRefunds] = useState<RefundRow[]>([]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [refundRupees, setRefundRupees] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const open = rows?.find((row) => row.status === 'REQUESTED');
  const money = (cents: number, currency: string) => formatMoney(cents, currency);

  useEffect(() => {
    let live = true;
    Promise.all([
      api<ApiSuccess<CancellationRow[]>>(`/api/booking/bookings/${props.bookingId}/cancellations`),
      api<ApiSuccess<RefundRow[]>>(`/api/payment/refunds/by-booking/${props.bookingId}`).catch(() => ({ data: [] as RefundRow[] })),
    ]).then(([history, refundRows]) => {
      if (!live) return;
      setRows(history.data);
      setRefunds(refundRows.data);
    }).catch((reason: Error) => {
      if (live) setError(reason.message);
    });
    return () => { live = false; };
  }, [props.bookingId, reload]);

  async function decide(decision: 'APPROVE' | 'REJECT') {
    if (!open) return;
    const body: { decision: 'APPROVE' | 'REJECT'; note?: string; refundCents?: number } = { decision };
    if (note.trim()) body.note = note.trim();
    if (decision === 'APPROVE' && refundRupees.trim()) {
      const rupees = Number(refundRupees);
      if (!Number.isFinite(rupees) || rupees < 0) {
        setError('Enter a refund amount in rupees.');
        return;
      }
      body.refundCents = Math.round(rupees * 100);
    }
    setBusy(true);
    setError('');
    try {
      await api(`/api/booking/bookings/${props.bookingId}/cancellations/${open.id}/decide`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setNote('');
      setRefundRupees('');
      setReload((value) => value + 1);
      props.onChanged?.();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The cancellation could not be updated');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <p className="font-semibold">Cancellation</p>
      {error && <p className="mt-2 text-rose-300">{error}</p>}
      {rows && rows.length === 0 && <p className="mt-2 text-muted">No cancellation request.</p>}
      <div className="mt-2 grid gap-2">
        {rows?.map((row) => {
          const refund = refunds.find((item) => item.id === row.refundId);
          const who = row.requestedBy === props.ownerId ? 'Customer' : 'Staff';
          return (
            <article key={row.id} className="rounded-2xl border border-line p-3">
              <p>{row.reason} · {row.status.replaceAll('_', ' ')}</p>
              <p className="text-muted">{who} · {new Date(row.createdAt).toLocaleString()}</p>
              {row.note && <p>Note: {row.note}</p>}
              <p>
                Window {row.cutoffHours}h · {row.mode === 'APPROVAL' ? 'Approval' : 'Automatic'} · Fee {row.feePercent}% ({money(row.feeCents, row.currency)})
              </p>
              <p>
                Refund {money(row.refundCents, row.currency)}
                {refund ? ` · ${refund.status.replaceAll('_', ' ')}` : row.refundCents > 0 ? ' · not recorded yet' : ' · no refund'}
              </p>
              {row.decisionNote && <p>Decision: {row.decisionNote}</p>}
              {row.decidedAt && <p className="text-muted">{row.decidedBy === props.ownerId ? 'Customer' : 'Staff'} · {new Date(row.decidedAt).toLocaleString()}</p>}
              <p>{row.message}</p>
            </article>
          );
        })}
      </div>
      {props.canDecide && open && ['CONFIRMED', 'PENDING_PAYMENT', 'PAYMENT_FAILED'].includes(props.bookingStatus) && (
        <div className="mt-3 grid gap-2">
          <label className={fieldClass}>
            Decision note
            <textarea className={inputClass} rows={2} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
          <label className={fieldClass}>
            Refund override (rupees)
            <input className={inputClass} inputMode="decimal" value={refundRupees} placeholder="Leave blank to keep the requested amount" onChange={(event) => setRefundRupees(event.target.value)} />
          </label>
          <div className="flex gap-2">
            <button type="button" className={toolbarPrimaryButtonClass()} disabled={busy} onClick={() => void decide('APPROVE')}>Approve</button>
            <button type="button" className={secondaryButtonClass()} disabled={busy} onClick={() => void decide('REJECT')}>Reject</button>
          </div>
        </div>
      )}
    </section>
  );
}

function ChangeBlock(props: { change: Change; money: (cents: number) => string }) {
  const { change, money } = props;
  const gap = change.toAmountCents - change.fromAmountCents;
  const addonChange = change.fromAddons && change.toAddons ? diffAddons(change.fromAddons, change.toAddons) : null;
  return (
    <article className="rounded-2xl border border-line p-3">
      <p className="text-muted">{new Date(change.createdAt).toLocaleString()}</p>
      <p>Time: {when(change.fromStartAt)} → {when(change.toStartAt)}</p>
      {change.fromPackageCode && change.toPackageCode && change.fromPackageCode !== change.toPackageCode && <p>Package: {change.fromPackageCode} → {change.toPackageCode}</p>}
      {change.fromGuestCount != null && change.toGuestCount != null && change.fromGuestCount !== change.toGuestCount && <p>Guests: {change.fromGuestCount} → {change.toGuestCount}</p>}
      {addonChange?.added.map((item) => <p key={`add-${item}`}>Added {item}</p>)}
      {addonChange?.removed.map((item) => <p key={`remove-${item}`}>Removed {item}</p>)}
      <p>
        Price: {money(change.fromAmountCents)} → {money(change.toAmountCents)}
        {gap > 0 && ` · increased by ${money(gap)}`}
        {gap < 0 && ` · decreased by ${money(-gap)}`}
        {gap === 0 && ' · unchanged'}
      </p>
      {(change.fromCouponCode || change.toCouponCode) && <p>{couponSentence(change)}</p>}
      {change.fromPromotionName !== change.toPromotionName && <p>Promotion: {change.fromPromotionName ?? 'none'} → {change.toPromotionName ?? 'none'}</p>}
      {change.fromLoyaltyDiscountCents > 0 && change.toLoyaltyDiscountCents === 0 && <p>{money(change.fromLoyaltyDiscountCents)} of used points went back to the account.</p>}
      {change.fromLoyaltyDiscountCents > 0 && change.toLoyaltyDiscountCents === change.fromLoyaltyDiscountCents && <p>Points used stayed at {money(change.fromLoyaltyDiscountCents)}.</p>}
      {change.pointsDelta != null && change.pointsDelta > 0 && <p>Earned {change.pointsDelta} more reward points.</p>}
      {change.pointsDelta != null && change.pointsDelta < 0 && <p>{Math.abs(change.pointsDelta)} reward points were taken back.</p>}
    </article>
  );
}

function paymentMethod(provider: string) {
  if (provider === 'RAZORPAY') return 'Razorpay';
  if (provider === 'SIMULATED') return 'Simulated checkout';
  return provider;
}

function paymentPurpose(purpose: string | undefined) {
  return purpose === 'RESCHEDULE' ? 'Reschedule difference' : 'Booking payment';
}

function refundReason(reason: string | null) {
  if (reason?.startsWith('RESCHEDULE')) return 'Reschedule';
  if (reason?.startsWith('CANCELLATION')) return 'Cancellation';
  return reason?.trim() || 'Refund';
}

function when(iso: string) {
  return new Date(iso).toLocaleString();
}

function diffAddons(from: Array<{ name: string; quantity: number }>, to: Array<{ name: string; quantity: number }>) {
  const label = (item: { name: string; quantity: number }) => `${item.name} × ${item.quantity}`;
  const before = from.map(label);
  const after = to.map(label);
  return {
    added: after.filter((item) => !before.includes(item)),
    removed: before.filter((item) => !after.includes(item)),
  };
}

function couponSentence(change: Change) {
  if (change.fromCouponCode === change.toCouponCode) return `Coupon ${change.toCouponCode} stayed on this booking.`;
  if (change.fromCouponCode && !change.toCouponCode) return `Coupon ${change.fromCouponCode} was removed.`;
  if (!change.fromCouponCode && change.toCouponCode) return `Coupon ${change.toCouponCode} was applied.`;
  return `Coupon changed from ${change.fromCouponCode} to ${change.toCouponCode}.`;
}

function formatMoney(amountCents: number, currency: string) {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amountCents / 100);
  } catch {
    return `${currency} ${(amountCents / 100).toFixed(2)}`;
  }
}
