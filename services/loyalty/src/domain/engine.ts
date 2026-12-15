import { randomUUID } from 'node:crypto';
import {
  applyTierChange,
  earnedPoints,
  eligibleSpend,
  nextTier,
  qualifiedTier,
  redemptionQuote,
  reversalShare,
  windowEnd,
  windowStart,
  type RedemptionQuote,
} from './calc';
import { seededEarnRule, seededProgram, seededRedeemRule, seededReward, seededTiers } from './seed';
import {
  blankAccount,
  type Account,
  type Adjustment,
  type Allocation,
  type EarnRule,
  type Entry,
  type Lot,
  type Program,
  type RedeemRule,
  type Redemption,
  type Reward,
  type Tier,
  type TierChange,
} from './types';

export class LoyaltyError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export type SpendInput = {
  packageCents: number;
  addonCents: number;
  packageCode?: string;
  addonIds?: string[];
  venueId?: string;
  bookingKind?: 'ANY' | 'PARTY' | 'MACHINE';
  redeemPoints?: number;
  couponCents?: number;
};

export class LoyaltyBook {
  accounts = new Map<string, Account>();
  entries: Entry[] = [];
  lots: Lot[] = [];
  allocations: Allocation[] = [];
  redemptions: Redemption[] = [];
  adjustments: Adjustment[] = [];
  tierChanges: TierChange[] = [];
  events: unknown[] = [];
  program: Program = { ...seededProgram };
  earnRules: EarnRule[] = [{ ...seededEarnRule }];
  redeemRule: RedeemRule = { ...seededRedeemRule, eligiblePackageCodes: [], eligibleAddonIds: [] };
  tiers: Tier[] = seededTiers.map((tier) => ({ ...tier, benefits: [...tier.benefits] }));
  rewards: Reward[] = [{ ...seededReward }];

  account(userId: string) {
    const existing = this.accounts.get(userId);
    if (existing) return existing;
    const created = blankAccount(userId);
    const base = this.tiers.filter((tier) => tier.active).sort((left, right) => left.rank - right.rank)[0];
    if (base) created.tierId = base.id;
    this.accounts.set(userId, created);
    return created;
  }
}

function quote(book: LoyaltyBook, userId: string, input: SpendInput, now: Date): RedemptionQuote {
  const account = book.account(userId);
  const gross = input.packageCents + input.addonCents;
  return redemptionQuote({
    requestedPoints: input.redeemPoints ?? 0,
    availablePoints: account.availablePoints,
    grossCents: gross,
    couponCents: input.couponCents ?? 0,
    allowWithCoupons: book.program.allowWithCoupons,
    minPoints: book.redeemRule.minPoints,
    maxPoints: book.redeemRule.maxPoints,
    maxPercent: book.redeemRule.maxPercent,
    bundlePoints: book.redeemRule.points,
    bundleDiscountCents: book.redeemRule.discountCents,
    packageCode: input.packageCode,
    addonIds: input.addonIds,
    eligiblePackageCodes: book.redeemRule.eligiblePackageCodes,
    eligibleAddonIds: book.redeemRule.eligibleAddonIds,
  });
}

export function preview(book: LoyaltyBook, userId: string, input: SpendInput, now = new Date()) {
  if (!book.program.active || !book.redeemRule.active) {
    const gross = Math.max(1, input.packageCents + input.addonCents - (input.couponCents ?? 0));
    return { points: 0, discountCents: 0, cashCents: gross };
  }
  const priced = quote(book, userId, input, now);
  if (!priced.ok) throw new LoyaltyError(priced.status, priced.code, priced.message);
  return { points: priced.points, discountCents: priced.discountCents, cashCents: priced.cashCents };
}

function takeLots(book: LoyaltyBook, userId: string, points: number, entryId: string, now: Date) {
  let need = points;
  const lots = book.lots
    .filter((lot) => lot.userId === userId && lot.pointsRemaining > 0 && Date.parse(lot.expiresAt) > now.getTime())
    .sort((left, right) => Date.parse(left.expiresAt) - Date.parse(right.expiresAt));
  for (const lot of lots) {
    if (need <= 0) break;
    const taken = Math.min(lot.pointsRemaining, need);
    lot.pointsRemaining -= taken;
    need -= taken;
    book.allocations.push({ id: randomUUID(), lotId: lot.id, entryId, points: taken });
  }
  return need;
}

