export type DiscountType = 'PERCENT' | 'FIXED';
export type OfferTarget = 'ORDER' | 'PACKAGE' | 'ADDON';
export type WeekdayMode = 'ANY' | 'WEEKDAY' | 'WEEKEND';
export type BookingKind = 'PARTY' | 'MACHINE';

export type PriceLine = {
  kind: 'PACKAGE' | 'ADDON';
  id: string;
  amountCents: number;
};

export type OfferDefinition = {
  id: string;
  code: string | null;
  name: string;
  description: string;
  visibility: 'PUBLIC' | 'PRIVATE';
  discountType: DiscountType;
  target: OfferTarget;
  discountValue: number;
  minSubtotalCents: number;
  maxDiscountCents: number | null;
  startsOn: string;
  endsOn: string;
  usageLimit: number | null;
  perCustomerLimit: number;
  bookingKinds: BookingKind[];
  weekdayMode: WeekdayMode;
  firstBookingOnly: boolean;
  birthdayMonthOnly: boolean;
  tierCodes: string[];
  stackWithPromotion: boolean;
  stackWithLoyalty: boolean;
  stackWithCoupon: boolean;
  active: boolean;
  archived: boolean;
  venueIds: string[];
  packageCodes: string[];
  addonIds: string[];
  customerIds: string[];
  priority: number;
  offerKind: 'COUPON' | 'PROMOTION';
};

export type OfferContext = {
  bookingKind: BookingKind;
  venueId: string | null;
  packageCode: string | null;
  serviceDate: string;
  weekday: number;
  serviceMonth: number;
  userId: string | null;
  confirmedBookings: number;
  tierCode: string | null;
  birthMonth: number | null;
  totalUses: number;
  customerUses: number;
};

export class OfferError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = 'OfferError';
  }
}

export function rupeesToPaise(rupees: number) {
  return Math.round(rupees * 100);
}

export function usageAllows(limit: number | null, counted: number) {
  return limit == null || counted < limit;
}

export function countedUses(rows: Array<{ status: string }>) {
  return rows.filter((row) => row.status === 'RESERVED' || row.status === 'REDEEMED').length;
}

export function needsPriceConfirm(currentCents: number, nextCents: number) {
  return nextCents > currentCents;
}

const offerMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function offerWindowMessage(startsOn: string, endsOn: string) {
  return `This code is valid from ${formatOfferDate(startsOn)} to ${formatOfferDate(endsOn)}.`;
}

function formatOfferDate(iso: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!match) return iso;
  return `${Number(match[3])} ${offerMonths[Number(match[2]) - 1] ?? match[2]} ${match[1]}`;
}

export function applyStoredLoyalty(input: {
  payableBeforeLoyalty: number;
  loyaltyDiscountCents: number;
  loyaltyPoints: number;
  stackWithLoyalty: boolean;
}) {
  const hadPoints = input.loyaltyPoints > 0 && input.loyaltyDiscountCents > 0;
  const fits = input.stackWithLoyalty && input.payableBeforeLoyalty - input.loyaltyDiscountCents >= 1;
  if (!hadPoints || !fits) {
    return {
      payableCents: input.payableBeforeLoyalty,
      loyaltyDiscountCents: 0,
      loyaltyPoints: 0,
      released: hadPoints,
    };
  }
  return {
    payableCents: input.payableBeforeLoyalty - input.loyaltyDiscountCents,
    loyaltyDiscountCents: input.loyaltyDiscountCents,
    loyaltyPoints: input.loyaltyPoints,
    released: false,
  };
}

export function withinRescheduleCutoff(startAt: string, now: Date, cutoffHours: number, staff: boolean) {
  if (staff) return true;
  const start = Date.parse(startAt);
  return Number.isFinite(start) && start - now.getTime() >= cutoffHours * 3_600_000;
}

export function venueCalendar(iso: string, timeZone = 'Asia/Kolkata') {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
  }).formatToParts(new Date(iso));
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const month = read('month');
  const day = read('day');
  const year = read('year');
  return {
    date: `${year}-${month}-${day}`,
    weekday: weekdays.indexOf(read('weekday')),
    month: Number(month),
  };
}

