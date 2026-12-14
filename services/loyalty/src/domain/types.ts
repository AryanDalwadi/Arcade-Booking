export type EntryType =
  | 'EARN'
  | 'EARN_PENDING'
  | 'EARN_RELEASE'
  | 'REDEEM_HOLD'
  | 'REDEEM'
  | 'REDEEM_RELEASE'
  | 'REVERSAL'
  | 'EXPIRE'
  | 'ADJUST';

export type Account = {
  userId: string;
  availablePoints: number;
  pendingPoints: number;
  lifetimeEarned: number;
  lifetimeRedeemed: number;
  tierId: string | null;
  tierExpiresAt: string | null;
  birthDate: string | null;
  customerEmail: string | null;
};

export type Entry = {
  id: string;
  userId: string;
  type: EntryType;
  points: number;
  idempotencyKey: string;
  bookingId: string | null;
  paymentId: string | null;
  refundId: string | null;
  eligibleCents: number;
  reversesEntryId: string | null;
  expiresAt: string | null;
  actorId: string | null;
  reason: string | null;
  unrecoveredPoints: number;
  createdAt: string;
};

export type Lot = {
  id: string;
  entryId: string;
  userId: string;
  pointsRemaining: number;
  expiresAt: string;
};

export type Allocation = { id: string; lotId: string; entryId: string; points: number };

export type Redemption = {
  id: string;
  userId: string;
  holdId: string | null;
  bookingId: string | null;
  points: number;
  discountCents: number;
  status: 'HELD' | 'CAPTURED' | 'RELEASED';
  holdExpiresAt: string;
  idempotencyKey: string;
  grossCents: number;
  cashCents: number;
};

export type Program = {
  id: string;
  active: boolean;
  currency: string;
  pointsExpireDays: number;
  tierWindow: 'ROLLING_DAYS' | 'CALENDAR_YEAR';
  tierWindowDays: number;
  tierGraceDays: number;
  creditTiming: 'ON_PAYMENT' | 'ON_COMPLETION';
  earnOn: 'NET_PAID' | 'GROSS';
  allowWithCoupons: boolean;
  allowNegativeAdjustments: boolean;
  redemptionDailyThreshold: number;
};

export type EarnRule = {
  id: string;
  name: string;
  active: boolean;
  venueId: string | null;
  packageCode: string | null;
  bookingKind: 'ANY' | 'PARTY' | 'MACHINE';
  includeAddons: boolean;
  earnSpendCents: number;
  earnPoints: number;
  priority: number;
};

export type RedeemRule = {
  id: string;
  active: boolean;
  points: number;
  discountCents: number;
  minPoints: number;
  maxPoints: number | null;
  maxPercent: number;
  eligiblePackageCodes: string[];
  eligibleAddonIds: string[];
};

export type Tier = {
  id: string;
  code: string;
  name: string;
  rank: number;
  minSpendCents: number;
  minBookings: number;
  multiplierBps: number;
  benefits: string[];
  active: boolean;
};

export type Reward = {
  id: string;
  code: string;
  name: string;
  tierCode: string | null;
  trigger: 'BIRTHDAY' | 'TIER';
  pointsBonus: number;
  active: boolean;
};

export type Adjustment = {
  id: string;
  userId: string;
  entryId: string;
  actorId: string | null;
  pointsDelta: number;
  reason: string;
  createdAt: string;
};

export type TierChange = {
  id: string;
  userId: string;
  fromTier: string | null;
  toTier: string;
  reason: string;
  createdAt: string;
};

export function blankAccount(userId: string): Account {
  return {
    userId,
    availablePoints: 0,
    pendingPoints: 0,
    lifetimeEarned: 0,
    lifetimeRedeemed: 0,
    tierId: null,
    tierExpiresAt: null,
    birthDate: null,
    customerEmail: null,
  };
}
