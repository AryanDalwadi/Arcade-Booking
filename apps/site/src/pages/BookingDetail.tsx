import { useEffect, useState } from 'react';
import { api } from '../api';
import { formatMoney } from '../money';
import { TaxBreakdown, readTaxSnapshot } from '../components/TaxBreakdown';
import type { TaxSnapshot } from '@arcade/contracts';

export type BookingBill = {
  id: string;
  userId: string;
  packageCode: string | null;
  guestCount: number | null;
  startAt: string;
  durationMinutes: number;
  amountCents: number;
  currency: string;
  packageCents: number;
  couponCode: string | null;
  couponDiscountCents: number;
  promotionDiscountCents: number;
  loyaltyPoints: number;
  loyaltyDiscountCents: number;
  taxSnapshot?: TaxSnapshot | null;
  addons: Array<{
    name: string;
    quantity: number;
    lineTotalCents: number;
    toppings: Array<{ key: string; quantity: number }>;
  }>;
};

type AddonSnap = { name: string; quantity: number; lineTotalCents: number; toppings: Array<{ key: string; quantity: number }> };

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
  fromAddons: AddonSnap[] | null;
  toAddons: AddonSnap[] | null;
  fromPromotionName: string | null;
  toPromotionName: string | null;
  pointsDelta: number | null;
};

type Story = { promotionName: string | null; changes: Change[] };
type PointEntry = { bookingId?: string | null; type: string; points: number };

export function BookingDetail(props: { booking: BookingBill; token: string; viewerId: string }) {
  const { booking } = props;
  const [story, setStory] = useState<Story | null>(null);
  const [earned, setEarned] = useState<number | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    setStory(null);
    setEarned(null);
    setError('');
    const points = props.viewerId === booking.userId
      ? api<PointEntry[]>('/api/loyalty/me/history', {}, props.token).catch(() => [] as PointEntry[])
      : Promise.resolve([] as PointEntry[]);
    Promise.all([
      api<Story>(`/api/booking/bookings/${booking.id}/reschedules`, {}, props.token),
      points,
    ]).then(([next, history]) => {
      if (!live) return;
      setStory(next);
      if (props.viewerId === booking.userId) {
        setEarned(history
          .filter((entry) => entry.bookingId === booking.id && (entry.type === 'EARN' || entry.type === 'EARN_PENDING' || entry.type === 'REVERSAL'))
          .reduce((sum, entry) => sum + entry.points, 0));
      }
    }).catch((reason: Error) => {
      if (live) setError(reason.message);
    });
    return () => { live = false; };
  }, [booking.id, booking.amountCents, booking.startAt, booking.packageCode, booking.guestCount, props.token, props.viewerId, booking.userId]);

  const money = (cents: number) => formatMoney(cents, booking.currency);

  return (
    <div className="mt-4 space-y-4 border-t border-line pt-4 text-sm">
      {error && <p className="text-danger">{error}</p>}
      <section>
        <p className="font-semibold">This visit</p>
        <dl className="mt-2 overflow-hidden rounded-2xl border border-line">
          <Row label="When" value={`${new Date(booking.startAt).toLocaleString()} · ${booking.durationMinutes} min`} />
          {booking.packageCode && <Row label="Package" value={`${booking.packageCode}${booking.guestCount ? `, ${booking.guestCount} guests` : ''}`} money={money(booking.packageCents)} />}
          {booking.addons.map((line) => (
            <Row key={`${line.name}-${line.quantity}-${line.lineTotalCents}`} label="Add-on" value={addonText(line)} money={money(line.lineTotalCents)} />
          ))}
          {booking.promotionDiscountCents > 0 && <Row label="Promotion" value={story?.promotionName ?? 'Promotion'} money={money(-booking.promotionDiscountCents)} />}
          {booking.couponCode && <Row label="Coupon" value={booking.couponCode} money={money(-booking.couponDiscountCents)} />}
          {booking.loyaltyPoints > 0 && <Row label="Points used" value={`${booking.loyaltyPoints} points`} money={money(-booking.loyaltyDiscountCents)} />}
          {earned != null && <Row label="Reward earned" value={earned > 0 ? `${earned} points` : 'No points earned on this booking'} />}
          {props.viewerId !== booking.userId && <Row label="Reward earned" value="These points are on the customer account." />}
          {booking.taxSnapshot && (
            <div className="px-3 py-2">
              <TaxBreakdown snapshot={booking.taxSnapshot} currency={booking.currency} />
            </div>
          )}
          <Row label="Total" value="" money={money(booking.amountCents)} />
        </dl>
      </section>
      <section>
        <p className="font-semibold">Changes</p>
        {story && story.changes.length === 0 && <p className="mt-2 text-muted">This visit has not been rescheduled.</p>}
        <div className="mt-2 space-y-3">
          {story?.changes.map((change) => <ChangeCard key={change.id} change={change} money={money} />)}
        </div>
      </section>
    </div>
  );
}