export function rejectReason(offer: OfferDefinition, ctx: OfferContext, lines: PriceLine[]): { code: string; message: string } | null {
  if (offer.archived || !offer.active) return { code: 'COUPON_INACTIVE', message: 'That code is not active' };
  if (ctx.serviceDate < offer.startsOn || ctx.serviceDate > offer.endsOn) {
    return { code: 'COUPON_EXPIRED', message: offerWindowMessage(offer.startsOn, offer.endsOn) };
  }
  if (!offer.bookingKinds.includes(ctx.bookingKind)) {
    return { code: 'COUPON_KIND', message: 'That code does not apply to this booking' };
  }
  if (offer.venueIds.length > 0 && (!ctx.venueId || !offer.venueIds.includes(ctx.venueId))) {
    return { code: 'COUPON_VENUE', message: 'That code does not apply at this venue' };
  }
  if (offer.packageCodes.length > 0 && offer.target !== 'ADDON' && (!ctx.packageCode || !offer.packageCodes.includes(ctx.packageCode))) {
    return { code: 'COUPON_PACKAGE', message: 'That code does not apply to this package' };
  }
  if (offer.customerIds.length > 0 && (!ctx.userId || !offer.customerIds.includes(ctx.userId))) {
    return { code: 'COUPON_CUSTOMER_LIMIT', message: 'That code is not available for this account' };
  }
  if (offer.weekdayMode === 'WEEKDAY' && (ctx.weekday === 0 || ctx.weekday === 6)) {
    return { code: 'COUPON_KIND', message: 'That code is only valid on weekdays' };
  }
  if (offer.weekdayMode === 'WEEKEND' && ctx.weekday !== 0 && ctx.weekday !== 6) {
    return { code: 'COUPON_KIND', message: 'That code is only valid on weekends' };
  }
  if (offer.firstBookingOnly && (!ctx.userId || ctx.confirmedBookings > 0)) {
    return { code: 'COUPON_CUSTOMER_LIMIT', message: 'That code is only for a first booking' };
  }
  if (offer.birthdayMonthOnly && (!ctx.userId || ctx.birthMonth == null || ctx.birthMonth !== ctx.serviceMonth)) {
    return { code: 'COUPON_KIND', message: 'That code is only valid in the birthday month' };
  }
  if (offer.tierCodes.length > 0 && (!ctx.tierCode || !offer.tierCodes.includes(ctx.tierCode))) {
    return { code: 'COUPON_KIND', message: 'That code is not available for this membership' };
  }
  const subtotal = lines.reduce((sum, line) => sum + line.amountCents, 0);
  if (subtotal < offer.minSubtotalCents) {
    return { code: 'COUPON_MINIMUM', message: 'The order is below the minimum for this code' };
  }
  if (offer.target === 'ADDON' && offer.addonIds.length > 0 && !lines.some((line) => line.kind === 'ADDON' && offer.addonIds.includes(line.id))) {
    return { code: 'COUPON_ADDON', message: 'That code does not apply to the selected add-ons' };
  }
  if (discountAmount(offer, lines) <= 0) {
    return offer.target === 'ADDON'
      ? { code: 'COUPON_ADDON', message: 'That code does not apply to the selected add-ons' }
      : { code: 'COUPON_PACKAGE', message: 'That code does not apply to this package' };
  }
  if (!usageAllows(offer.usageLimit, ctx.totalUses)) {
    return { code: 'COUPON_LIMIT', message: 'That code has been used up' };
  }
  if (ctx.userId && !usageAllows(offer.perCustomerLimit, ctx.customerUses)) {
    return { code: 'COUPON_CUSTOMER_LIMIT', message: 'That code has already been used on this account' };
  }
  return null;
}

export function discountAmount(offer: OfferDefinition, lines: PriceLine[]) {
  const eligible = eligibleCents(offer, lines);
  if (eligible <= 0) return 0;
  const raw = offer.discountType === 'PERCENT'
    ? Math.floor((eligible * offer.discountValue) / 100)
    : offer.discountValue;
  const capped = offer.maxDiscountCents == null ? raw : Math.min(raw, offer.maxDiscountCents);
  return Math.max(0, Math.min(capped, eligible));
}