function restoreAllocations(book: LoyaltyBook, entryId: string) {
  let restored = 0;
  for (const allocation of book.allocations.filter((item) => item.entryId === entryId)) {
    const lot = book.lots.find((item) => item.id === allocation.lotId);
    if (!lot) continue;
    lot.pointsRemaining += allocation.points;
    restored += allocation.points;
  }
  return restored;
}

export function placeHold(
  book: LoyaltyBook,
  userId: string,
  input: SpendInput & { holdId: string; holdExpiresAt: string },
  now = new Date(),
) {
  const key = `hold:${input.holdId}`;
  const existing = book.redemptions.find((item) => item.idempotencyKey === key);
  if (existing) return existing;
  const open = book.redemptions.find((item) => item.holdId === input.holdId && item.status !== 'RELEASED');
  if (open) throw new LoyaltyError(409, 'REDEMPTION_EXISTS', 'Points are already held for this booking');
  const priced = preview(book, userId, input, now);
  if (priced.points <= 0) {
    return null;
  }
  const account = book.account(userId);
  if (account.availablePoints < priced.points) throw new LoyaltyError(409, 'POINTS_BALANCE', 'Not enough points');
  const entryId = randomUUID();
  const unmet = takeLots(book, userId, priced.points, entryId, now);
  if (unmet > 0) {
    restoreAllocations(book, entryId);
    throw new LoyaltyError(409, 'POINTS_BALANCE', 'Not enough points');
  }
  account.availablePoints -= priced.points;
  book.entries.push({
    id: entryId,
    userId,
    type: 'REDEEM_HOLD',
    points: -priced.points,
    idempotencyKey: key,
    bookingId: null,
    paymentId: null,
    refundId: null,
    eligibleCents: 0,
    reversesEntryId: null,
    expiresAt: null,
    actorId: null,
    reason: 'Points held for checkout',
    unrecoveredPoints: 0,
    createdAt: now.toISOString(),
  });
  const redemption: Redemption = {
    id: randomUUID(),
    userId,
    holdId: input.holdId,
    bookingId: null,
    points: priced.points,
    discountCents: priced.discountCents,
    status: 'HELD',
    holdExpiresAt: input.holdExpiresAt,
    idempotencyKey: key,
    grossCents: input.packageCents + input.addonCents,
    cashCents: priced.cashCents,
  };
  book.redemptions.push(redemption);
  return redemption;
}

export function attachRedemption(book: LoyaltyBook, redemptionId: string, bookingId: string, userId: string) {
  const redemption = book.redemptions.find((item) => (item.id === redemptionId || item.holdId === redemptionId) && item.status === 'HELD');
  if (!redemption) return null;
  if (redemption.userId !== userId) throw new LoyaltyError(403, 'REDEMPTION_FORBIDDEN', 'Those points belong to another customer');
  const clash = book.redemptions.find((item) => item.bookingId === bookingId && item.status !== 'RELEASED' && item.id !== redemption.id);
  if (clash) throw new LoyaltyError(409, 'REDEMPTION_EXISTS', 'This booking already has a redemption');
  redemption.bookingId = bookingId;
  const entry = book.entries.find((item) => item.idempotencyKey === redemption.idempotencyKey);
  if (entry) entry.bookingId = bookingId;
  return redemption;
}

export function releaseRedemption(book: LoyaltyBook, redemptionId: string, now = new Date(), allowCaptured = false) {
  const redemption = book.redemptions.find((item) => item.id === redemptionId);
  if (!redemption || redemption.status === 'RELEASED') return redemption ?? null;
  if (redemption.status === 'CAPTURED' && !allowCaptured) throw new LoyaltyError(409, 'REDEMPTION_CAPTURED', 'Those points were already used');
  const key = `release:${redemption.id}`;
  if (book.entries.some((item) => item.idempotencyKey === key)) {
    redemption.status = 'RELEASED';
    return redemption;
  }
  const holdEntry = book.entries.find((item) => item.idempotencyKey === redemption.idempotencyKey);
  const restored = holdEntry ? restoreAllocations(book, holdEntry.id) : redemption.points;
  const account = book.account(redemption.userId);
  account.availablePoints += restored;
  if (redemption.status === 'CAPTURED') account.lifetimeRedeemed = Math.max(0, account.lifetimeRedeemed - redemption.points);
  redemption.status = 'RELEASED';
  book.entries.push({
    id: randomUUID(),
    userId: redemption.userId,
    type: 'REDEEM_RELEASE',
    points: restored,
    idempotencyKey: key,
    bookingId: redemption.bookingId,
    paymentId: null,
    refundId: null,
    eligibleCents: 0,
    reversesEntryId: holdEntry?.id ?? null,
    expiresAt: null,
    actorId: null,
    reason: 'Redemption released',
    unrecoveredPoints: 0,
    createdAt: now.toISOString(),
  });
  return redemption;
}

