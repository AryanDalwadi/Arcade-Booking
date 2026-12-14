import { Router, type Response } from 'express';
import { z } from 'zod';
import { requireAnyRole } from '@arcade/service-auth';
import type { LoyaltyClient } from '../adapters/loyalty';
import type { Postgres } from '../adapters/postgres';
import {
  OfferError,
  priceOrder,
  rejectReason,
  usageAllows,
  venueCalendar,
  type BookingKind,
  type OfferDefinition,
  type PriceLine,
} from '../domain/offers';

export { OfferError } from '../domain/offers';

type Sql = {
  query: (text: string, values?: readonly unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }>;
};

export type PricedBooking = {
  subtotalCents: number;
  promotionDiscountCents: number;
  couponDiscountCents: number;
  payableCents: number;
  promotion: { id: string; name: string; discountCents: number; usageLimit: number | null; perCustomerLimit: number } | null;
  coupon: { id: string; code: string; discountCents: number; usageLimit: number | null; perCustomerLimit: number } | null;
  stackWithLoyalty: boolean;
  publicOffers: Array<{ id: string; name: string; discountCents: number }>;
  couponMessage: string | null;
};

const money = z.number().nonnegative().max(1_000_000);
const draftSchema = z.object({
  code: z.string().trim().min(2).max(40).optional(),
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(400).default(''),
  visibility: z.enum(['PUBLIC', 'PRIVATE']).default('PRIVATE'),
  discountType: z.enum(['PERCENT', 'FIXED']),
  target: z.enum(['ORDER', 'PACKAGE', 'ADDON']),
  percent: z.number().int().min(1).max(100).optional(),
  discountRupees: money.optional(),
  minSubtotalRupees: money.default(0),
  maxDiscountRupees: money.nullable().optional(),
  startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  usageLimit: z.number().int().positive().nullable().optional(),
  perCustomerLimit: z.number().int().positive().max(10000).optional(),
  bookingKinds: z.array(z.enum(['PARTY', 'MACHINE'])).min(1).default(['PARTY', 'MACHINE']),
  weekdayMode: z.enum(['ANY', 'WEEKDAY', 'WEEKEND']).default('ANY'),
  firstBookingOnly: z.boolean().default(false),
  birthdayMonthOnly: z.boolean().default(false),
  tierCodes: z.array(z.string().trim().min(1).max(40)).default([]),
  stackWithPromotion: z.boolean().default(true),
  stackWithLoyalty: z.boolean().default(true),
  stackWithCoupon: z.boolean().default(true),
  active: z.boolean().default(true),
  venueIds: z.array(z.uuid()).default([]),
  packageCodes: z.array(z.string().trim().min(1).max(80)).default([]),
  addonIds: z.array(z.uuid()).default([]),
  customerIds: z.array(z.uuid()).default([]),
  priority: z.number().int().min(1).max(10000).default(100),
}).superRefine((value, context) => {
  if (value.endsOn < value.startsOn) context.addIssue({ code: 'custom', message: 'The end date is before the start date', path: ['endsOn'] });
  if (value.discountType === 'PERCENT' && value.percent == null) context.addIssue({ code: 'custom', message: 'Enter a percent', path: ['percent'] });
  if (value.discountType === 'FIXED' && !(value.discountRupees && value.discountRupees > 0)) {
    context.addIssue({ code: 'custom', message: 'Enter a rupee discount', path: ['discountRupees'] });
  }
});

export const releaseRedeemedSql = `UPDATE discount_redemptions
  SET status='RELEASED', released_at=now()
  WHERE booking_id=$1 AND status='REDEEMED'`;

