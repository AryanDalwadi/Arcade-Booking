import { useEffect, useState } from 'react';
import type { ApiSuccess } from '@arcade/contracts';
import { api } from '../api';
import { fieldClass, inputClass, textButtonClass } from '../components/ui';
import type { BookingListItem } from '../features/bookingsSlice';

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

export function AdminBookingDetail(props: { booking: BookingListItem; canDecide?: boolean; onChanged?: () => void }) {
  const booking = props.booking;
  const [promotionName, setPromotionName] = useState<string | null>(null);
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [payments, setPayments] = useState<PaymentRow[] | null>(null);
  const [refunds, setRefunds] = useState<RefundRow[] | null>(null);
  const [earned, setEarned] = useState<number | null>(null);
  const [error, setError] = useState('');
  const money = (cents: number) => formatMoney(cents, booking.currency);

  useEffect(() => {
    let live = true;
    setError('');
    Promise.all([
      api<ApiSuccess<{ promotionName: string | null; changes: Change[] }>>(`/api/booking/bookings/${booking.id}/reschedules`),
      api<ApiSuccess<PaymentRow[]>>(`/api/payment/payments/by-booking/${booking.id}/list`).catch(() => ({ data: [] as PaymentRow[] })),
      api<ApiSuccess<RefundRow[]>>(`/api/payment/refunds/by-booking/${booking.id}`).catch(() => ({ data: [] as RefundRow[] })),
      api<ApiSuccess<PointEntry[]>>(`/api/loyalty/customers/${booking.userId}/history`).catch(() => ({ data: [] as PointEntry[] })),
    ]).then(([story, paymentRows, refundRows, history]) => {
      if (!live) return;
      setPromotionName(story.data.promotionName);
      setChanges(story.data.changes);
      setPayments(paymentRows.data);
      setRefunds(refundRows.data);
      setEarned(history.data
        .filter((entry) => entry.bookingId === booking.id && (entry.type === 'EARN' || entry.type === 'EARN_PENDING' || entry.type === 'REVERSAL'))
        .reduce((sum, entry) => sum + entry.points, 0));
    }).catch((reason: Error) => {
      if (live) setError(reason.message);
    });
    return () => { live = false; };
  }, [booking.id, booking.userId, booking.amountCents, booking.startAt]);

  return (
    <div className="grid gap-4 py-2 text-sm">
      {error && <p className="text-rose-300">{error}</p>}
      <section>
        <p className="font-semibold">This booking</p>
        <dl className="mt-2 grid gap-1">
          <Line label="Booked on" value={new Date(booking.createdAt).toLocaleString()} />
          <Line label="Visit" value={`${new Date(booking.startAt).toLocaleString()} · ${booking.durationMinutes} min`} />
          {booking.packageCode && (
            <Line label="Package" value={`${booking.packageCode}${booking.guestCount ? `, ${booking.guestCount} guests` : ''}`} money={booking.packageCents > 0 ? money(booking.packageCents) : undefined} />
          )}
          {(booking.addons ?? []).map((line) => (
            <Line key={`${line.addonId}-${line.name}-${line.quantity}`} label="Add-on" value={`${line.name} × ${line.quantity}`} money={line.lineTotalCents ? money(line.lineTotalCents) : undefined} />
          ))}
          {booking.promotionDiscountCents > 0 && <Line label="Promotion" value={promotionName ?? 'Promotion'} money={money(-booking.promotionDiscountCents)} />}
          {booking.couponCode && <Line label="Coupon" value={booking.couponCode} money={money(-booking.couponDiscountCents)} />}
          {booking.loyaltyPoints > 0 && <Line label="Points used" value={`${booking.loyaltyPoints} points`} money={money(-booking.loyaltyDiscountCents)} />}
          {earned != null && <Line label="Reward earned" value={earned > 0 ? `${earned} points` : 'No points earned on this booking'} />}
          <Line label="Total" value="" money={money(booking.amountCents)} />
        </dl>
      </section>
      <section>
        <p className="font-semibold">Payment</p>
        {payments && payments.length === 0 && <p className="mt-2 text-muted">No payment recorded.</p>}
        <div className="mt-2 grid gap-2">
          {payments?.map((payment) => (
            <p key={payment.id}>
              {paymentPurpose(payment.purpose)} · {paymentMethod(payment.provider)} · {money(payment.amountCents)} · {payment.status.replaceAll('_', ' ')}
              {payment.createdAt ? ` · ${new Date(payment.createdAt).toLocaleString()}` : ''}
            </p>
          ))}
          {refunds?.map((refund) => (
            <p key={refund.id}>
              Refund · {money(refund.amountCents)} · {refund.status.replaceAll('_', ' ')}
              {refund.reason?.startsWith('RESCHEDULE') ? ' · reschedule' : refund.reason?.startsWith('CANCELLATION') ? ' · cancellation' : refund.reason ? ` · ${refund.reason}` : ''}
              {` · ${new Date(refund.createdAt).toLocaleString()}`}
            </p>
          ))}
        </div>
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
          <div className="flex gap-3">
            <button type="button" className={textButtonClass} disabled={busy} onClick={() => void decide('APPROVE')}>Approve</button>
            <button type="button" className={textButtonClass} disabled={busy} onClick={() => void decide('REJECT')}>Reject</button>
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

function Line(props: { label: string; value: string; money?: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt>{props.label}{props.value ? ` · ${props.value}` : ''}</dt>
      {props.money && <dd>{props.money}</dd>}
    </div>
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
