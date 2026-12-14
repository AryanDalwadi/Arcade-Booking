import { describe, expect, it } from 'vitest';
import { calendarDate } from '../src/domain/calc';
import { LoyaltyBook, LoyaltyError, adjust, adjustEarn, attachRedemption, award, captureRedemption, evaluateTiers, expireLots, grantBirthdays, placeHold, preview, releaseRedemption, reverseRefund } from '../src/domain/engine';

const userId = 'b1000000-0000-4000-8000-000000000001';
const otherId = 'b1000000-0000-4000-8000-000000000002';
const bookingId = 'b1000000-0000-4000-8000-000000000010';
const holdId = 'b1000000-0000-4000-8000-000000000020';
const now = new Date('2026-06-15T00:00:00.000Z');

function spend(cents: number) {
  return { packageCents: cents, addonCents: 0, packageCode: 'LITE', bookingKind: 'PARTY' as const };
}

describe('loyalty ledger', () => {
  it('awards points once for a confirmed payment and ignores a duplicate event', () => {
    const book = new LoyaltyBook();
    const first = award(book, { bookingId, userId, amountCents: 100000, ...spend(100000) }, now);
    const second = award(book, { bookingId, userId, amountCents: 100000, ...spend(100000) }, now);
    expect(first?.points).toBe(50);
    expect(second?.id).toBe(first?.id);
    expect(book.account(userId).availablePoints).toBe(50);
    expect(award(book, { bookingId: 'b1000000-0000-4000-8000-000000000099', userId, amountCents: 0, packageCents: 0, addonCents: 0 }, now)).toBeNull();
  });

  it('adds only the extra points when a reschedule raises the earn base', () => {
    const book = new LoyaltyBook();
    award(book, { bookingId, userId, amountCents: 100000, ...spend(100000) }, now);
    const extra = adjustEarn(book, { bookingId, userId, packageCents: 200000, addonCents: 0, offerDiscountCents: 0 }, now);
    expect(extra?.points).toBe(50);
    expect(book.account(userId).availablePoints).toBe(100);
    expect(adjustEarn(book, { bookingId, userId, packageCents: 200000, addonCents: 0, offerDiscountCents: 0 }, now)?.id).toBe(extra?.id);
  });

  it('earns on the amount after a coupon and before points are redeemed', () => {
    const book = new LoyaltyBook();
    const earned = award(book, {
      bookingId,
      userId,
      amountCents: 130000,
      packageCents: 200000,
      addonCents: 0,
      loyaltyDiscountCents: 20000,
      offerDiscountCents: 50000,
    }, now);
    expect(earned?.points).toBe(75);
  });

  it('reverses a full refund and a matching fraction of a partial refund', () => {
    const book = new LoyaltyBook();
    award(book, { bookingId, userId, amountCents: 100000, ...spend(100000) }, now);
    const full = reverseRefund(book, { refundId: 'b1000000-0000-4000-8000-000000000031', bookingId, amountCents: 100000, cashPaidCents: 100000 }, now);
    expect(full?.points).toBe(-50);
    expect(book.account(userId).availablePoints).toBe(0);
    const secondBooking = 'b1000000-0000-4000-8000-000000000011';
    award(book, { bookingId: secondBooking, userId, amountCents: 100000, ...spend(100000) }, now);
    reverseRefund(book, { refundId: 'b1000000-0000-4000-8000-000000000032', bookingId: secondBooking, amountCents: 40000, cashPaidCents: 100000 }, now);
    expect(book.account(userId).availablePoints).toBe(30);
  });

  it('restores captured points on refund and releases a hold without reversing earn on cancel', () => {
    const book = new LoyaltyBook();
    award(book, { bookingId, userId, amountCents: 200000, ...spend(200000) }, now);
    const held = placeHold(book, userId, { ...spend(200000), redeemPoints: 100, holdId, holdExpiresAt: '2026-06-15T01:00:00.000Z' }, now);
    expect(held?.discountCents).toBe(1000);
    attachRedemption(book, holdId, bookingId, userId);
    captureRedemption(book, held!.id, now);
    expect(book.account(userId).availablePoints).toBe(0);
    reverseRefund(book, { refundId: 'b1000000-0000-4000-8000-000000000033', bookingId, amountCents: 199000, cashPaidCents: 199000 }, now);
    expect(book.account(userId).availablePoints).toBe(100);
    expect(book.entries.some((entry) => entry.unrecoveredPoints === 100)).toBe(true);

    const fresh = new LoyaltyBook();
    award(fresh, { bookingId, userId, amountCents: 200000, ...spend(200000) }, now);
    const open = placeHold(fresh, userId, { ...spend(200000), redeemPoints: 100, holdId, holdExpiresAt: '2026-06-15T01:00:00.000Z' }, now);
    releaseRedemption(fresh, open!.id, now);
    expect(fresh.account(userId).availablePoints).toBe(100);
    expect(fresh.entries.some((entry) => entry.type === 'REVERSAL')).toBe(false);
  });

  it('expires only lots whose date has passed', () => {
    const book = new LoyaltyBook();
    award(book, { bookingId, userId, amountCents: 100000, ...spend(100000) }, now);
    const lot = book.lots[0];
    expect(lot).toBeTruthy();
    if (!lot) return;
    lot.expiresAt = '2026-06-14T00:00:00.000Z';
    expect(expireLots(book, userId, now)).toBe(50);
    expect(book.account(userId).availablePoints).toBe(0);
    expect(expireLots(book, userId, now)).toBe(0);
  });

  it('stops a second redemption from spending the same points', async () => {
    const book = new LoyaltyBook();
    award(book, { bookingId, userId, amountCents: 200000, ...spend(200000) }, now);
    let chain: Promise<unknown> = Promise.resolve();
    const locked = <T>(work: () => T) => {
      const run = chain.then(work, work);
      chain = run.then(() => undefined, () => undefined);
      return run;
    };
    const firstHold = 'b1000000-0000-4000-8000-000000000021';
    const secondHold = 'b1000000-0000-4000-8000-000000000022';
    const [first, second] = await Promise.all([
      locked(() => placeHold(book, userId, { ...spend(200000), redeemPoints: 100, holdId: firstHold, holdExpiresAt: '2026-06-15T01:00:00.000Z' }, now)),
      locked(() => {
        try {
          return placeHold(book, userId, { ...spend(200000), redeemPoints: 100, holdId: secondHold, holdExpiresAt: '2026-06-15T01:00:00.000Z' }, now);
        } catch (error) {
          return error;
        }
      }),
    ]);
    expect(first && !(first instanceof Error)).toBe(true);
    expect(second).toBeInstanceOf(LoyaltyError);
    expect(book.account(userId).availablePoints).toBe(0);
  });

  it('upgrades to Gold and downgrades after the grace window', () => {
    const book = new LoyaltyBook();
    const gold = book.tiers.find((tier) => tier.code === 'GOLD');
    if (!gold) throw new Error('missing gold');
    gold.minSpendCents = 10000;
    gold.minBookings = 1;
    award(book, { bookingId, userId, amountCents: 20000, ...spend(20000) }, now);
    expect(book.tiers.find((tier) => tier.id === book.account(userId).tierId)?.code).toBe('GOLD');
    book.account(userId).tierExpiresAt = '2026-01-01T00:00:00.000Z';
    book.program.tierGraceDays = 0;
    book.entries = book.entries.filter((entry) => entry.type !== 'EARN');
    evaluateTiers(book, now);
    expect(book.tiers.find((tier) => tier.id === book.account(userId).tierId)?.code).toBe('SILVER');
  });

  it('rejects points with a coupon until stacking is allowed, then discounts the remainder', () => {
    const book = new LoyaltyBook();
    award(book, { bookingId, userId, amountCents: 200000, ...spend(200000) }, now);
    expect(() => preview(book, userId, { ...spend(20000), redeemPoints: 100, couponCents: 1000 }, now)).toThrow(LoyaltyError);
    book.program.allowWithCoupons = true;
    const priced = preview(book, userId, { ...spend(20000), redeemPoints: 100, couponCents: 10000 }, now);
    expect(priced).toEqual({ points: 100, discountCents: 1000, cashCents: 9000 });
  });

  it('records an adjustment and refuses a negative balance', () => {
    const book = new LoyaltyBook();
    const entry = adjust(book, userId, otherId, 25, 'Goodwill visit', now);
    expect(entry.type).toBe('ADJUST');
    expect(book.adjustments).toHaveLength(1);
    expect(book.adjustments[0]?.reason).toBe('Goodwill visit');
    expect(() => adjust(book, userId, otherId, -40, 'Too much', now)).toThrow(LoyaltyError);
    expect(book.account(userId).availablePoints).toBe(25);
  });

  it('grants the birthday offer once on the matching day', () => {
    const book = new LoyaltyBook();
    book.account(userId).birthDate = '2026-12-03';
    const day = new Date('2026-12-03T08:00:00.000Z');
    expect(grantBirthdays(book, day)).toBe(1);
    expect(grantBirthdays(book, day)).toBe(0);
    expect(book.account(userId).availablePoints).toBe(50);
    expect(book.adjustments[0]?.actorId).toBeNull();
    expect(book.entries.at(-1)?.idempotencyKey).toBe(`birthday:${userId}:2026`);
  });

  it('keeps a database date as a calendar day', () => {
    expect(calendarDate(new Date(2026, 11, 3))).toBe('2026-12-03');
    expect(calendarDate('2026-12-03')).toBe('2026-12-03');
    expect(calendarDate(null)).toBeNull();
  });
});