export async function priceBooking(
  db: Sql,
  loyalty: Pick<LoyaltyClient, 'profile'> | undefined,
  input: {
    kind: BookingKind;
    venueId: string | null;
    packageCode: string | null;
    lines: PriceLine[];
    startAt: string;
    timeZone: string;
    userId: string | null;
    couponCode?: string | null;
    strictCoupon: boolean;
    lock?: boolean;
    exceptBookingId?: string | null;
  },
): Promise<PricedBooking> {
  const calendar = venueCalendar(input.startAt, input.timeZone);
  const code = input.couponCode?.trim().toUpperCase() || null;
  if (input.lock && code) await db.query('SELECT id FROM coupons WHERE code=$1 FOR UPDATE', [code]);
  if (input.lock) await db.query(`SELECT id FROM promotions WHERE archived_at IS NULL AND active FOR UPDATE`);
  const offers = await loadOffers(db);
  const coupon = code ? offers.find((offer) => offer.offerKind === 'COUPON' && offer.code === code) ?? null : null;
  if (code && !coupon && input.strictCoupon) throw new OfferError(422, 'COUPON_INACTIVE', 'That code is not valid');
  const profile = input.userId && loyalty ? await loyalty.profile(input.userId) : { tierCode: null, birthMonth: null };
  const confirmed = input.userId ? await confirmedBookings(db, input.userId, input.exceptBookingId) : 0;
  const uses = await useCounts(db, input.userId, input.exceptBookingId);
  const contextFor = (offer: OfferDefinition) => ({
    bookingKind: input.kind,
    venueId: input.venueId,
    packageCode: input.packageCode,
    serviceDate: calendar.date,
    weekday: calendar.weekday,
    serviceMonth: calendar.month,
    userId: input.userId,
    confirmedBookings: confirmed,
    tierCode: profile.tierCode,
    birthMonth: profile.birthMonth,
    totalUses: uses.total.get(offer.id) ?? 0,
    customerUses: uses.customer.get(offer.id) ?? 0,
  });
  let selected = coupon;
  let couponMessage: string | null = null;
  if (code && !coupon) couponMessage = 'That code is not valid';
  if (selected) {
    const reason = rejectReason(selected, contextFor(selected), input.lines);
    if (reason && input.strictCoupon) throw new OfferError(422, reason.code, reason.message);
    if (reason) {
      couponMessage = reason.message;
      selected = null;
    }
  }
  const priced = priceOrder({
    lines: input.lines,
    promotions: offers.filter((offer) => offer.offerKind === 'PROMOTION'),
    coupon: selected,
    contextFor,
  });
  const promotion = priced.promotion
    ? { ...priced.promotion, ...limits(offers, priced.promotion.id) }
    : null;
  const appliedCoupon = priced.coupon
    ? { ...priced.coupon, ...limits(offers, priced.coupon.id) }
    : null;
  return { ...priced, promotion, coupon: appliedCoupon, couponMessage };
}

export async function reserveOffers(
  db: Sql,
  priced: PricedBooking,
  meta: { userId: string | null; holdId: string | null; bookingId: string | null; expiresAt: string },
) {
  if (priced.promotion && priced.promotion.discountCents > 0) {
    await reserveOne(db, priced.promotion, 'promotion', meta);
  }
  if (priced.coupon && priced.coupon.discountCents > 0) {
    await reserveOne(db, priced.coupon, 'coupon', meta);
  }
}

export async function releaseOfferUses(db: Sql, filter: { holdId?: string; bookingId?: string; fromStatus: 'RESERVED' | 'REDEEMED' }) {
  if (filter.holdId) {
    await db.query(
      `UPDATE discount_redemptions SET status='RELEASED', released_at=now() WHERE hold_id=$1 AND status=$2`,
      [filter.holdId, filter.fromStatus],
    );
  }
  if (filter.bookingId) {
    const sql = filter.fromStatus === 'REDEEMED'
      ? releaseRedeemedSql
      : `UPDATE discount_redemptions SET status='RELEASED', released_at=now() WHERE booking_id=$1 AND status='RESERVED'`;
    await db.query(sql, [filter.bookingId]);
  }
}

export async function redeemOfferUses(db: Sql, bookingId: string) {
  await db.query(
    `UPDATE discount_redemptions SET status='REDEEMED', redeemed_at=now(), booking_id=$1
     WHERE booking_id=$1 AND status='RESERVED'`,
    [bookingId],
  );
}

export async function replaceConfirmedOffers(
  db: Sql,
  priced: PricedBooking,
  meta: { userId: string; bookingId: string },
) {
  const existing = await db.query(
    `SELECT id, coupon_id, promotion_id FROM discount_redemptions WHERE booking_id=$1 AND status='REDEEMED'`,
    [meta.bookingId],
  );
  let couponKept = false;
  let promotionKept = false;
  for (const row of existing.rows) {
    const couponId = row.coupon_id ? String(row.coupon_id) : '';
    const promotionId = row.promotion_id ? String(row.promotion_id) : '';
    if (couponId && priced.coupon && couponId === priced.coupon.id && !couponKept) {
      await db.query(`UPDATE discount_redemptions SET discount_cents=$2 WHERE id=$1`, [row.id, priced.coupon.discountCents]);
      couponKept = true;
      continue;
    }
    if (promotionId && priced.promotion && promotionId === priced.promotion.id && priced.promotion.discountCents > 0 && !promotionKept) {
      await db.query(`UPDATE discount_redemptions SET discount_cents=$2 WHERE id=$1`, [row.id, priced.promotion.discountCents]);
      promotionKept = true;
      continue;
    }
    await db.query(`UPDATE discount_redemptions SET status='RELEASED', released_at=now() WHERE id=$1 AND status='REDEEMED'`, [row.id]);
  }
  await reserveOffers(db, {
    ...priced,
    coupon: couponKept ? null : priced.coupon,
    promotion: promotionKept ? null : priced.promotion,
  }, {
    userId: meta.userId,
    holdId: null,
    bookingId: meta.bookingId,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });
  await redeemOfferUses(db, meta.bookingId);
}

