import { describe, expect, it } from 'vitest';
import { releaseRedeemedSql } from '../src/application/offers';
import {
  countedUses,
  discountAmount,
  applyStoredLoyalty,
  needsPriceConfirm,
  withinRescheduleCutoff,
  priceOrder,
  rejectReason,
  rupeesToPaise,
  usageAllows,
  type OfferContext,
  type OfferDefinition,
  type PriceLine,
} from '../src/domain/offers';

const rs = (rupees: number) => rupeesToPaise(rupees);

function offer(overrides: Partial<OfferDefinition> = {}): OfferDefinition {
  return {
    id: 'c1000000-0000-4000-8000-000000000001',
    code: 'WEEK10',
    name: 'Weekday 10%',
    description: '',
    visibility: 'PRIVATE',
    discountType: 'PERCENT',
    target: 'ORDER',
    discountValue: 10,
    minSubtotalCents: 0,
    maxDiscountCents: null,
    startsOn: '2026-01-01',
    endsOn: '2026-12-31',
    usageLimit: 10,
    perCustomerLimit: 1,
    bookingKinds: ['PARTY', 'MACHINE'],
    weekdayMode: 'ANY',
    firstBookingOnly: false,
    birthdayMonthOnly: false,
    tierCodes: [],
    stackWithPromotion: true,
    stackWithLoyalty: true,
    stackWithCoupon: true,
    active: true,
    archived: false,
    venueIds: [],
    packageCodes: [],
    addonIds: [],
    customerIds: [],
    priority: 10,
    offerKind: 'COUPON',
    ...overrides,
  };
}

function ctx(overrides: Partial<OfferContext> = {}): OfferContext {
  return {
    bookingKind: 'PARTY',
    venueId: 'v1',
    packageCode: 'LITE',
    serviceDate: '2026-06-15',
    weekday: 1,
    serviceMonth: 6,
    userId: 'u1',
    confirmedBookings: 0,
    tierCode: 'SILVER',
    birthMonth: 6,
    totalUses: 0,
    customerUses: 0,
    ...overrides,
  };
}

const lines = (packageRupees: number, addons: Array<[string, number]> = []): PriceLine[] => [
  { kind: 'PACKAGE', id: 'LITE', amountCents: rs(packageRupees) },
  ...addons.map(([id, rupees]) => ({ kind: 'ADDON' as const, id, amountCents: rs(rupees) })),
];

