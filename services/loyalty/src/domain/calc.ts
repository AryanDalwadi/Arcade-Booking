export type EarnOn = 'NET_PAID' | 'GROSS';

export type TierInput = {
  id: string;
  code: string;
  name: string;
  rank: number;
  minSpendCents: number;
  minBookings: number;
  multiplierBps: number;
  active: boolean;
};

export function earnedPoints(eligiblePaise: number, spendPaise: number, points: number, multiplierBps: number) {
  if (eligiblePaise <= 0 || spendPaise <= 0 || points <= 0 || multiplierBps <= 0) return 0;
  return Math.floor((Math.floor(eligiblePaise / spendPaise) * points * multiplierBps) / 10_000);
}

export function eligibleSpend(input: {
  packageCents: number;
  addonCents: number;
  discountCents: number;
  couponCents: number;
  earnOn: EarnOn;
  includeAddons: boolean;
}) {
  const gross = Math.max(0, input.packageCents + input.addonCents);
  const afterCoupon = Math.max(0, gross - input.couponCents);
  const cash = Math.max(0, afterCoupon - input.discountCents);
  const base = input.earnOn === 'GROSS' ? afterCoupon : cash;
  if (input.includeAddons || gross === 0) return base;
  return Math.floor((base * input.packageCents) / gross);
}

export type RedemptionQuote =
  | { ok: true; points: number; discountCents: number; cashCents: number }
  | { ok: false; status: number; code: string; message: string };

export function redemptionQuote(input: {
  requestedPoints: number;
  availablePoints: number;
  grossCents: number;
  couponCents: number;
  allowWithCoupons: boolean;
  minPoints: number;
  maxPoints: number | null;
  maxPercent: number;
  bundlePoints: number;
  bundleDiscountCents: number;
  packageCode?: string;
  addonIds?: string[];
  eligiblePackageCodes: string[];
  eligibleAddonIds: string[];
}): RedemptionQuote {
  const gross = Math.max(0, input.grossCents);
  const coupon = Math.max(0, input.couponCents);
  const spendable = Math.max(0, gross - coupon);
  if (input.requestedPoints <= 0) {
    return { ok: true, points: 0, discountCents: 0, cashCents: Math.max(1, spendable) };
  }
  if (coupon > 0 && !input.allowWithCoupons) {
    return { ok: false, status: 422, code: 'COUPON_STACK', message: 'Points cannot be used with a coupon' };
  }
  if (input.eligiblePackageCodes.length > 0 && input.packageCode && !input.eligiblePackageCodes.includes(input.packageCode)) {
    return { ok: false, status: 422, code: 'POINTS_INELIGIBLE', message: 'Points cannot be used on this package' };
  }
  if (input.eligibleAddonIds.length > 0 && (input.addonIds ?? []).some((id) => !input.eligibleAddonIds.includes(id))) {
    return { ok: false, status: 422, code: 'POINTS_INELIGIBLE', message: 'Points cannot be used on one of these add-ons' };
  }
  if (input.requestedPoints < input.minPoints) {
    return { ok: false, status: 422, code: 'POINTS_MINIMUM', message: `Redeem at least ${input.minPoints} points` };
  }
  if (input.availablePoints < input.minPoints) {
    return { ok: false, status: 409, code: 'POINTS_BALANCE', message: 'Not enough points' };
  }
  const cappedRequest = Math.min(input.requestedPoints, input.availablePoints, input.maxPoints ?? input.requestedPoints);
  const bundles = Math.floor(cappedRequest / input.bundlePoints);
  if (bundles < 1) {
    return { ok: false, status: 422, code: 'POINTS_MINIMUM', message: `Redeem at least ${input.bundlePoints} points` };
  }
  const percentCap = Math.floor((spendable * input.maxPercent) / 100);
  const room = Math.max(0, spendable - 1);
  let discount = bundles * input.bundleDiscountCents;
  let used = bundles * input.bundlePoints;
  while (discount > Math.min(percentCap, room) && used >= input.bundlePoints) {
    discount -= input.bundleDiscountCents;
    used -= input.bundlePoints;
  }
  if (used < input.minPoints || discount <= 0) {
    return { ok: false, status: 422, code: 'POINTS_LIMIT', message: 'That redemption is above the limit for this booking' };
  }
  return { ok: true, points: used, discountCents: discount, cashCents: spendable - discount };
}

export function reversalShare(earnedPoints: number, redeemedPoints: number, refundCents: number, cashPaidCents: number) {
  if (cashPaidCents <= 0 || refundCents <= 0) return { earn: 0, redeem: 0 };
  if (refundCents >= cashPaidCents) return { earn: earnedPoints, redeem: redeemedPoints };
  return {
    earn: Math.floor((earnedPoints * refundCents) / cashPaidCents),
    redeem: Math.floor((redeemedPoints * refundCents) / cashPaidCents),
  };
}

export function qualifiedTier<T extends TierInput>(tiers: T[], spendCents: number, bookings: number) {
  const active = tiers.filter((tier) => tier.active).sort((left, right) => right.rank - left.rank);
  return active.find((tier) => spendCents >= tier.minSpendCents && bookings >= tier.minBookings) ?? active[active.length - 1] ?? null;
}

export function nextTier<T extends TierInput>(tiers: T[], current: T | null) {
  const active = tiers.filter((tier) => tier.active).sort((left, right) => left.rank - right.rank);
  if (!current) return active[0] ?? null;
  return active.find((tier) => tier.rank > current.rank) ?? null;
}

export function applyTierChange<T extends TierInput>(
  current: T | null,
  qualified: T | null,
  now: Date,
  expiresAt: string | null,
  graceDays: number,
) {
  if (!qualified) return { tier: current, changed: false, direction: 'same' as const };
  if (!current || qualified.rank > current.rank) return { tier: qualified, changed: current?.id !== qualified.id, direction: 'up' as const };
  if (qualified.rank === current.rank) return { tier: current, changed: false, direction: 'same' as const };
  const graceEnd = expiresAt ? Date.parse(expiresAt) + graceDays * 86_400_000 : 0;
  if (now.getTime() <= graceEnd) return { tier: current, changed: false, direction: 'same' as const };
  return { tier: qualified, changed: true, direction: 'down' as const };
}

export function calendarDate(value: unknown): string | null {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${value.getFullYear()}-${month}-${day}`;
  }
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(String(value));
  return match?.[1] ?? null;
}

export function windowStart(kind: 'ROLLING_DAYS' | 'CALENDAR_YEAR', days: number, now: Date) {
  if (kind === 'CALENDAR_YEAR') return new Date(Date.UTC(now.getUTCFullYear(), 0, 1)).toISOString();
  return new Date(now.getTime() - days * 86_400_000).toISOString();
}

export function windowEnd(kind: 'ROLLING_DAYS' | 'CALENDAR_YEAR', days: number, now: Date) {
  if (kind === 'CALENDAR_YEAR') return new Date(Date.UTC(now.getUTCFullYear(), 11, 31, 23, 59, 59)).toISOString();
  return new Date(now.getTime() + days * 86_400_000).toISOString();
}
