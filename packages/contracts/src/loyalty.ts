import { z } from 'zod';

export const loyaltyCreditTimingSchema = z.enum(['ON_PAYMENT', 'ON_COMPLETION']);
export const loyaltyEarnOnSchema = z.enum(['NET_PAID', 'GROSS']);
export const loyaltyWindowSchema = z.enum(['ROLLING_DAYS', 'CALENDAR_YEAR']);
export const loyaltyBookingKindSchema = z.enum(['ANY', 'PARTY', 'MACHINE']);

export const loyaltyProgramSchema = z.object({
  id: z.uuid(),
  active: z.boolean(),
  currency: z.string().length(3),
  pointsExpireDays: z.number().int().positive(),
  tierWindow: loyaltyWindowSchema,
  tierWindowDays: z.number().int().positive(),
  tierGraceDays: z.number().int().nonnegative(),
  creditTiming: loyaltyCreditTimingSchema,
  earnOn: loyaltyEarnOnSchema,
  allowWithCoupons: z.boolean(),
  allowNegativeAdjustments: z.boolean(),
  redemptionDailyThreshold: z.number().int().positive(),
});
export const updateLoyaltyProgramSchema = loyaltyProgramSchema.omit({ id: true });

export const loyaltyEarnRuleSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  active: z.boolean(),
  venueId: z.uuid().nullable(),
  packageCode: z.string().nullable(),
  bookingKind: loyaltyBookingKindSchema,
  includeAddons: z.boolean(),
  earnSpendCents: z.number().int().positive(),
  earnPoints: z.number().int().positive(),
  priority: z.number().int(),
});
export const saveLoyaltyEarnRuleSchema = loyaltyEarnRuleSchema.omit({ id: true });

export const loyaltyRedeemRuleSchema = z.object({
  id: z.uuid(),
  active: z.boolean(),
  points: z.number().int().positive(),
  discountCents: z.number().int().positive(),
  minPoints: z.number().int().positive(),
  maxPoints: z.number().int().positive().nullable(),
  maxPercent: z.number().int().min(1).max(100),
  eligiblePackageCodes: z.array(z.string()).default([]),
  eligibleAddonIds: z.array(z.uuid()).default([]),
});
export const saveLoyaltyRedeemRuleSchema = loyaltyRedeemRuleSchema.omit({ id: true });

export const loyaltyTierSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  rank: z.number().int().positive(),
  minSpendCents: z.number().int().nonnegative(),
  minBookings: z.number().int().nonnegative(),
  multiplierBps: z.number().int().positive(),
  benefits: z.array(z.string()),
  active: z.boolean(),
});
export const saveLoyaltyTierSchema = loyaltyTierSchema.omit({ id: true });

export const loyaltyRewardSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  tierCode: z.string().nullable(),
  trigger: z.enum(['BIRTHDAY', 'TIER']),
  pointsBonus: z.number().int().nonnegative(),
  active: z.boolean(),
});

export const loyaltyPreviewSchema = z.object({
  packageCents: z.number().int().nonnegative(),
  addonCents: z.number().int().nonnegative(),
  packageCode: z.string().optional(),
  addonIds: z.array(z.uuid()).default([]),
  venueId: z.uuid().optional(),
  bookingKind: loyaltyBookingKindSchema.default('PARTY'),
  redeemPoints: z.number().int().nonnegative().default(0),
  couponCents: z.number().int().nonnegative().default(0),
});

export const loyaltyDashboardSchema = z.object({
  availablePoints: z.number().int().nonnegative(),
  pendingPoints: z.number().int().nonnegative(),
  expiringPoints: z.number().int().nonnegative(),
  lifetimeEarned: z.number().int().nonnegative(),
  lifetimeRedeemed: z.number().int().nonnegative(),
  tier: loyaltyTierSchema.nullable(),
  nextTier: loyaltyTierSchema.nullable(),
  spendToNextCents: z.number().int().nonnegative(),
  bookingsToNext: z.number().int().nonnegative(),
  benefits: z.array(z.string()),
  birthDate: z.string().nullable(),
  tiers: z.array(loyaltyTierSchema),
});

export const loyaltyAdjustmentSchema = z.object({
  points: z.number().int().refine((value) => value !== 0, { message: 'Enter a point change' }),
  reason: z.string().trim().min(3).max(400),
});

export type LoyaltyProgram = z.infer<typeof loyaltyProgramSchema>;
export type LoyaltyEarnRule = z.infer<typeof loyaltyEarnRuleSchema>;
export type LoyaltyRedeemRule = z.infer<typeof loyaltyRedeemRuleSchema>;
export type LoyaltyTier = z.infer<typeof loyaltyTierSchema>;
export type LoyaltyReward = z.infer<typeof loyaltyRewardSchema>;
export type LoyaltyPreviewRequest = z.infer<typeof loyaltyPreviewSchema>;
export type LoyaltyDashboard = z.infer<typeof loyaltyDashboardSchema>;
export type LoyaltyAdjustment = z.infer<typeof loyaltyAdjustmentSchema>;