export function captureRedemption(book: LoyaltyBook, redemptionId: string, now = new Date()) {
  const redemption = book.redemptions.find((item) => item.id === redemptionId);
  if (!redemption || redemption.status === 'CAPTURED') return redemption ?? null;
  if (redemption.status === 'RELEASED') throw new LoyaltyError(409, 'REDEMPTION_RELEASED', 'Those points were released');
  const key = `capture:${redemption.id}`;
  if (!book.entries.some((item) => item.idempotencyKey === key)) {
    book.entries.push({
      id: randomUUID(),
      userId: redemption.userId,
      type: 'REDEEM',
      points: -redemption.points,
      idempotencyKey: key,
      bookingId: redemption.bookingId,
      paymentId: null,
      refundId: null,
      eligibleCents: 0,
      reversesEntryId: null,
      expiresAt: null,
      actorId: null,
      reason: 'Points redeemed',
      unrecoveredPoints: 0,
      createdAt: now.toISOString(),
    });
  }
  const account = book.account(redemption.userId);
  account.lifetimeRedeemed += redemption.points;
  redemption.status = 'CAPTURED';
  return redemption;
}

function pickRule(book: LoyaltyBook, input: { venueId?: string | null; packageCode?: string | null; bookingKind?: 'PARTY' | 'MACHINE' | 'ANY' }) {
  const rules = book.earnRules.filter((rule) => rule.active).sort((left, right) => right.priority - left.priority);
  return rules.find((rule) => {
    if (rule.venueId && rule.venueId !== input.venueId) return false;
    if (rule.packageCode && rule.packageCode !== input.packageCode) return false;
    if (rule.bookingKind !== 'ANY' && rule.bookingKind !== (input.bookingKind ?? 'ANY')) return false;
    return true;
  }) ?? null;
}

function qualifying(book: LoyaltyBook, userId: string, since: string) {
  const earns = book.entries.filter((entry) => entry.userId === userId && entry.type === 'EARN' && entry.createdAt >= since);
  const reversals = book.entries.filter((entry) => entry.userId === userId && entry.type === 'REVERSAL');
  const spend = earns.reduce((sum, entry) => sum + entry.eligibleCents, 0)
    + reversals.filter((entry) => entry.createdAt >= since).reduce((sum, entry) => sum + entry.eligibleCents, 0);
  const bookings = earns.filter((earn) => {
    const clawed = reversals.filter((entry) => entry.reversesEntryId === earn.id).reduce((sum, entry) => sum + Math.abs(entry.points), 0);
    return clawed < earn.points;
  }).length;
  return { spendCents: Math.max(0, spend), bookings };
}

type RewardMail = {
  customerEmail?: string;
  startAt?: string;
  durationMinutes?: number;
  packageCode?: string | null;
  guestCount?: number | null;
  amountCents?: number;
  currency?: string;
  points?: number;
};

function mailFields(account: Account, notice?: RewardMail) {
  const email = notice?.customerEmail || account.customerEmail || undefined;
  return {
    ...(email ? { customerEmail: email } : {}),
    ...(notice?.startAt ? { startAt: notice.startAt } : {}),
    ...(notice?.durationMinutes ? { durationMinutes: notice.durationMinutes } : {}),
    ...(notice?.packageCode ? { packageCode: notice.packageCode } : {}),
    ...(notice?.guestCount != null ? { guestCount: notice.guestCount } : {}),
    ...(notice?.amountCents != null ? { amountCents: notice.amountCents } : {}),
    ...(notice?.currency ? { currency: notice.currency } : {}),
    ...(notice?.points ? { points: notice.points } : {}),
  };
}