export async function attachHoldOffers(db: Sql, holdId: string, bookingId: string, userId: string) {
  const open = await db.query(
    `SELECT id, coupon_id, promotion_id FROM discount_redemptions WHERE hold_id=$1 AND status='RESERVED'`,
    [holdId],
  );
  for (const row of open.rows) {
    const offerId = String(row.coupon_id ?? row.promotion_id ?? '');
    const table = row.coupon_id ? 'coupons' : 'promotions';
    if (!offerId) continue;
    await db.query(`SELECT id FROM ${table} WHERE id=$1 FOR UPDATE`, [offerId]);
    const limit = await db.query(`SELECT per_customer_limit FROM ${table} WHERE id=$1`, [offerId]);
    const perCustomer = Number((limit.rows[0] as { per_customer_limit?: number } | undefined)?.per_customer_limit ?? 1);
    const others = await db.query(
      `SELECT count(*)::int AS n FROM discount_redemptions
       WHERE status IN ('RESERVED','REDEEMED') AND user_id=$1 AND id<>$2
         AND (coupon_id=$3 OR promotion_id=$3)`,
      [userId, row.id, offerId],
    );
    const used = Number((others.rows[0] as { n?: number } | undefined)?.n ?? 0);
    if (!usageAllows(perCustomer, used)) {
      throw new OfferError(422, 'COUPON_CUSTOMER_LIMIT', 'That code has already been used on this account');
    }
  }
  await db.query(
    `UPDATE discount_redemptions SET booking_id=$2, user_id=COALESCE(user_id,$3) WHERE hold_id=$1 AND status='RESERVED'`,
    [holdId, bookingId, userId],
  );
}

export function offerAdminRouter(db: Postgres) {
  const router = Router();
  const staff = requireAnyRole('ADMIN', 'STAFF');
  const admin = requireAnyRole('ADMIN');
  router.get('/offers', async (req, res) => {
    const date = typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : venueCalendar(new Date().toISOString()).date;
    const rows = await db.query(
      `SELECT id, name, description, discount_type, discount_value, target
       FROM promotions
       WHERE visibility='PUBLIC' AND active AND archived_at IS NULL AND starts_on <= $1::date AND ends_on >= $1::date
       ORDER BY priority, name`,
      [date],
    );
    res.json({ success: true, data: rows.rows.map(presentPublic) });
  });
  router.get('/offers/report', staff, async (_req, res) => {
    res.json({ success: true, data: await report(db) });
  });
  router.get('/coupons', staff, async (_req, res) => {
    res.json({ success: true, data: (await loadOffers(db)).filter((offer) => offer.offerKind === 'COUPON').map(presentOffer) });
  });
  router.post('/coupons', admin, async (req, res) => {
    const saved = await saveOffer(db, 'coupon', draftSchema.parse(req.body), null);
    res.status(201).json({ success: true, data: saved });
  });
  router.patch('/coupons/:id', admin, async (req, res) => {
    const saved = await saveOffer(db, 'coupon', draftSchema.parse(req.body), z.uuid().parse(req.params.id));
    res.json({ success: true, data: saved });
  });
  router.post('/coupons/:id/duplicate', admin, async (req, res) => {
    const code = z.object({ code: z.string().trim().min(2).max(40) }).parse(req.body).code.toUpperCase();
    const copy = await duplicateCoupon(db, z.uuid().parse(req.params.id), code);
    res.status(201).json({ success: true, data: copy });
  });
  router.post('/coupons/:id/archive', admin, async (req, res) => {
    await archive(db, 'coupons', z.uuid().parse(req.params.id));
    res.status(204).send();
  });
  router.get('/promotions', staff, async (_req, res) => {
    res.json({ success: true, data: (await loadOffers(db)).filter((offer) => offer.offerKind === 'PROMOTION').map(presentOffer) });
  });
  router.post('/promotions', admin, async (req, res) => {
    const saved = await saveOffer(db, 'promotion', draftSchema.parse(req.body), null);
    res.status(201).json({ success: true, data: saved });
  });
  router.patch('/promotions/:id', admin, async (req, res) => {
    const saved = await saveOffer(db, 'promotion', draftSchema.parse(req.body), z.uuid().parse(req.params.id));
    res.json({ success: true, data: saved });
  });
  router.post('/promotions/:id/archive', admin, async (req, res) => {
    await archive(db, 'promotions', z.uuid().parse(req.params.id));
    res.status(204).send();
  });
  return router;

  async function saveOffer(database: Postgres, kind: 'coupon' | 'promotion', draft: z.infer<typeof draftSchema>, id: string | null) {
    if (kind === 'coupon' && !draft.code) throw new OfferError(422, 'VALIDATION_ERROR', 'A coupon needs a code');
    if (kind === 'promotion' && !draft.name) throw new OfferError(422, 'VALIDATION_ERROR', 'A promotion needs a name');
    const value = draft.discountType === 'PERCENT' ? draft.percent! : Math.round(draft.discountRupees! * 100);
    const saved = await database.transaction(async (client) => {
      const row = kind === 'coupon'
        ? await upsertCoupon(client, draft, value, id)
        : await upsertPromotion(client, draft, value, id);
      const offerId = String(row.id);
      await replaceLinks(client, kind, offerId, draft);
      return offerId;
    });
    const offers = await loadOffers(database);
    return presentOffer(offers.find((offer) => offer.id === saved)!);
  }
}

