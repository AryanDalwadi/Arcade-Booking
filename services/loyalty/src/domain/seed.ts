import type { EarnRule, Program, RedeemRule, Reward, Tier } from './types';

export const seededProgram: Program = {
  id: 'c1000000-0000-4000-8000-000000000001',
  active: true,
  currency: 'INR',
  pointsExpireDays: 365,
  tierWindow: 'CALENDAR_YEAR',
  tierWindowDays: 365,
  tierGraceDays: 30,
  creditTiming: 'ON_PAYMENT',
  earnOn: 'NET_PAID',
  allowWithCoupons: false,
  allowNegativeAdjustments: false,
  redemptionDailyThreshold: 5000,
};

export const seededEarnRule: EarnRule = {
  id: 'c1000000-0000-4000-8000-000000000002',
  name: 'Standard earn',
  active: true,
  venueId: null,
  packageCode: null,
  bookingKind: 'ANY',
  includeAddons: true,
  earnSpendCents: 10000,
  earnPoints: 5,
  priority: 1,
};

export const seededRedeemRule: RedeemRule = {
  id: 'c1000000-0000-4000-8000-000000000003',
  active: true,
  points: 100,
  discountCents: 1000,
  minPoints: 100,
  maxPoints: null,
  maxPercent: 50,
  eligiblePackageCodes: [],
  eligibleAddonIds: [],
};

export const seededTiers: Tier[] = [
  {
    id: 'c1000000-0000-4000-8000-000000000011',
    code: 'SILVER',
    name: 'Silver',
    rank: 1,
    minSpendCents: 0,
    minBookings: 0,
    multiplierBps: 10000,
    benefits: ['Standard reward points', 'Birthday offer'],
    active: true,
  },
  {
    id: 'c1000000-0000-4000-8000-000000000012',
    code: 'GOLD',
    name: 'Gold',
    rank: 2,
    minSpendCents: 500000,
    minBookings: 3,
    multiplierBps: 12500,
    benefits: ['Bonus reward points', 'Special discounts'],
    active: true,
  },
  {
    id: 'c1000000-0000-4000-8000-000000000013',
    code: 'PLATINUM',
    name: 'Platinum',
    rank: 3,
    minSpendCents: 2000000,
    minBookings: 8,
    multiplierBps: 15000,
    benefits: ['Higher reward multipliers', 'Exclusive promotions', 'Priority offers'],
    active: true,
  },
];

export const seededReward: Reward = {
  id: 'c1000000-0000-4000-8000-000000000021',
  code: 'BIRTHDAY',
  name: 'Birthday offer',
  tierCode: null,
  trigger: 'BIRTHDAY',
  pointsBonus: 50,
  active: true,
};