function refreshTier(book: LoyaltyBook, userId: string, now: Date, reason: string, notice?: RewardMail) {
  const account = book.account(userId);
  const since = windowStart(book.program.tierWindow, book.program.tierWindowDays, now);
  const stats = qualifying(book, userId, since);
  const current = book.tiers.find((tier) => tier.id === account.tierId) ?? null;
  const qualified = qualifiedTier(book.tiers, stats.spendCents, stats.bookings);
  const change = applyTierChange(current, qualified, now, account.tierExpiresAt, book.program.tierGraceDays);
  if (change.changed && change.tier && change.tier.id !== account.tierId) {
    const from = current?.code ?? null;
    account.tierId = change.tier.id;
    if (change.direction === 'up') account.tierExpiresAt = windowEnd(book.program.tierWindow, book.program.tierWindowDays, now);
    book.tierChanges.push({ id: randomUUID(), userId, fromTier: from, toTier: change.tier.code, reason, createdAt: now.toISOString() });
    book.events.push({
      eventId: randomUUID(),
      eventType: 'arcade.loyalty.tier-changed.v1',
      version: 1,
      occurredAt: now.toISOString(),
      correlationId: randomUUID(),
      producer: 'loyalty',
      payload: { userId, fromTier: from, toTier: change.tier.code, ...mailFields(account, notice) },
    });
  }
  return account.tierId ? book.tiers.find((tier) => tier.id === account.tierId) ?? null : null;
}

export function award(
  book: LoyaltyBook,
  input: {
    bookingId: string;
    userId: string;
    amountCents: number;
    packageCents: number;
    addonCents: number;
    venueId?: string | null;
    packageCode?: string | null;
    bookingKind?: 'PARTY' | 'MACHINE';
    loyaltyDiscountCents?: number;
    offerDiscountCents?: number;
    customerEmail?: string;
    startAt?: string;
    durationMinutes?: number;
    guestCount?: number | null;
    currency?: string;
  },
  now = new Date(),
) {
  const key = `earn:${input.bookingId}`;
  const existing = book.entries.find((entry) => entry.idempotencyKey === key || entry.idempotencyKey === `earn-pending:${input.bookingId}`);
  if (existing) return existing;
  if (!book.program.active) return null;
  if (input.customerEmail) book.account(input.userId).customerEmail = input.customerEmail;
  const notice: RewardMail = {
    ...(input.customerEmail ? { customerEmail: input.customerEmail } : {}),
    ...(input.startAt ? { startAt: input.startAt } : {}),
    ...(input.durationMinutes ? { durationMinutes: input.durationMinutes } : {}),
    ...(input.packageCode ? { packageCode: input.packageCode } : {}),
    ...(input.guestCount != null ? { guestCount: input.guestCount } : {}),
    amountCents: input.amountCents,
    ...(input.currency ? { currency: input.currency } : {}),
  };
  const rule = pickRule(book, input);
  if (!rule) return null;
  const tier = refreshTier(book, input.userId, now, 'Before earn', notice);
  const offerDiscount = Math.max(0, input.offerDiscountCents ?? 0);
  const eligible = eligibleSpend({
    packageCents: input.packageCents,
    addonCents: input.addonCents,
    discountCents: offerDiscount > 0 ? 0 : (input.loyaltyDiscountCents ?? 0),
    couponCents: offerDiscount,
    earnOn: book.program.earnOn,
    includeAddons: rule.includeAddons,
  });
  const points = earnedPoints(eligible, rule.earnSpendCents, rule.earnPoints, tier?.multiplierBps ?? 10000);
  if (points <= 0) return null;
  const account = book.account(input.userId);
  const pending = book.program.creditTiming === 'ON_COMPLETION';
  const entry: Entry = {
    id: randomUUID(),
    userId: input.userId,
    type: pending ? 'EARN_PENDING' : 'EARN',
    points,
    idempotencyKey: pending ? `earn-pending:${input.bookingId}` : key,
    bookingId: input.bookingId,
    paymentId: null,
    refundId: null,
    eligibleCents: eligible,
    reversesEntryId: null,
    expiresAt: pending ? null : new Date(now.getTime() + book.program.pointsExpireDays * 86_400_000).toISOString(),
    actorId: null,
    reason: 'Booking confirmed',
    unrecoveredPoints: 0,
    createdAt: now.toISOString(),
  };
  book.entries.push(entry);
  if (pending) {
    account.pendingPoints += points;
  } else {
    account.availablePoints += points;
    account.lifetimeEarned += points;
    book.lots.push({ id: randomUUID(), entryId: entry.id, userId: input.userId, pointsRemaining: points, expiresAt: entry.expiresAt ?? now.toISOString() });
    book.events.push({
      eventId: randomUUID(),
      eventType: 'arcade.loyalty.earned.v1',
      version: 1,
      occurredAt: now.toISOString(),
      correlationId: input.bookingId,
      producer: 'loyalty',
      payload: { userId: input.userId, bookingId: input.bookingId, points, ...mailFields(account, { ...notice, points }) },
    });
  }
  refreshTier(book, input.userId, now, 'Earn', { ...notice, points });
  return entry;
}