async function reserveOne(
  db: Sql,
  offer: { id: string; discountCents: number; usageLimit: number | null; perCustomerLimit: number },
  kind: 'coupon' | 'promotion',
  meta: { userId: string | null; holdId: string | null; bookingId: string | null; expiresAt: string },
) {
  const table = kind === 'coupon' ? 'coupons' : 'promotions';
  const column = kind === 'coupon' ? 'coupon_id' : 'promotion_id';
  await db.query(`SELECT id FROM ${table} WHERE id=$1 FOR UPDATE`, [offer.id]);
  const total = await db.query(
    `SELECT count(*)::int AS n FROM discount_redemptions WHERE ${column}=$1 AND status IN ('RESERVED','REDEEMED')`,
    [offer.id],
  );
  if (!usageAllows(offer.usageLimit, numberAt(total.rows[0], 'n'))) {
    throw new OfferError(422, 'COUPON_LIMIT', 'That code has been used up');
  }
  if (meta.userId) {
    const mine = await db.query(
      `SELECT count(*)::int AS n FROM discount_redemptions WHERE ${column}=$1 AND user_id=$2 AND status IN ('RESERVED','REDEEMED')`,
      [offer.id, meta.userId],
    );
    if (!usageAllows(offer.perCustomerLimit, numberAt(mine.rows[0], 'n'))) {
      throw new OfferError(422, 'COUPON_CUSTOMER_LIMIT', 'That code has already been used on this account');
    }
  }
  await db.query(
    `INSERT INTO discount_redemptions(${column}, booking_id, hold_id, user_id, status, discount_cents, expires_at)
     VALUES($1,$2,$3,$4,'RESERVED',$5,$6)`,
    [offer.id, meta.bookingId, meta.holdId, meta.userId, offer.discountCents, meta.expiresAt],
  );
}

async function loadOffers(db: Sql): Promise<OfferDefinition[]> {
  const coupons = await db.query('SELECT * FROM coupons ORDER BY created_at DESC');
  const promotions = await db.query('SELECT * FROM promotions ORDER BY priority, created_at DESC');
  const links = {
    couponVenues: await grouped(db, 'coupon_venues', 'coupon_id', 'venue_id'),
    couponPackages: await grouped(db, 'coupon_packages', 'coupon_id', 'package_code'),
    couponAddons: await grouped(db, 'coupon_addons', 'coupon_id', 'addon_id'),
    couponCustomers: await grouped(db, 'coupon_customers', 'coupon_id', 'user_id'),
    promotionVenues: await grouped(db, 'promotion_venues', 'promotion_id', 'venue_id'),
    promotionPackages: await grouped(db, 'promotion_packages', 'promotion_id', 'package_code'),
    promotionAddons: await grouped(db, 'promotion_addons', 'promotion_id', 'addon_id'),
    promotionCustomers: await grouped(db, 'promotion_customers', 'promotion_id', 'user_id'),
  };
  return [
    ...coupons.rows.filter(isOfferRow).map((row) => mapOffer(row, 'COUPON', links)),
    ...promotions.rows.filter(isOfferRow).map((row) => mapOffer(row, 'PROMOTION', links)),
  ];
}

function isOfferRow(row: Record<string, unknown>) {
  return row.discount_type === 'PERCENT' || row.discount_type === 'FIXED';
}