export function priceOrder(input: {
  lines: PriceLine[];
  promotions: OfferDefinition[];
  coupon: OfferDefinition | null;
  contextFor: (offer: OfferDefinition) => OfferContext;
}) {
  const subtotal = input.lines.reduce((sum, line) => sum + line.amountCents, 0);
  const couponBlocksPromotion = Boolean(input.coupon && !input.coupon.stackWithPromotion);
  const ranked = input.promotions
    .filter((offer) => offer.offerKind === 'PROMOTION')
    .filter((offer) => !couponBlocksPromotion)
    .filter((offer) => !input.coupon || offer.stackWithCoupon)
    .map((offer) => ({ offer, reason: rejectReason(offer, input.contextFor(offer), input.lines) }))
    .filter((item) => item.reason == null)
    .map((item) => ({ ...item, discountCents: discountAmount(item.offer, input.lines) }))
    .filter((item) => item.discountCents > 0)
    .sort((left, right) => left.offer.priority - right.offer.priority || right.discountCents - left.discountCents);
  const winner = ranked[0] ?? null;
  const afterPromotion = winner ? reduceLines(input.lines, winner.offer, winner.discountCents) : input.lines;
  let couponDiscount = 0;
  let appliedCoupon: OfferDefinition | null = null;
  if (input.coupon) {
    const reason = rejectReason(input.coupon, input.contextFor(input.coupon), afterPromotion);
    if (reason) throw new OfferError(422, reason.code, reason.message);
    couponDiscount = discountAmount(input.coupon, afterPromotion);
    if (couponDiscount <= 0) throw new OfferError(422, 'COUPON_PACKAGE', 'That code does not apply to this booking');
    appliedCoupon = input.coupon;
  }
  let promotionDiscount = winner?.discountCents ?? 0;
  let payable = subtotal - promotionDiscount - couponDiscount;
  if (subtotal > 0 && payable < 1) {
    const overflow = 1 - payable;
    const fromCoupon = Math.min(couponDiscount, overflow);
    couponDiscount -= fromCoupon;
    promotionDiscount = Math.max(0, promotionDiscount - (overflow - fromCoupon));
    payable = subtotal - promotionDiscount - couponDiscount;
  }
  if (subtotal <= 0) payable = 0;
  const stackWithLoyalty = (winner ? winner.offer.stackWithLoyalty : true) && (appliedCoupon ? appliedCoupon.stackWithLoyalty : true);
  const publicOffers = input.promotions
    .filter((offer) => offer.visibility === 'PUBLIC' && offer.offerKind === 'PROMOTION')
    .filter((offer) => rejectReason(offer, input.contextFor(offer), input.lines) == null)
    .map((offer) => ({ id: offer.id, name: offer.name, discountCents: discountAmount(offer, input.lines) }));
  return {
    subtotalCents: subtotal,
    promotionDiscountCents: promotionDiscount,
    couponDiscountCents: couponDiscount,
    payableCents: Math.max(0, payable),
    promotion: winner && promotionDiscount > 0 ? { id: winner.offer.id, name: winner.offer.name, discountCents: promotionDiscount } : null,
    coupon: appliedCoupon && couponDiscount > 0 ? { id: appliedCoupon.id, code: appliedCoupon.code ?? '', discountCents: couponDiscount } : null,
    stackWithLoyalty,
    publicOffers,
  };
}

function eligibleCents(offer: OfferDefinition, lines: PriceLine[]) {
  return lines.reduce((sum, line) => sum + (lineMatches(offer, line) ? line.amountCents : 0), 0);
}

function lineMatches(offer: OfferDefinition, line: PriceLine) {
  if (line.amountCents <= 0) return false;
  if (offer.target === 'PACKAGE') return line.kind === 'PACKAGE';
  if (offer.target === 'ADDON') {
    return line.kind === 'ADDON' && (offer.addonIds.length === 0 || offer.addonIds.includes(line.id));
  }
  if (line.kind === 'PACKAGE') return offer.packageCodes.length === 0 || offer.packageCodes.includes(line.id);
  return offer.addonIds.length === 0 || offer.addonIds.includes(line.id);
}

function reduceLines(lines: PriceLine[], offer: OfferDefinition, discount: number): PriceLine[] {
  const indexes = lines.map((line, index) => (lineMatches(offer, line) ? index : -1)).filter((index) => index >= 0);
  const eligible = indexes.reduce((sum, index) => sum + lines[index]!.amountCents, 0);
  let left = Math.min(discount, eligible);
  return lines.map((line, index) => {
    const position = indexes.indexOf(index);
    if (position < 0) return line;
    const share = position === indexes.length - 1
      ? left
      : Math.floor((line.amountCents * discount) / Math.max(1, eligible));
    const taken = Math.min(line.amountCents, share, left);
    left -= taken;
    return { ...line, amountCents: line.amountCents - taken };
  });
}