export function releasePending(book: LoyaltyBook, bookingId: string, userId: string, now = new Date()) {
  const pending = book.entries.find((entry) => entry.idempotencyKey === `earn-pending:${bookingId}` && entry.userId === userId);
  if (!pending) return null;
  const key = `earn:${bookingId}`;
  if (book.entries.some((entry) => entry.idempotencyKey === key)) return book.entries.find((entry) => entry.idempotencyKey === key) ?? null;
  const account = book.account(userId);
  account.pendingPoints = Math.max(0, account.pendingPoints - pending.points);
  account.availablePoints += pending.points;
  account.lifetimeEarned += pending.points;
  const expiresAt = new Date(now.getTime() + book.program.pointsExpireDays * 86_400_000).toISOString();
  const entry: Entry = {
    ...pending,
    id: randomUUID(),
    type: 'EARN',
    idempotencyKey: key,
    eligibleCents: pending.eligibleCents,
    expiresAt,
    reason: 'Booking completed',
    createdAt: now.toISOString(),
  };
  book.entries.push(entry);
  book.lots.push({ id: randomUUID(), entryId: entry.id, userId, pointsRemaining: pending.points, expiresAt });
  book.events.push({
    eventId: randomUUID(),
    eventType: 'arcade.loyalty.earned.v1',
    version: 1,
    occurredAt: now.toISOString(),
    correlationId: bookingId,
    producer: 'loyalty',
    payload: { userId, bookingId, points: pending.points },
  });
  refreshTier(book, userId, now, 'Completion');
  return entry;
}

export function reverseRefund(
  book: LoyaltyBook,
  input: { refundId: string; bookingId: string; amountCents: number; cashPaidCents: number },
  now = new Date(),
) {
  const key = `reversal:refund:${input.refundId}`;
  const existing = book.entries.find((entry) => entry.idempotencyKey === key);
  if (existing) return existing;
  const earn = book.entries.find((entry) => entry.userId && (entry.idempotencyKey === `earn:${input.bookingId}` || entry.idempotencyKey === `earn-pending:${input.bookingId}`));
  const redemption = book.redemptions.find((item) => item.bookingId === input.bookingId && item.status === 'CAPTURED');
  const share = reversalShare(earn?.points ?? 0, redemption?.points ?? 0, input.amountCents, input.cashPaidCents);
  if (!earn && !redemption) return null;
  const userId = earn?.userId ?? redemption?.userId;
  if (!userId) return null;
  const account = book.account(userId);
  let unrecovered = 0;
  if (earn && share.earn > 0 && earn.type === 'EARN_PENDING') {
    account.pendingPoints = Math.max(0, account.pendingPoints - share.earn);
  } else if (earn && share.earn > 0) {
    const short = takeLots(book, userId, share.earn, earn.id, now);
    const removed = share.earn - short;
    account.availablePoints = Math.max(0, account.availablePoints - removed);
    unrecovered = short;
  }
  if (redemption && share.redeem > 0) {
    const expiresAt = new Date(now.getTime() + book.program.pointsExpireDays * 86_400_000).toISOString();
    account.availablePoints += share.redeem;
    book.lots.push({ id: randomUUID(), entryId: randomUUID(), userId, pointsRemaining: share.redeem, expiresAt });
  }
  const eligibleBack = earn && earn.points > 0 ? -Math.floor((earn.eligibleCents * share.earn) / earn.points) : 0;
  const entry: Entry = {
    id: randomUUID(),
    userId,
    type: 'REVERSAL',
    points: -(share.earn),
    idempotencyKey: key,
    bookingId: input.bookingId,
    paymentId: null,
    refundId: input.refundId,
    eligibleCents: eligibleBack,
    reversesEntryId: earn?.id ?? null,
    expiresAt: null,
    actorId: null,
    reason: 'Refund',
    unrecoveredPoints: unrecovered,
    createdAt: now.toISOString(),
  };
  book.entries.push(entry);
  refreshTier(book, userId, now, 'Refund');
  return entry;
}