async function grouped(db: Sql, table: string, idColumn: string, valueColumn: string) {
  const rows = await db.query(`SELECT ${idColumn} AS id, ${valueColumn} AS value FROM ${table}`);
  const map = new Map<string, string[]>();
  for (const row of rows.rows) {
    if (typeof row.id !== 'string' || typeof row.value !== 'string') continue;
    map.set(row.id, [...(map.get(row.id) ?? []), row.value]);
  }
  return map;
}

function mapOffer(row: Record<string, unknown>, offerKind: 'COUPON' | 'PROMOTION', links: Record<string, Map<string, string[]>>): OfferDefinition {
  const id = String(row.id);
  const prefix = offerKind === 'COUPON' ? 'coupon' : 'promotion';
  return {
    id,
    code: row.code ? String(row.code) : null,
    name: String(row.name ?? row.code ?? ''),
    description: String(row.description ?? ''),
    visibility: row.visibility === 'PUBLIC' ? 'PUBLIC' : 'PRIVATE',
    discountType: row.discount_type === 'FIXED' ? 'FIXED' : 'PERCENT',
    target: row.target === 'PACKAGE' || row.target === 'ADDON' ? row.target : 'ORDER',
    discountValue: Number(row.discount_value),
    minSubtotalCents: Number(row.min_subtotal_cents ?? 0),
    maxDiscountCents: row.max_discount_cents == null ? null : Number(row.max_discount_cents),
    startsOn: dateText(row.starts_on),
    endsOn: dateText(row.ends_on),
    usageLimit: row.usage_limit == null ? null : Number(row.usage_limit),
    perCustomerLimit: Number(row.per_customer_limit ?? 1),
    bookingKinds: textList(row.booking_kinds).filter((item): item is BookingKind => item === 'PARTY' || item === 'MACHINE'),
    weekdayMode: row.weekday_mode === 'WEEKDAY' || row.weekday_mode === 'WEEKEND' ? row.weekday_mode : 'ANY',
    firstBookingOnly: Boolean(row.first_booking_only),
    birthdayMonthOnly: Boolean(row.birthday_month_only),
    tierCodes: textList(row.tier_codes),
    stackWithPromotion: row.stack_with_promotion !== false,
    stackWithLoyalty: row.stack_with_loyalty !== false,
    stackWithCoupon: row.stack_with_coupon !== false,
    active: row.active !== false,
    archived: row.archived_at != null,
    venueIds: links[`${prefix}Venues`]?.get(id) ?? [],
    packageCodes: links[`${prefix}Packages`]?.get(id) ?? [],
    addonIds: links[`${prefix}Addons`]?.get(id) ?? [],
    customerIds: links[`${prefix}Customers`]?.get(id) ?? [],
    priority: Number(row.priority ?? 100),
    offerKind,
  };
}

async function useCounts(db: Sql, userId: string | null, exceptBookingId?: string | null) {
  const rows = await db.query(
    `SELECT COALESCE(coupon_id, promotion_id) AS offer_id, user_id
     FROM discount_redemptions
     WHERE status IN ('RESERVED','REDEEMED')
       AND ($1::uuid IS NULL OR booking_id IS DISTINCT FROM $1)`,
    [exceptBookingId ?? null],
  );
  const total = new Map<string, number>();
  const customer = new Map<string, number>();
  for (const row of rows.rows) {
    if (typeof row.offer_id !== 'string') continue;
    total.set(row.offer_id, (total.get(row.offer_id) ?? 0) + 1);
    if (userId && row.user_id === userId) customer.set(row.offer_id, (customer.get(row.offer_id) ?? 0) + 1);
  }
  return { total, customer };
}

async function confirmedBookings(db: Sql, userId: string, exceptBookingId?: string | null) {
  const rows = await db.query(
    `SELECT count(*)::int AS n FROM bookings
     WHERE user_id=$1 AND status IN ('CONFIRMED','COMPLETED')
       AND ($2::uuid IS NULL OR id <> $2)`,
    [userId, exceptBookingId ?? null],
  );
  return numberAt(rows.rows[0], 'n');
}

function limits(offers: OfferDefinition[], id: string) {
  const found = offers.find((offer) => offer.id === id);
  return { usageLimit: found?.usageLimit ?? null, perCustomerLimit: found?.perCustomerLimit ?? 1 };
}

function numberAt(row: Record<string, unknown> | undefined, key: string) {
  const value = row?.[key];
  return typeof value === 'number' ? value : Number(value ?? 0) || 0;
}

function dateText(value: unknown) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? '').slice(0, 10);
}