describe('rupee offer calculator', () => {
  it('floors a percent so the discount is never rounded up', () => {
    const priced = priceOrder({
      lines: lines(4990),
      promotions: [],
      coupon: offer(),
      contextFor: () => ctx(),
    });
    expect(priced.subtotalCents).toBe(rs(4990));
    expect(priced.couponDiscountCents).toBe(rs(499));
    expect(priced.payableCents).toBe(rs(4491));
  });

  it('keeps points when the new total can support them and releases them when it cannot', () => {
    expect(applyStoredLoyalty({ payableBeforeLoyalty: 50000, loyaltyDiscountCents: 1000, loyaltyPoints: 100, stackWithLoyalty: true })).toMatchObject({ payableCents: 49000, released: false });
    expect(applyStoredLoyalty({ payableBeforeLoyalty: 500, loyaltyDiscountCents: 1000, loyaltyPoints: 100, stackWithLoyalty: true }).released).toBe(true);
    expect(applyStoredLoyalty({ payableBeforeLoyalty: 50000, loyaltyDiscountCents: 1000, loyaltyPoints: 100, stackWithLoyalty: false }).released).toBe(true);
  });

  it('lets staff reschedule inside the cutoff and stops a customer', () => {
    const start = new Date(Date.now() + 60 * 60_000).toISOString();
    expect(withinRescheduleCutoff(start, new Date(), 24, false)).toBe(false);
    expect(withinRescheduleCutoff(start, new Date(), 24, true)).toBe(true);
    expect(withinRescheduleCutoff(new Date(Date.now() + 48 * 60 * 60_000).toISOString(), new Date(), 24, false)).toBe(true);
  });

  it('rejects an expired, inactive, over-limit, or below-minimum code', () => {
    expect(rejectReason(offer({ endsOn: '2026-06-01' }), ctx(), lines(100))?.message).toBe('This code is valid from 1 Jan 2026 to 1 Jun 2026.');
    expect(rejectReason(offer({ active: false }), ctx(), lines(100))?.code).toBe('COUPON_INACTIVE');
    expect(rejectReason(offer({ usageLimit: 2 }), ctx({ totalUses: 2 }), lines(100))?.code).toBe('COUPON_LIMIT');
    expect(rejectReason(offer({ perCustomerLimit: 1 }), ctx({ customerUses: 1 }), lines(100))?.code).toBe('COUPON_CUSTOMER_LIMIT');
    expect(rejectReason(offer({ minSubtotalCents: rs(5000) }), ctx(), lines(4990))?.code).toBe('COUPON_MINIMUM');
  });

  it('does not count a released use', () => {
    expect(countedUses([
      { status: 'RESERVED' },
      { status: 'REDEEMED' },
      { status: 'RELEASED' },
    ])).toBe(2);
    expect(usageAllows(2, countedUses([{ status: 'RELEASED' }, { status: 'RELEASED' }]))).toBe(true);
    expect(usageAllows(1, 1)).toBe(false);
  });

  it('rejects the wrong venue, package, or booking kind', () => {
    expect(rejectReason(offer({ venueIds: ['other'] }), ctx(), lines(100))?.code).toBe('COUPON_VENUE');
    expect(rejectReason(offer({ packageCodes: ['PREMIUM'], target: 'PACKAGE' }), ctx(), lines(100))?.code).toBe('COUPON_PACKAGE');
    expect(rejectReason(offer({ bookingKinds: ['MACHINE'] }), ctx(), lines(100))?.code).toBe('COUPON_KIND');
  });

  it('discounts every add-on when none are selected on the offer, and only the listed ones otherwise', () => {
    const food = lines(1000, [['food', 200], ['decor', 100], ['games', 50]]);
    const allAddons = offer({ target: 'ADDON', addonIds: [], discountValue: 20 });
    expect(discountAmount(allAddons, food)).toBe(rs(70));
    const selected = offer({ target: 'ADDON', addonIds: ['food', 'decor'], discountValue: 20 });
    expect(discountAmount(selected, food)).toBe(rs(60));
    expect(rejectReason(offer({ target: 'ADDON', addonIds: ['cake'] }), ctx(), food)?.code).toBe('COUPON_ADDON');
  });

  it('skips an ineligible promotion and keeps the higher-priority eligible one', () => {
    const weekend = offer({
      id: 'p1',
      offerKind: 'PROMOTION',
      code: null,
      name: 'Weekend',
      visibility: 'PUBLIC',
      weekdayMode: 'WEEKEND',
      priority: 1,
      discountValue: 50,
    });
    const weekday = offer({
      id: 'p2',
      offerKind: 'PROMOTION',
      code: null,
      name: 'Weekday',
      visibility: 'PUBLIC',
      weekdayMode: 'WEEKDAY',
      priority: 2,
      discountValue: 10,
    });
    const biggerLater = offer({
      id: 'p3',
      offerKind: 'PROMOTION',
      code: null,
      name: 'Bigger',
      visibility: 'PUBLIC',
      priority: 2,
      discountValue: 15,
    });
    const priced = priceOrder({
      lines: lines(1000),
      promotions: [weekend, weekday, biggerLater],
      coupon: null,
      contextFor: () => ctx({ weekday: 1 }),
    });
    expect(priced.promotion?.name).toBe('Bigger');
    expect(priced.promotionDiscountCents).toBe(rs(150));
    expect(priced.publicOffers.map((item) => item.name).sort()).toEqual(['Bigger', 'Weekday']);
  });

  it('applies one promotion before the coupon and leaves at least one paise to pay', () => {
    const promo = offer({
      id: 'p1',
      offerKind: 'PROMOTION',
      code: null,
      name: 'Half',
      visibility: 'PUBLIC',
      discountValue: 50,
      priority: 1,
    });
    const priced = priceOrder({
      lines: lines(10),
      promotions: [promo],
      coupon: offer({ discountType: 'FIXED', discountValue: rs(100) }),
      contextFor: () => ctx(),
    });
    expect(priced.payableCents).toBe(1);
    expect(priced.promotionDiscountCents + priced.couponDiscountCents).toBe(rs(10) - 1);
  });

  it('lets the second customer fail once the last use is reserved', () => {
    const slot = { used: 0, limit: 1 };
    const take = () => {
      if (!usageAllows(slot.limit, slot.used)) throw new Error('COUPON_LIMIT');
      slot.used += 1;
    };
    take();
    expect(() => take()).toThrow('COUPON_LIMIT');
  });

  it('restores a redeemed use without moving the coupon end date', () => {
    expect(releaseRedeemedSql).toContain("status='REDEEMED'");
    expect(releaseRedeemedSql).not.toMatch(/ends_on|ends_at/);
  });

  it('asks for confirmation only when the new price is higher', () => {
    expect(needsPriceConfirm(rs(100), rs(120))).toBe(true);
    expect(needsPriceConfirm(rs(120), rs(100))).toBe(false);
    expect(needsPriceConfirm(rs(100), rs(100))).toBe(false);
  });
});