export function adjustEarn(
  book: LoyaltyBook,
  input: {
    bookingId: string;
    userId: string;
    packageCents: number;
    addonCents: number;
    offerDiscountCents: number;
    venueId?: string | null;
    packageCode?: string | null;
    bookingKind?: 'PARTY' | 'MACHINE';
    customerEmail?: string;
    startAt?: string;
    durationMinutes?: number;
    guestCount?: number | null;
    amountCents?: number;
    currency?: string;
  },
  now = new Date(),
) {
  if (input.customerEmail) book.account(input.userId).customerEmail = input.customerEmail;
  const notice: RewardMail = {
    ...(input.customerEmail ? { customerEmail: input.customerEmail } : {}),
    ...(input.startAt ? { startAt: input.startAt } : {}),
    ...(input.durationMinutes ? { durationMinutes: input.durationMinutes } : {}),
    ...(input.packageCode ? { packageCode: input.packageCode } : {}),
    ...(input.guestCount != null ? { guestCount: input.guestCount } : {}),
    ...(input.amountCents != null ? { amountCents: input.amountCents } : {}),
    ...(input.currency ? { currency: input.currency } : {}),
  };
  const rule = pickRule(book, input);
  const tier = refreshTier(book, input.userId, now, 'Before reschedule earn', notice);
  const eligible = rule ? eligibleSpend({
    packageCents: input.packageCents,
    addonCents: input.addonCents,
    discountCents: 0,
    couponCents: Math.max(0, input.offerDiscountCents),
    earnOn: book.program.earnOn,
    includeAddons: rule.includeAddons,
  }) : 0;
  const target = rule ? earnedPoints(eligible, rule.earnSpendCents, rule.earnPoints, tier?.multiplierBps ?? 10000) : 0;
  const key = `earn-adjust:${input.bookingId}:${target}`;
  const existing = book.entries.find((entry) => entry.idempotencyKey === key);
  if (existing) return existing;
  const net = book.entries
    .filter((entry) => entry.bookingId === input.bookingId && entry.userId === input.userId && (entry.type === 'EARN' || entry.type === 'EARN_PENDING' || entry.type === 'REVERSAL'))
    .reduce((sum, entry) => sum + entry.points, 0);
  const delta = target - net;
  if (delta === 0) return null;
  const account = book.account(input.userId);
  if (delta > 0) {
    account.availablePoints += delta;
    account.lifetimeEarned += delta;
    const entry: Entry = {
      id: randomUUID(),
      userId: input.userId,
      type: 'EARN',
      points: delta,
      idempotencyKey: key,
      bookingId: input.bookingId,
      paymentId: null,
      refundId: null,
      eligibleCents: eligible,
      reversesEntryId: null,
      expiresAt: new Date(now.getTime() + book.program.pointsExpireDays * 86_400_000).toISOString(),
      actorId: null,
      reason: 'Reschedule earn',
      unrecoveredPoints: 0,
      createdAt: now.toISOString(),
    };
    book.entries.push(entry);
    book.lots.push({ id: randomUUID(), entryId: entry.id, userId: input.userId, pointsRemaining: delta, expiresAt: entry.expiresAt ?? now.toISOString() });
    book.events.push({
      eventId: randomUUID(),
      eventType: 'arcade.loyalty.earned.v1',
      version: 1,
      occurredAt: now.toISOString(),
      correlationId: input.bookingId,
      producer: 'loyalty',
      payload: { userId: input.userId, bookingId: input.bookingId, points: delta, ...mailFields(account, { ...notice, points: delta }) },
    });
    refreshTier(book, input.userId, now, 'Reschedule earn', { ...notice, points: delta });
    return entry;
  }
  const removed = -delta;
  const short = takeLots(book, input.userId, removed, key, now);
  account.availablePoints = Math.max(0, account.availablePoints - (removed - short));
  const entry: Entry = {
    id: randomUUID(),
    userId: input.userId,
    type: 'REVERSAL',
    points: -removed,
    idempotencyKey: key,
    bookingId: input.bookingId,
    paymentId: null,
    refundId: null,
    eligibleCents: -eligible,
    reversesEntryId: null,
    expiresAt: null,
    actorId: null,
    reason: 'Reschedule earn',
    unrecoveredPoints: short,
    createdAt: now.toISOString(),
  };
  book.entries.push(entry);
  refreshTier(book, input.userId, now, 'Reschedule', notice);
  return entry;
}