function textList(value: unknown) {
  return Array.isArray(value) ? value.map(String) : [];
}

function presentOffer(offer: OfferDefinition) {
  return {
    id: offer.id,
    code: offer.code,
    name: offer.name,
    description: offer.description,
    visibility: offer.visibility,
    discountType: offer.discountType,
    target: offer.target,
    percent: offer.discountType === 'PERCENT' ? offer.discountValue : null,
    discountRupees: offer.discountType === 'FIXED' ? offer.discountValue / 100 : null,
    minSubtotalRupees: offer.minSubtotalCents / 100,
    maxDiscountRupees: offer.maxDiscountCents == null ? null : offer.maxDiscountCents / 100,
    startsOn: offer.startsOn,
    endsOn: offer.endsOn,
    usageLimit: offer.usageLimit,
    perCustomerLimit: offer.perCustomerLimit,
    bookingKinds: offer.bookingKinds,
    weekdayMode: offer.weekdayMode,
    firstBookingOnly: offer.firstBookingOnly,
    birthdayMonthOnly: offer.birthdayMonthOnly,
    tierCodes: offer.tierCodes,
    stackWithPromotion: offer.stackWithPromotion,
    stackWithLoyalty: offer.stackWithLoyalty,
    stackWithCoupon: offer.stackWithCoupon,
    active: offer.active,
    archived: offer.archived,
    venueIds: offer.venueIds,
    packageCodes: offer.packageCodes,
    addonIds: offer.addonIds,
    customerIds: offer.customerIds,
    priority: offer.priority,
  };
}

function presentPublic(row: Record<string, unknown>) {
  const percent = row.discount_type === 'PERCENT';
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description ?? ''),
    discountType: percent ? 'PERCENT' : 'FIXED',
    percent: percent ? Number(row.discount_value) : null,
    discountRupees: percent ? null : Number(row.discount_value) / 100,
    target: String(row.target),
  };
}

async function upsertCoupon(client: Sql, draft: z.infer<typeof draftSchema>, value: number, id: string | null) {
  const fields = couponFields(draft, value);
  if (!id) {
    const inserted = await client.query(
      `INSERT INTO coupons(
         code, description, visibility, discount_type, target, discount_value, min_subtotal_cents, max_discount_cents,
         starts_on, ends_on, usage_limit, per_customer_limit, booking_kinds, weekday_mode, first_booking_only,
         birthday_month_only, tier_codes, stack_with_promotion, stack_with_loyalty, active
       ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20) RETURNING id`,
      fields,
    );
    return inserted.rows[0] as { id: string };
  }
  const updated = await client.query(
    `UPDATE coupons SET
       code=$1, description=$2, visibility=$3, discount_type=$4, target=$5, discount_value=$6, min_subtotal_cents=$7,
       max_discount_cents=$8, starts_on=$9, ends_on=$10, usage_limit=$11, per_customer_limit=$12, booking_kinds=$13,
       weekday_mode=$14, first_booking_only=$15, birthday_month_only=$16, tier_codes=$17, stack_with_promotion=$18,
       stack_with_loyalty=$19, active=$20
     WHERE id=$21 RETURNING id`,
    [...fields, id],
  );
  if (!updated.rows[0]) throw new OfferError(404, 'COUPON_INACTIVE', 'That coupon was not found');
  return updated.rows[0] as { id: string };
}

function couponFields(draft: z.infer<typeof draftSchema>, value: number) {
  return [
    draft.code!.trim().toUpperCase(),
    draft.description,
    draft.visibility,
    draft.discountType,
    draft.target,
    value,
    Math.round(draft.minSubtotalRupees * 100),
    draft.maxDiscountRupees == null ? null : Math.round(draft.maxDiscountRupees * 100),
    draft.startsOn,
    draft.endsOn,
    draft.usageLimit ?? null,
    draft.perCustomerLimit ?? 1,
    draft.bookingKinds,
    draft.weekdayMode,
    draft.firstBookingOnly,
    draft.birthdayMonthOnly,
    draft.tierCodes,
    draft.stackWithPromotion,
    draft.stackWithLoyalty,
    draft.active,
  ];
}