function ChangeCard(props: { change: Change; money: (cents: number) => string }) {
  const { change, money } = props;
  const priceGap = change.toAmountCents - change.fromAmountCents;
  const addonChange = change.fromAddons && change.toAddons ? addonDiff(change.fromAddons, change.toAddons) : null;
  return (
    <article className="rounded-2xl border border-line p-3">
      <p className="text-muted">{new Date(change.createdAt).toLocaleString()}</p>
      <p className="mt-1">Time: {when(change.fromStartAt)} → {when(change.toStartAt)}</p>
      {change.fromPackageCode && change.toPackageCode && change.fromPackageCode !== change.toPackageCode && (
        <p>Package: {change.fromPackageCode} → {change.toPackageCode}</p>
      )}
      {change.fromGuestCount != null && change.toGuestCount != null && change.fromGuestCount !== change.toGuestCount && (
        <p>Guests: {change.fromGuestCount} → {change.toGuestCount}</p>
      )}
      {addonChange && addonChange.added.map((item) => <p key={`add-${item}`}>Added {item}</p>)}
      {addonChange && addonChange.removed.map((item) => <p key={`remove-${item}`}>Removed {item}</p>)}
      <p>
        Price: {money(change.fromAmountCents)} → {money(change.toAmountCents)}
        {priceGap > 0 && ` · increased by ${money(priceGap)}`}
        {priceGap < 0 && ` · decreased by ${money(-priceGap)}. The venue returns ${money(-priceGap)}.`}
        {priceGap === 0 && ' · unchanged'}
      </p>
      {(change.fromCouponCode || change.toCouponCode) && <p>{couponSentence(change)}</p>}
      {change.fromPromotionName !== change.toPromotionName && (
        <p>Promotion: {change.fromPromotionName ?? 'none'} → {change.toPromotionName ?? 'none'}</p>
      )}
      {change.fromLoyaltyDiscountCents > 0 && change.toLoyaltyDiscountCents === change.fromLoyaltyDiscountCents && (
        <p>Points used stayed at {money(change.fromLoyaltyDiscountCents)}.</p>
      )}
      {change.fromLoyaltyDiscountCents > 0 && change.toLoyaltyDiscountCents === 0 && (
        <p>{money(change.fromLoyaltyDiscountCents)} of used points went back to the account.</p>
      )}
      {change.pointsDelta != null && change.pointsDelta > 0 && <p>Earned {change.pointsDelta} more reward points.</p>}
      {change.pointsDelta != null && change.pointsDelta < 0 && <p>{Math.abs(change.pointsDelta)} reward points were taken back.</p>}
    </article>
  );
}

function Row(props: { label: string; value: string; money?: string }) {
  return (
    <div className="grid grid-cols-[7rem_1fr_auto] gap-3 border-t border-line px-3 py-2 first:border-t-0">
      <dt className="text-muted">{props.label}</dt>
      <dd>{props.value}</dd>
      <dd className="text-right">{props.money ?? ''}</dd>
    </div>
  );
}

function when(iso: string) {
  return new Date(iso).toLocaleString();
}

function addonText(line: { name: string; quantity: number; toppings: Array<{ key: string; quantity: number }> }) {
  const toppings = line.toppings.length > 0 ? ` (${line.toppings.map((topping) => topping.key).join(', ')})` : '';
  return `${line.name} × ${line.quantity}${toppings}`;
}

function addonDiff(from: AddonSnap[], to: AddonSnap[]) {
  const before = from.map(addonText);
  const after = to.map(addonText);
  return {
    added: after.filter((item) => !before.includes(item)),
    removed: before.filter((item) => !after.includes(item)),
  };
}

function couponSentence(change: Change) {
  if (change.fromCouponCode === change.toCouponCode) {
    return change.toCouponCode ? `Coupon ${change.toCouponCode} stayed on this booking.` : 'No coupon on this change.';
  }
  if (change.fromCouponCode && !change.toCouponCode) return `Coupon ${change.fromCouponCode} was removed.`;
  if (!change.fromCouponCode && change.toCouponCode) return `Coupon ${change.toCouponCode} was applied.`;
  return `Coupon changed from ${change.fromCouponCode} to ${change.toCouponCode}.`;
}