export function expireLots(book: LoyaltyBook, userId: string, now = new Date()) {
  const account = book.account(userId);
  let expired = 0;
  for (const lot of book.lots.filter((item) => item.userId === userId && item.pointsRemaining > 0 && Date.parse(item.expiresAt) <= now.getTime())) {
    const key = `expire:${lot.id}`;
    if (book.entries.some((entry) => entry.idempotencyKey === key)) continue;
    expired += lot.pointsRemaining;
    book.entries.push({
      id: randomUUID(),
      userId,
      type: 'EXPIRE',
      points: -lot.pointsRemaining,
      idempotencyKey: key,
      bookingId: null,
      paymentId: null,
      refundId: null,
      eligibleCents: 0,
      reversesEntryId: null,
      expiresAt: lot.expiresAt,
      actorId: null,
      reason: 'Points expired',
      unrecoveredPoints: 0,
      createdAt: now.toISOString(),
    });
    account.availablePoints = Math.max(0, account.availablePoints - lot.pointsRemaining);
    lot.pointsRemaining = 0;
  }
  if (expired > 0) {
    book.events.push({
      eventId: randomUUID(),
      eventType: 'arcade.loyalty.points-expiring.v1',
      version: 1,
      occurredAt: now.toISOString(),
      correlationId: randomUUID(),
      producer: 'loyalty',
      payload: { userId, points: expired, expiresAt: now.toISOString(), ...(account.customerEmail ? { customerEmail: account.customerEmail } : {}) },
    });
  }
  return expired;
}

export function adjust(book: LoyaltyBook, userId: string, actorId: string | null, points: number, reason: string, now = new Date()) {
  const account = book.account(userId);
  const entryId = randomUUID();
  if (points > 0) {
    const expiresAt = new Date(now.getTime() + book.program.pointsExpireDays * 86_400_000).toISOString();
    account.availablePoints += points;
    account.lifetimeEarned += points;
    book.lots.push({ id: randomUUID(), entryId, userId, pointsRemaining: points, expiresAt });
  } else if (account.availablePoints + points < 0 && !book.program.allowNegativeAdjustments) {
    throw new LoyaltyError(422, 'POINTS_BALANCE', 'That adjustment would make the balance negative');
  } else {
    const short = takeLots(book, userId, -points, entryId, now);
    if (short > 0 && !book.program.allowNegativeAdjustments) {
      restoreAllocations(book, entryId);
      throw new LoyaltyError(422, 'POINTS_BALANCE', 'That adjustment would make the balance negative');
    }
    account.availablePoints += points;
  }
  const entry: Entry = {
    id: entryId,
    userId,
    type: 'ADJUST',
    points,
    idempotencyKey: `adjust:${entryId}`,
    bookingId: null,
    paymentId: null,
    refundId: null,
    eligibleCents: 0,
    reversesEntryId: null,
    expiresAt: null,
    actorId,
    reason,
    unrecoveredPoints: 0,
    createdAt: now.toISOString(),
  };
  book.entries.push(entry);
  book.adjustments.push({ id: randomUUID(), userId, entryId, actorId, pointsDelta: points, reason, createdAt: now.toISOString() });
  return entry;
}