async function upsertPromotion(client: Sql, draft: z.infer<typeof draftSchema>, value: number, id: string | null) {
  const fields = [
    draft.name!.trim(),
    draft.description,
    draft.visibility,
    draft.discountType,
    draft.target,
    value,
    Math.round(draft.minSubtotalRupees * 100),
    draft.maxDiscountRupees == null ? null : Math.round(draft.maxDiscountRupees * 100),
    draft.startsOn,
    draft.endsOn,
    draft.usageLimit ?? null,
    draft.perCustomerLimit ?? 100,
    draft.bookingKinds,
    draft.weekdayMode,
    draft.firstBookingOnly,
    draft.birthdayMonthOnly,
    draft.tierCodes,
    draft.stackWithCoupon,
    draft.stackWithLoyalty,
    draft.priority,
    draft.active,
  ];
  if (!id) {
    const inserted = await client.query(
      `INSERT INTO promotions(
         name, description, visibility, discount_type, target, discount_value, min_subtotal_cents, max_discount_cents,
         starts_on, ends_on, usage_limit, per_customer_limit, booking_kinds, weekday_mode, first_booking_only,
         birthday_month_only, tier_codes, stack_with_coupon, stack_with_loyalty, priority, active
       ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) RETURNING id`,
      fields,
    );
    return inserted.rows[0] as { id: string };
  }
  const updated = await client.query(
    `UPDATE promotions SET
       name=$1, description=$2, visibility=$3, discount_type=$4, target=$5, discount_value=$6, min_subtotal_cents=$7,
       max_discount_cents=$8, starts_on=$9, ends_on=$10, usage_limit=$11, per_customer_limit=$12, booking_kinds=$13,
       weekday_mode=$14, first_booking_only=$15, birthday_month_only=$16, tier_codes=$17, stack_with_coupon=$18,
       stack_with_loyalty=$19, priority=$20, active=$21
     WHERE id=$22 RETURNING id`,
    [...fields, id],
  );
  if (!updated.rows[0]) throw new OfferError(404, 'COUPON_INACTIVE', 'That promotion was not found');
  return updated.rows[0] as { id: string };
}

async function replaceLinks(client: Sql, kind: 'coupon' | 'promotion', id: string, draft: z.infer<typeof draftSchema>) {
  const prefix = kind === 'coupon' ? 'coupon' : 'promotion';
  const idColumn = kind === 'coupon' ? 'coupon_id' : 'promotion_id';
  const sets: Array<[string, string, string[]]> = [
    [`${prefix}_venues`, 'venue_id', draft.venueIds],
    [`${prefix}_packages`, 'package_code', draft.packageCodes],
    [`${prefix}_addons`, 'addon_id', draft.addonIds],
    [`${prefix}_customers`, 'user_id', draft.customerIds],
  ];
  for (const [table, column, values] of sets) {
    await client.query(`DELETE FROM ${table} WHERE ${idColumn}=$1`, [id]);
    for (const value of values) {
      await client.query(`INSERT INTO ${table}(${idColumn}, ${column}) VALUES($1,$2)`, [id, value]);
    }
  }
}

async function duplicateCoupon(db: Postgres, id: string, code: string) {
  return db.transaction(async (client) => {
    const copied = await client.query(
      `INSERT INTO coupons(
         code, description, visibility, discount_type, target, discount_value, min_subtotal_cents, max_discount_cents,
         starts_on, ends_on, usage_limit, per_customer_limit, booking_kinds, weekday_mode, first_booking_only,
         birthday_month_only, tier_codes, stack_with_promotion, stack_with_loyalty, active
       )
       SELECT $2, description, visibility, discount_type, target, discount_value, min_subtotal_cents, max_discount_cents,
         starts_on, ends_on, usage_limit, per_customer_limit, booking_kinds, weekday_mode, first_booking_only,
         birthday_month_only, tier_codes, stack_with_promotion, stack_with_loyalty, false
       FROM coupons WHERE id=$1 RETURNING id`,
      [id, code],
    );
    const copyId = (copied.rows[0] as { id?: string } | undefined)?.id;
    if (!copyId) throw new OfferError(404, 'COUPON_INACTIVE', 'That coupon was not found');
    for (const [table, column] of [
      ['coupon_venues', 'venue_id'],
      ['coupon_packages', 'package_code'],
      ['coupon_addons', 'addon_id'],
      ['coupon_customers', 'user_id'],
    ] as const) {
      await client.query(
        `INSERT INTO ${table}(coupon_id, ${column}) SELECT $2, ${column} FROM ${table} WHERE coupon_id=$1`,
        [id, copyId],
      );
    }
    return { id: copyId, code, active: false };
  });
}

async function archive(db: Postgres, table: 'coupons' | 'promotions', id: string) {
  const updated = await db.query(
    `UPDATE ${table} SET archived_at=now(), active=false WHERE id=$1 RETURNING id`,
    [id],
  );
  if (!updated.rows[0]) throw new OfferError(404, 'COUPON_INACTIVE', 'That offer was not found');
}

async function report(db: Postgres) {
  const usage = `count(r.id) FILTER (WHERE r.status IN ('RESERVED','REDEEMED'))::int AS uses,
            COALESCE(sum(r.discount_cents) FILTER (WHERE r.status IN ('RESERVED','REDEEMED')), 0)::int AS discount_cents`;
  const coupons = await db.query(
    `SELECT c.id, c.code, c.active, c.archived_at, c.ends_on, c.usage_limit, ${usage}
     FROM coupons c
     LEFT JOIN discount_redemptions r ON r.coupon_id=c.id
     GROUP BY c.id
     ORDER BY c.code`,
  );
  const promotions = await db.query(
    `SELECT p.id, p.name, p.active, p.archived_at, p.ends_on, p.usage_limit, ${usage}
     FROM promotions p
     LEFT JOIN discount_redemptions r ON r.promotion_id=p.id
     GROUP BY p.id
     ORDER BY p.name`,
  );
  const paid = await db.query(
    `SELECT COALESCE(sum(b.amount_cents), 0)::int AS paid_cents
     FROM bookings b
     WHERE b.status IN ('CONFIRMED','COMPLETED')
       AND EXISTS (
         SELECT 1 FROM discount_redemptions r
         WHERE r.booking_id=b.id AND r.status='REDEEMED'
       )`,
  );
  const customers = await db.query(
    `SELECT user_id,
            count(*) FILTER (WHERE coupon_id IS NOT NULL)::int AS coupon_uses,
            count(*) FILTER (WHERE promotion_id IS NOT NULL)::int AS promotion_uses,
            COALESCE(sum(discount_cents) FILTER (WHERE coupon_id IS NOT NULL), 0)::int AS coupon_discount_cents,
            COALESCE(sum(discount_cents) FILTER (WHERE promotion_id IS NOT NULL), 0)::int AS promotion_discount_cents
     FROM discount_redemptions
     WHERE status IN ('RESERVED','REDEEMED') AND user_id IS NOT NULL
     GROUP BY user_id
     ORDER BY (COALESCE(sum(discount_cents), 0)) DESC`,
  );
  const today = venueCalendar(new Date().toISOString()).date;
  const couponRows = coupons.rows.map((row) => reportRow(row, 'code', today));
  const promotionRows = promotions.rows.map((row) => reportRow(row, 'name', today));
  return {
    coupons: couponRows,
    promotions: promotionRows,
    paidBookingRupees: Number((paid.rows[0] as { paid_cents?: number } | undefined)?.paid_cents ?? 0) / 100,
    unusedActive: couponRows.filter((row) => row.unused).map((row) => row.code),
    expired: couponRows.filter((row) => row.expired).map((row) => row.code),
    unusedActivePromotions: promotionRows.filter((row) => row.unused).map((row) => row.name),
    expiredPromotions: promotionRows.filter((row) => row.expired).map((row) => row.name),
    customers: customers.rows.map((row) => {
      const couponDiscountRupees = Number(row.coupon_discount_cents ?? 0) / 100;
      const promotionDiscountRupees = Number(row.promotion_discount_cents ?? 0) / 100;
      return {
        userId: String(row.user_id),
        couponUses: Number(row.coupon_uses ?? 0),
        promotionUses: Number(row.promotion_uses ?? 0),
        couponDiscountRupees,
        promotionDiscountRupees,
        discountRupees: couponDiscountRupees + promotionDiscountRupees,
      };
    }),
  };
}

function reportRow(row: Record<string, unknown>, label: 'code', today: string): {
  id: string; code: string; uses: number; discountRupees: number; active: boolean; expired: boolean; unused: boolean;
};
function reportRow(row: Record<string, unknown>, label: 'name', today: string): {
  id: string; name: string; uses: number; discountRupees: number; active: boolean; expired: boolean; unused: boolean;
};
function reportRow(row: Record<string, unknown>, label: 'code' | 'name', today: string) {
  const uses = Number(row.uses ?? 0);
  const active = row.active === true && row.archived_at == null;
  const expired = dateText(row.ends_on) < today;
  const shared = {
    id: String(row.id ?? ''),
    uses,
    discountRupees: Number(row.discount_cents ?? 0) / 100,
    active,
    expired,
    unused: active && !expired && (row.usage_limit == null || uses < Number(row.usage_limit)),
  };
  const text = String(row[label] ?? '');
  return label === 'code' ? { code: text, ...shared } : { name: text, ...shared };
}

export function sendOfferError(res: Response, error: unknown) {
  if (!(error instanceof OfferError)) return false;
  res.status(error.status).json({ success: false, message: error.message, code: error.code });
  return true;
}