export function dashboard(book: LoyaltyBook, userId: string, now = new Date()) {
  const account = book.account(userId);
  const tier = book.tiers.find((item) => item.id === account.tierId) ?? null;
  const upcoming = nextTier(book.tiers, tier);
  const since = windowStart(book.program.tierWindow, book.program.tierWindowDays, now);
  const stats = qualifying(book, userId, since);
  const soon = now.getTime() + 30 * 86_400_000;
  const expiring = book.lots
    .filter((lot) => lot.userId === userId && lot.pointsRemaining > 0 && Date.parse(lot.expiresAt) <= soon)
    .reduce((sum, lot) => sum + lot.pointsRemaining, 0);
  return {
    availablePoints: account.availablePoints,
    pendingPoints: account.pendingPoints,
    expiringPoints: expiring,
    lifetimeEarned: account.lifetimeEarned,
    lifetimeRedeemed: account.lifetimeRedeemed,
    tier,
    nextTier: upcoming,
    spendToNextCents: upcoming ? Math.max(0, upcoming.minSpendCents - stats.spendCents) : 0,
    bookingsToNext: upcoming ? Math.max(0, upcoming.minBookings - stats.bookings) : 0,
    benefits: tier?.benefits ?? [],
    birthDate: account.birthDate,
    tiers: book.tiers.filter((item) => item.active).sort((left, right) => left.rank - right.rank),
  };
}

export function history(book: LoyaltyBook, userId: string) {
  return book.entries.filter((entry) => entry.userId === userId).slice().reverse();
}

export function grantBirthdays(book: LoyaltyBook, now = new Date()) {
  const reward = book.rewards.find((item) => item.trigger === 'BIRTHDAY' && item.active && item.pointsBonus > 0);
  if (!reward) return 0;
  const month = now.getUTCMonth() + 1;
  const day = now.getUTCDate();
  let granted = 0;
  for (const account of book.accounts.values()) {
    if (!account.birthDate) continue;
    const [year, birthMonth, birthDay] = account.birthDate.split('-').map(Number);
    if (birthMonth !== month || birthDay !== day || !year) continue;
    const key = `birthday:${account.userId}:${now.getUTCFullYear()}`;
    if (book.entries.some((entry) => entry.idempotencyKey === key)) continue;
    adjust(book, account.userId, null, reward.pointsBonus, 'Birthday offer', now);
    const last = book.entries[book.entries.length - 1];
    if (last) last.idempotencyKey = key;
    granted += 1;
  }
  return granted;
}

export function evaluateTiers(book: LoyaltyBook, now = new Date()) {
  for (const userId of [...book.accounts.keys()]) refreshTier(book, userId, now, 'Scheduled review');
}

export function report(book: LoyaltyBook, now = new Date()) {
  const sum = (type: Entry['type']) => book.entries.filter((entry) => entry.type === type).reduce((total, entry) => total + Math.abs(entry.points), 0);
  const day = now.toISOString().slice(0, 10);
  const todayRedeems = book.entries.filter((entry) => entry.type === 'REDEEM' && entry.createdAt.slice(0, 10) === day);
  const adjustmentsToday = book.adjustments.filter((item) => item.createdAt.slice(0, 10) === day);
  const repeats = new Map<string, number>();
  for (const item of adjustmentsToday) repeats.set(item.userId, (repeats.get(item.userId) ?? 0) + 1);
  return {
    issued: sum('EARN') + sum('ADJUST'),
    redeemed: sum('REDEEM'),
    expired: sum('EXPIRE'),
    outstanding: [...book.accounts.values()].reduce((total, account) => total + account.availablePoints, 0),
    pending: [...book.accounts.values()].reduce((total, account) => total + account.pendingPoints, 0),
    exceptions: [
      ...book.entries.filter((entry) => entry.unrecoveredPoints > 0).map((entry) => ({ kind: 'UNRECOVERED', userId: entry.userId, points: entry.unrecoveredPoints })),
      ...todayRedeems.filter((entry) => Math.abs(entry.points) > book.program.redemptionDailyThreshold).map((entry) => ({ kind: 'LARGE_REDEMPTION', userId: entry.userId, points: Math.abs(entry.points) })),
      ...[...repeats.entries()].filter(([, count]) => count > 3).map(([userId, count]) => ({ kind: 'REPEATED_ADJUSTMENT', userId, points: count })),
    ],
  };
}
