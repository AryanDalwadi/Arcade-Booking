import { randomUUID } from 'node:crypto';
import type { Request, Response, Router } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { bookingRescheduledEventSchema, eventTypes, packageCodeSchema, partyAddonSelectionSchema, partyStartClocks, type VenueAddonOffer } from '@arcade/contracts';
import { issueDocument, syncBookingDocuments } from './documents';
import type { DocumentSources } from './receiptSnapshot';
import { readAuthContext, requireAnyRole, requireAuth } from '@arcade/service-auth';
import type { Postgres } from '../adapters/postgres';
import type { PartyCatalog, QuoteProvider } from '../adapters/catalog';
import type { SlotAvailability } from '../adapters/inventory';
import { LoyaltyClient } from '../adapters/loyalty';
import { applyStoredLoyalty, withinRescheduleCutoff, type PriceLine } from '../domain/offers';
import { quoteAddons, type AddonOfferInput, type AddonSelection, type QuotedAddonLine } from './partyAddons';
import { reservedAddonQuantities, reservedChoiceQuantities } from './context';
import { priceBooking, replaceConfirmedOffers, sendOfferError } from './offers';
import { quoteBookingTax, saveBookingTax, sendTaxError } from './taxQuote';
import { readTaxSnapshot } from '../domain/tax';
import type { TaxSnapshot } from '@arcade/contracts';

type Deps = {
  db: Postgres;
  quotes: QuoteProvider;
  inventory: SlotAvailability;
  parties?: PartyCatalog;
  loyalty?: LoyaltyClient;
  paymentServiceUrl?: string;
  documentSources?: DocumentSources;
};

const startSchema = z.object({
  startAt: z.iso.datetime(),
  guestCount: z.number().int().min(1).max(500).optional(),
  packageCode: packageCodeSchema.optional(),
  addons: z.array(partyAddonSelectionSchema).max(30).optional(),
});

export function registerRescheduleRoutes(router: Router, deps: Deps) {
  router.get('/bookings/:id/reschedules', requireAuth, async (req, res) => {
    const auth = readAuthContext(req);
    const id = z.uuid().safeParse(req.params.id);
    if (!auth || !id.success) {
      res.status(400).json({ success: false, message: 'That booking was not found', code: 'VALIDATION_ERROR' });
      return;
    }
    const found = await deps.db.query('SELECT user_id, promotion_id FROM bookings WHERE id=$1', [id.data]);
    const booking = found.rows[0] as { user_id?: string; promotion_id?: string | null } | undefined;
    if (!booking) {
      res.status(404).json({ success: false, message: 'Booking not found', code: 'BOOKING_NOT_FOUND' });
      return;
    }
    const staff = auth.roles.has('ADMIN') || auth.roles.has('STAFF');
    if (!staff && booking.user_id !== auth.subject) {
      res.status(403).json({ success: false, message: 'You can only view your own booking', code: 'BOOKING_FORBIDDEN' });
      return;
    }
    const promotion = booking.promotion_id
      ? await deps.db.query('SELECT name FROM promotions WHERE id=$1', [booking.promotion_id])
      : { rows: [] };
    const history = await deps.db.query(
      `SELECT * FROM booking_reschedules WHERE booking_id=$1 ORDER BY created_at DESC`,
      [id.data],
    );
    res.json({
      success: true,
      data: {
        promotionName: promotion.rows[0] ? String((promotion.rows[0] as { name: string }).name) : null,
        changes: history.rows.map((row) => changeView(row as Record<string, unknown>)),
      },
    });
  });

  router.post('/bookings/:id/reschedule-preview', requireAuth, async (req, res) => {
    const built = await prepare(deps, req, res);
    if (!built) return;
    res.json({ success: true, data: built.preview });
  });

  router.post('/bookings/:id/reschedule', requireAuth, async (req, res) => {
    const built = await prepare(deps, req, res);
    if (!built) return;
    if (built.preview.sameSlot) {
      res.json({ success: true, data: { moved: false, paymentRequired: false, preview: built.preview } });
      return;
    }
    if (!built.preview.slotFree) {
      res.status(409).json({ success: false, message: 'That time was just taken', code: 'SLOT_UNAVAILABLE' });
      return;
    }
    if (built.preview.differenceCents > 0) {
      const order = await openDifference(deps, built);
      if (!order) {
        res.status(503).json({ success: false, message: 'The extra amount could not be taken for payment', code: 'PAYMENT_UNAVAILABLE' });
        return;
      }
      res.json({ success: true, data: { moved: false, paymentRequired: true, order, preview: built.preview } });
      return;
    }
    const machineHold = built.row.venue_id ? undefined : await reserveMachine(deps, built);
    if (!built.row.venue_id && !machineHold) {
      res.status(409).json({ success: false, message: 'That time was just taken', code: 'SLOT_UNAVAILABLE' });
      return;
    }
    try {
      const moved = await commitMove(deps, built, machineHold);
      res.json({ success: true, data: { moved: true, paymentRequired: false, refundCents: Math.max(0, -built.preview.differenceCents), preview: built.preview, booking: moved } });
    } catch (error) {
      if (machineHold && !inventoryCommitFailed(error)) {
        await deps.inventory.releaseReschedule?.(machineHold).catch(() => undefined);
      }
      if (priceChanged(error)) {
        res.status(409).json({ success: false, message: 'The price changed. Check it again before confirming.', code: 'RESCHEDULE_CHANGED' });
        return;
      }
      if (inventoryCommitFailed(error)) {
        res.status(503).json({ success: false, message: 'The visit moved, but the machine calendar is still catching up', code: 'INVENTORY_COMMIT' });
        return;
      }
      if (isOverlap(error)) {
        res.status(409).json({ success: false, message: 'That time was just taken', code: 'SLOT_UNAVAILABLE' });
        return;
      }
      if (sendOfferError(res, error)) return;
      throw error;
    }
  });

  router.post('/bookings/:id/reschedule/settle', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const body = z.object({ startAt: z.iso.datetime(), status: z.enum(['COMPLETED', 'FAILED']) }).parse(req.body);
    const bookingId = z.uuid().parse(req.params.id);
    if (body.status === 'FAILED') {
      await dropHold(deps, bookingId, body.startAt);
      res.json({ success: true, data: { moved: false } });
      return;
    }
    const hold = (await deps.db.query(
      `SELECT * FROM booking_reschedule_holds
       WHERE booking_id=$1 AND start_at=$2 AND status='OPEN' AND expires_at > now()`,
      [bookingId, body.startAt],
    )).rows[0];
    if (!hold) {
      const applied = (await deps.db.query(
        `SELECT id FROM booking_reschedule_holds
         WHERE booking_id=$1 AND start_at=$2 AND status='COMPLETED'
         LIMIT 1`,
        [bookingId, body.startAt],
      )).rows[0];
      if (applied) {
        await syncReceipts(deps, bookingId);
        res.json({ success: true, data: { moved: true, alreadyApplied: true } });
        return;
      }
      res.status(409).json({ success: false, message: 'That reschedule hold ran out', code: 'HOLD_EXPIRED' });
      return;
    }
    const savedQuote = hold.quote && typeof hold.quote === 'object'
      ? hold.quote as { guestCount?: number; packageCode?: string; addons?: AddonSelection[] }
      : undefined;
    const synthetic = {
      body: {
        startAt: body.startAt,
        ...(savedQuote?.guestCount ? { guestCount: savedQuote.guestCount } : {}),
        ...(savedQuote?.packageCode ? { packageCode: savedQuote.packageCode } : {}),
        ...(savedQuote?.addons ? { addons: savedQuote.addons } : {}),
      },
      params: { id: bookingId },
      header: () => 'ADMIN',
    } as unknown as Request;
    const built = await prepare(deps, synthetic, res, true);
    if (!built) return;
    const saved = hold.quote && typeof hold.quote === 'object'
      ? hold.quote as { customerEmail?: string; guestCount?: number; addons?: AddonSelection[] }
      : undefined;
    if (saved?.customerEmail) built.customerEmail = saved.customerEmail;
    if (built.preview.amountCents !== Number(hold.amount_cents) || !built.preview.slotFree) {
      await dropHold(deps, bookingId, body.startAt);
      res.status(409).json({ success: false, message: 'The price or slot changed before payment finished', code: 'RESCHEDULE_CHANGED' });
      return;
    }
    try {
      const moved = await commitMove(deps, built, String(hold.id));
      await syncReceipts(deps, bookingId);
      res.json({ success: true, data: { moved: true, booking: moved } });
    } catch (error) {
      if (!inventoryCommitFailed(error)) await dropHold(deps, bookingId, body.startAt);
      if (priceChanged(error)) {
        res.status(409).json({ success: false, message: 'The price changed before payment finished', code: 'RESCHEDULE_CHANGED' });
        return;
      }
      if (isOverlap(error)) {
        res.status(409).json({ success: false, message: 'That time was just taken', code: 'SLOT_UNAVAILABLE' });
        return;
      }
      if (inventoryCommitFailed(error)) {
        res.status(503).json({ success: false, message: 'The visit moved, but the machine calendar is still catching up', code: 'INVENTORY_COMMIT' });
        return;
      }
      throw error;
    }
  });
}

type Built = {
  row: Record<string, unknown>;
  actorId: string;
  actorRole: string;
  customerEmail?: string;
  venueName?: string;
  preview: Preview;
  lines: PriceLine[];
  timeZone: string;
  guestCount?: number;
  packageCents?: number;
  packageCode?: string;
  durationMinutes?: number;
  addons?: AddonSelection[];
  addonLines?: QuotedAddonLine[];
};

type Preview = {
  eligible: boolean;
  sameSlot: boolean;
  slotFree: boolean;
  currentAmountCents: number;
  amountCents: number;
  differenceCents: number;
  refundCents: number;
  currency: string;
  couponCode: string | null;
  couponMessage: string | null;
  promotionName: string | null;
  promotionDiscountCents: number;
  couponDiscountCents: number;
  loyaltyDiscountCents: number;
  loyaltyReleased: boolean;
  startAt: string;
  reasons: string[];
  current: PriceDetail;
  next: PriceDetail;
};

type PriceDetail = {
  packageCode: string | null;
  guestCount: number | null;
  packageCents: number;
  addonCents: number;
  promotionDiscountCents: number;
  couponDiscountCents: number;
  loyaltyDiscountCents: number;
  totalCents: number;
  taxableCents?: number | null;
  cgstCents?: number | null;
  sgstCents?: number | null;
  igstCents?: number | null;
  taxSnapshot?: TaxSnapshot | null;
};

async function prepare(deps: Deps, req: Request, res: Response, staffSettle = false): Promise<Built | null> {
  const auth = readAuthContext(req);
  const id = z.uuid().safeParse(req.params.id);
  const input = startSchema.safeParse(req.body);
  if (!id.success || !input.success) {
    res.status(400).json({ success: false, message: 'Choose a booking and a time', code: 'VALIDATION_ERROR' });
    return null;
  }
  const found = await deps.db.query('SELECT * FROM bookings WHERE id=$1', [id.data]);
  const row = found.rows[0];
  if (!row) {
    res.status(404).json({ success: false, message: 'Booking not found', code: 'BOOKING_NOT_FOUND' });
    return null;
  }
  const staff = staffSettle || Boolean(auth?.roles.has('ADMIN') || auth?.roles.has('STAFF'));
  if (!staff && auth?.subject !== row.user_id) {
    res.status(403).json({ success: false, message: 'You can only change your own booking', code: 'BOOKING_FORBIDDEN' });
    return null;
  }
  if (row.status !== 'CONFIRMED' || row.payment_status !== 'COMPLETED') {
    res.status(409).json({ success: false, message: 'Only a confirmed paid booking can be rescheduled', code: 'BOOKING_LOCKED' });
    return null;
  }
  const rules = deps.parties ? await deps.parties.rules().catch(() => null) : null;
  const cutoff = rules?.rescheduleCutoffHours ?? 24;
  if (!withinRescheduleCutoff(new Date(String(row.start_at)).toISOString(), new Date(), cutoff, staff)) {
    res.status(409).json({ success: false, message: 'This visit is too close to reschedule', code: 'RESCHEDULE_CLOSED' });
    return null;
  }
  const currentStart = new Date(String(row.start_at)).toISOString();
  const nextStart = new Date(input.data.startAt).toISOString();
  const party = Boolean(row.venue_id);
  const venue = party && deps.parties ? await deps.parties.venue(String(row.venue_id)).catch(() => null) : null;
  const timeZone = venue?.timezone || 'Asia/Kolkata';
  const venueName = venue?.name;
  const asksForPartyChange = party && (input.data.guestCount != null || input.data.packageCode != null || input.data.addons != null);
  const partyChange = asksForPartyChange ? await resolvePartyChange(deps, row, input.data, nextStart, timeZone) : { changed: false as const };
  if ('error' in partyChange) {
    res.status(partyChange.error.status).json({ success: false, message: partyChange.error.message, code: partyChange.error.code });
    return null;
  }
  const durationMinutes = partyChange.changed && partyChange.durationMinutes ? partyChange.durationMinutes : Number(row.duration_minutes);
  if (party && (nextStart !== currentStart || partyChange.changed)) {
    const problem = await partySlotProblem(deps, row, nextStart, timeZone, durationMinutes);
    if (problem) {
      res.status(422).json(problem);
      return null;
    }
  }
  const booked = await bookingDetail(deps, row);
  if (nextStart === currentStart && !partyChange.changed) {
    return {
      row, actorId: actorFor(auth?.subject, String(row.user_id)), actorRole: staff ? 'STAFF' : 'CUSTOMER',
      customerEmail: auth?.email,
      ...(venueName ? { venueName } : {}),
      preview: { ...emptyPreview(row, currentStart, true, true), reasons: [], current: booked, next: booked },
      lines: [], timeZone,
    };
  }
  const lines = partyChange.changed ? partyChange.lines : await linesFor(deps, row);
  let priced;
  try {
    priced = await priceBooking(deps.db, deps.loyalty, {
      kind: party ? 'PARTY' : 'MACHINE',
      venueId: row.venue_id ? String(row.venue_id) : null,
      packageCode: partyChange.changed ? partyChange.packageCode : (row.package_code ? String(row.package_code) : null),
      lines,
      startAt: nextStart,
      timeZone,
      userId: String(row.user_id),
      couponCode: row.coupon_code ? String(row.coupon_code) : null,
      strictCoupon: false,
      lock: false,
      exceptBookingId: String(row.id),
    });
  } catch (error) {
    if (!sendOfferError(res, error)) throw error;
    return null;
  }
  const loyalty = applyStoredLoyalty({
    payableBeforeLoyalty: priced.payableCents,
    loyaltyDiscountCents: Number(row.loyalty_discount_cents ?? 0),
    loyaltyPoints: Number(row.loyalty_points ?? 0),
    stackWithLoyalty: priced.stackWithLoyalty,
  });
  let taxed;
  try {
    taxed = await quoteBookingTax(deps.parties, loyalty.payableCents);
  } catch (error) {
    if (!sendTaxError(res, error)) throw error;
    return null;
  }
  const amountCents = taxed.payablePaise;
  const currentAmount = Number(row.amount_cents);
  const slotFree = party
    ? !(await partyTaken(deps.db, row, nextStart, durationMinutes))
    : await deps.inventory.available(String(row.machine_id), nextStart, durationMinutes, String(row.id)).catch(() => false);
  const nextDetail: PriceDetail = {
    packageCode: partyChange.changed ? partyChange.packageCode : booked.packageCode,
    guestCount: partyChange.changed ? partyChange.guestCount : booked.guestCount,
    packageCents: partyChange.changed ? partyChange.packageCents : booked.packageCents,
    addonCents: lines.filter((line) => line.kind === 'ADDON').reduce((sum, line) => sum + line.amountCents, 0),
    promotionDiscountCents: priced.promotionDiscountCents,
    couponDiscountCents: priced.couponDiscountCents,
    loyaltyDiscountCents: loyalty.loyaltyDiscountCents,
    totalCents: amountCents,
    taxableCents: taxed.snapshot?.taxablePaise ?? null,
    cgstCents: taxed.snapshot?.cgstPaise ?? null,
    sgstCents: taxed.snapshot?.sgstPaise ?? null,
    igstCents: taxed.snapshot?.igstPaise ?? null,
    taxSnapshot: taxed.snapshot,
  };
  const preview: Preview = {
    eligible: true,
    sameSlot: false,
    slotFree,
    currentAmountCents: currentAmount,
    amountCents,
    differenceCents: amountCents - currentAmount,
    refundCents: Math.max(0, currentAmount - amountCents),
    currency: String(row.currency || 'INR'),
    couponCode: priced.coupon?.code ?? null,
    couponMessage: priced.coupon ? null : priced.couponMessage,
    promotionName: priced.promotion?.name ?? null,
    promotionDiscountCents: priced.promotionDiscountCents,
    couponDiscountCents: priced.couponDiscountCents,
    loyaltyDiscountCents: loyalty.loyaltyDiscountCents,
    loyaltyReleased: loyalty.released,
    startAt: nextStart,
    reasons: priceReasons(booked, nextDetail, priced.couponMessage),
    current: booked,
    next: nextDetail,
  };
  return {
    row,
    actorId: actorFor(auth?.subject, String(row.user_id)),
    actorRole: staff ? 'STAFF' : 'CUSTOMER',
    preview,
    lines,
    timeZone,
    customerEmail: auth?.email,
    ...(venueName ? { venueName } : {}),
    ...(partyChange.changed
      ? {
          guestCount: partyChange.guestCount,
          packageCents: partyChange.packageCents,
          packageCode: partyChange.packageCode,
          durationMinutes: partyChange.durationMinutes,
          addons: partyChange.addons,
          addonLines: partyChange.addonLines,
        }
      : {}),
  };
}

function emptyPreview(row: Record<string, unknown>, startAt: string, sameSlot: boolean, slotFree: boolean): Preview {
  const amount = Number(row.amount_cents);
  return {
    eligible: true,
    sameSlot,
    slotFree,
    currentAmountCents: amount,
    amountCents: amount,
    differenceCents: 0,
    refundCents: 0,
    currency: String(row.currency || 'INR'),
    couponCode: row.coupon_code ? String(row.coupon_code) : null,
    couponMessage: null,
    promotionName: null,
    promotionDiscountCents: Number(row.promotion_discount_cents ?? 0),
    couponDiscountCents: Number(row.coupon_discount_cents ?? 0),
    loyaltyDiscountCents: Number(row.loyalty_discount_cents ?? 0),
    loyaltyReleased: false,
    startAt,
    reasons: [],
    current: blankDetail(row),
    next: blankDetail(row),
  };
}

function blankDetail(row: Record<string, unknown>): PriceDetail {
  return {
    packageCode: row.package_code ? String(row.package_code) : null,
    guestCount: row.guest_count == null ? null : Number(row.guest_count),
    packageCents: Number(row.package_cents ?? 0),
    addonCents: 0,
    promotionDiscountCents: Number(row.promotion_discount_cents ?? 0),
    couponDiscountCents: Number(row.coupon_discount_cents ?? 0),
    loyaltyDiscountCents: Number(row.loyalty_discount_cents ?? 0),
    totalCents: Number(row.amount_cents),
    taxSnapshot: readTaxSnapshot(row.tax_snapshot),
    taxableCents: readTaxSnapshot(row.tax_snapshot)?.taxablePaise ?? null,
    cgstCents: readTaxSnapshot(row.tax_snapshot)?.cgstPaise ?? null,
    sgstCents: readTaxSnapshot(row.tax_snapshot)?.sgstPaise ?? null,
    igstCents: readTaxSnapshot(row.tax_snapshot)?.igstPaise ?? null,
  };
}

async function bookingDetail(deps: Deps, row: Record<string, unknown>): Promise<PriceDetail> {
  const addons = await deps.db.query(
    `SELECT COALESCE(SUM(line_total_cents), 0)::int AS cents FROM booking_addons WHERE booking_id=$1`,
    [row.id],
  );
  const addonCents = Number(addons.rows[0]?.cents ?? 0);
  const storedPackage = Number(row.package_cents ?? 0);
  const packageCents = storedPackage > 0
    ? storedPackage
    : preTaxCash(row) + Number(row.loyalty_discount_cents ?? 0) + Number(row.promotion_discount_cents ?? 0) + Number(row.coupon_discount_cents ?? 0) - addonCents;
  return {
    ...blankDetail(row),
    packageCents: Math.max(0, packageCents),
    addonCents,
  };
}

function preTaxCash(row: Record<string, unknown>): number {
  const snapshot = readTaxSnapshot(row.tax_snapshot);
  if (!snapshot) return Number(row.amount_cents);
  return snapshot.mode === 'INCLUSIVE' ? snapshot.payablePaise : snapshot.taxablePaise;
}

function priceReasons(current: PriceDetail, next: PriceDetail, couponMessage: string | null) {
  const reasons: string[] = [];
  if (current.packageCode !== next.packageCode) reasons.push(`Package changes from ${current.packageCode ?? 'the current package'} to ${next.packageCode ?? 'the new package'}.`);
  if (current.guestCount !== next.guestCount) reasons.push(`Guests change from ${current.guestCount ?? 0} to ${next.guestCount ?? 0}.`);
  if (current.packageCents !== next.packageCents) reasons.push(`The package total changes from ${rupees(current.packageCents)} to ${rupees(next.packageCents)}.`);
  if (current.addonCents !== next.addonCents) reasons.push(`Add-ons change from ${rupees(current.addonCents)} to ${rupees(next.addonCents)}.`);
  if (current.promotionDiscountCents !== next.promotionDiscountCents) reasons.push(`The promotion discount changes from ${rupees(current.promotionDiscountCents)} to ${rupees(next.promotionDiscountCents)}.`);
  if (current.couponDiscountCents !== next.couponDiscountCents) {
    reasons.push(couponMessage ?? `The coupon discount changes from ${rupees(current.couponDiscountCents)} to ${rupees(next.couponDiscountCents)}.`);
  }
  if (current.loyaltyDiscountCents !== next.loyaltyDiscountCents) reasons.push(`Reward points change from ${rupees(current.loyaltyDiscountCents)} to ${rupees(next.loyaltyDiscountCents)}.`);
  return reasons;
}

function rupees(cents: number) {
  return `₹${(cents / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

type PartyChange =
  | { changed: false }
  | { changed: true; lines: PriceLine[]; packageCents: number; packageCode: string; durationMinutes?: number; guestCount: number; addons: AddonSelection[]; addonLines: QuotedAddonLine[] }
  | { error: { status: number; message: string; code: string } };

async function resolvePartyChange(
  deps: Deps,
  row: Record<string, unknown>,
  input: { guestCount?: number; packageCode?: string; addons?: AddonSelection[] },
  startAt: string,
  timeZone: string,
): Promise<PartyChange> {
  if (!deps.parties || !row.venue_id || !row.package_code) {
    return { error: { status: 503, message: 'Party booking is unavailable', code: 'PARTY_CATALOG_UNAVAILABLE' } };
  }
  const venueId = String(row.venue_id);
  const [packages, rooms, catalogOffers] = await Promise.all([
    deps.parties.packages(venueId),
    deps.parties.rooms(venueId),
    deps.parties.venueAddons(venueId),
  ]).catch(() => null) ?? [null, null, null];
  if (!packages || !rooms || !catalogOffers) {
    return { error: { status: 422, message: 'That venue could not be booked', code: 'VENUE_UNAVAILABLE' } };
  }
  const packageCode = input.packageCode ?? String(row.package_code);
  const pack = packages.find((item) => item.code === packageCode && item.active);
  if (!pack) return { error: { status: 422, message: 'That package is not offered at this venue', code: 'PACKAGE_UNAVAILABLE' } };
  const guestCount = input.guestCount ?? Number(row.guest_count);
  if (guestCount < pack.minGuests || guestCount > pack.maxGuests) {
    return { error: { status: 422, message: `This package is for ${pack.minGuests} to ${pack.maxGuests} guests`, code: 'GUEST_COUNT_INVALID' } };
  }
  const room = row.party_room_id ? rooms.find((item) => item.id === row.party_room_id && item.active) : undefined;
  if (room && guestCount > room.capacity) {
    return { error: { status: 422, message: 'That room is too small for this group', code: 'ROOM_TOO_SMALL' } };
  }
  const current = await storedAddonSelections(deps, String(row.id));
  const addons = input.addons ?? current.map((item) => ({
    addonId: item.addonId,
    quantity: item.quantity,
    ...(item.sizeId ? { sizeId: item.sizeId } : {}),
    ...(item.toppingIds.length > 0 ? { toppings: item.toppingIds } : {}),
  }));
  const offers = catalogOffers.map((offer): AddonOfferInput => ({
    id: offer.id,
    name: offer.name,
    pricingModel: offer.pricingModel,
    unitPriceCents: offer.unitPriceCents,
    minQty: offer.minQty,
    maxQty: offer.maxQty,
    cutoffHours: addonKept(offer, addons, current) ? 0 : offer.cutoffHours,
    active: offer.active,
    stockQty: offer.stockQty,
    currency: offer.currency,
    sizes: offer.sizes.map((size) => ({ id: size.id, name: size.name, priceCents: size.priceCents, active: size.active, stockQty: size.stockQty })),
    toppings: offer.toppings.map((topping) => ({ id: topping.id, name: topping.name, priceCents: topping.priceCents, maxQty: topping.maxQty, active: topping.active, stockQty: topping.stockQty })),
  }));
  const packageChanged = pack.code !== String(row.package_code);
  if (!packageChanged && guestCount === Number(row.guest_count) && sameAddonSelection(addons, current, offers)) return { changed: false };
  const local = localParts(new Date(startAt), timeZone);
  const query = (sql: string, values: readonly unknown[]) => deps.db.query(sql, values);
  const [reserved, reservedSizes, reservedToppings] = await Promise.all([
    reservedAddonQuantities(query, venueId, timeZone, local.date, String(row.id)),
    reservedChoiceQuantities(query, venueId, timeZone, local.date, 'line_key', String(row.id)),
    reservedChoiceQuantities(query, venueId, timeZone, local.date, 'topping_key', String(row.id)),
  ]);
  const priced = quoteAddons({
    guestCount,
    startAt: new Date(startAt),
    now: new Date(),
    selections: addons,
    offers,
    reserved,
    reservedSizes,
    reservedToppings,
  });
  if (!priced.ok) return { error: { status: priced.status, message: priced.message, code: priced.code } };
  const packageCents = pack.pricePerPersonCents * guestCount;
  return {
    changed: true,
    guestCount,
    packageCode: pack.code,
    ...(packageChanged ? { durationMinutes: pack.durationMinutes } : {}),
    packageCents,
    addons,
    addonLines: priced.lines,
    lines: [
      { kind: 'PACKAGE', id: String(row.package_code), amountCents: packageCents },
      ...priced.lines.map((line): PriceLine => ({ kind: 'ADDON', id: line.addonId, amountCents: line.lineTotalCents })),
    ],
  };
}

type StoredAddon = { addonId: string; sizeId?: string; quantity: number; toppingKeys: Array<{ key: string; quantity: number }>; toppingIds: Array<{ toppingId: string; quantity: number }> };

async function storedAddonSelections(deps: Deps, bookingId: string): Promise<StoredAddon[]> {
  const lines = await deps.db.query(
    `SELECT addon_id, line_key, quantity FROM booking_addons WHERE booking_id=$1`,
    [bookingId],
  );
  const toppings = await deps.db.query(
    `SELECT line_key, topping_key, quantity FROM booking_toppings WHERE booking_id=$1`,
    [bookingId],
  );
  return lines.rows.map((line) => {
    const sizeId = String(line.line_key) === String(line.addon_id) ? undefined : String(line.line_key);
    const toppingKeys = toppings.rows
      .filter((topping) => String(topping.line_key) === String(line.line_key))
      .map((topping) => ({ key: String(topping.topping_key), quantity: Number(topping.quantity) }));
    return { addonId: String(line.addon_id), sizeId, quantity: Number(line.quantity), toppingKeys, toppingIds: [] };
  });
}

function addonKept(offer: VenueAddonOffer, next: AddonSelection[], current: StoredAddon[]) {
  const chosen = next.filter((item) => item.addonId === offer.id);
  if (chosen.length === 0) return true;
  return chosen.every((item) => {
    const saved = current.find((line) => line.addonId === item.addonId && line.sizeId === item.sizeId);
    if (!saved || item.quantity > saved.quantity) return false;
    return (item.toppings ?? []).every((topping) => {
      const name = offer.toppings.find((choice) => choice.id === topping.toppingId)?.name.trim().toLowerCase();
      const existing = saved.toppingKeys.find((choice) => choice.key === name);
      return Boolean(existing && topping.quantity <= existing.quantity);
    });
  });
}

function sameAddonSelection(next: AddonSelection[], current: StoredAddon[], offers: AddonOfferInput[]) {
  const signature = (items: Array<{ addonId: string; sizeId: string; quantity: number; toppings: string }>) =>
    items.map((item) => `${item.addonId}|${item.sizeId}|${item.quantity}|${item.toppings}`).sort().join(';');
  const nextSignature = signature(next.map((item) => {
    const offer = offers.find((choice) => choice.id === item.addonId);
    const toppings = (item.toppings ?? []).map((topping) => {
      const name = offer?.toppings?.find((choice) => choice.id === topping.toppingId)?.name.trim().toLowerCase() ?? topping.toppingId;
      return `${name}x${topping.quantity}`;
    }).sort().join(',');
    return { addonId: item.addonId, sizeId: item.sizeId ?? '', quantity: item.quantity, toppings };
  }));
  const currentSignature = signature(current.map((item) => ({
    addonId: item.addonId,
    sizeId: item.sizeId ?? '',
    quantity: item.quantity,
    toppings: item.toppingKeys.map((topping) => `${topping.key}x${topping.quantity}`).sort().join(','),
  })));
  return nextSignature === currentSignature;
}

async function replaceAddonLines(client: { query: (sql: string, values?: readonly unknown[]) => Promise<unknown> }, bookingId: string, lines: QuotedAddonLine[]) {
  await client.query('DELETE FROM booking_toppings WHERE booking_id=$1', [bookingId]);
  await client.query('DELETE FROM booking_addons WHERE booking_id=$1', [bookingId]);
  for (const line of lines) {
    await client.query(
      `INSERT INTO booking_addons(
         booking_id, addon_id, line_key, name, pricing_model, unit_price_cents, quantity, guest_count, line_total_cents, currency
       ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [bookingId, line.addonId, line.lineKey, line.name, line.pricingModel, line.unitPriceCents, line.quantity, line.guestCount, line.lineTotalCents, line.currency],
    );
    for (const topping of line.toppings) {
      await client.query(
        `INSERT INTO booking_toppings(booking_id, line_key, topping_key, quantity) VALUES($1,$2,$3,$4)`,
        [bookingId, line.lineKey, topping.key, topping.quantity],
      );
    }
  }
}

async function linesFor(deps: Deps, row: Record<string, unknown>): Promise<PriceLine[]> {
  const addons = await deps.db.query(
    `SELECT addon_id, line_total_cents FROM booking_addons WHERE booking_id=$1`,
    [row.id],
  );
  const addonCents = addons.rows.reduce((sum, line) => sum + Number(line.line_total_cents ?? 0), 0);
  const storedPackage = Number(row.package_cents ?? 0);
  const packageCents = storedPackage > 0
    ? storedPackage
    : preTaxCash(row) + Number(row.loyalty_discount_cents ?? 0) + Number(row.promotion_discount_cents ?? 0) + Number(row.coupon_discount_cents ?? 0) - addonCents;
  const packageId = row.package_code ? String(row.package_code) : String(row.machine_id);
  return [
    { kind: 'PACKAGE', id: packageId, amountCents: Math.max(0, packageCents) },
    ...addons.rows.map((line): PriceLine => ({ kind: 'ADDON', id: String(line.addon_id), amountCents: Number(line.line_total_cents ?? 0) })),
  ];
}

async function partySlotProblem(deps: Deps, row: Record<string, unknown>, startAt: string, timeZone: string, durationMinutes = Number(row.duration_minutes)) {
  if (!deps.parties || !row.venue_id) return { success: false as const, message: 'Party booking is unavailable', code: 'PARTY_CATALOG_UNAVAILABLE' };
  const start = new Date(startAt);
  if (start.getTime() <= Date.now()) return { success: false as const, message: 'That time has already passed', code: 'SLOT_PASSED' };
  const [hours, blackouts] = await Promise.all([
    deps.parties.hours(String(row.venue_id)),
    deps.parties.blackouts(String(row.venue_id)),
  ]);
  const local = localParts(start, timeZone);
  const end = new Date(start.getTime() + durationMinutes * 60_000);
  const localEnd = localParts(end, timeZone);
  if (local.date !== localEnd.date) return { success: false as const, message: 'A party must finish on the same day it starts', code: 'OUTSIDE_HOURS' };
  const day = hours.find((item) => item.dayOfWeek === local.weekday && item.active);
  if (!day || local.minutes < minutesOf(day.opensAt) || localEnd.minutes > minutesOf(day.closesAt)) {
    return { success: false as const, message: 'That time is outside venue hours', code: 'OUTSIDE_HOURS' };
  }
  if (blackouts.some((item) => item.blackoutDate === local.date)) {
    return { success: false as const, message: 'The venue is closed on that date', code: 'VENUE_BLACKOUT' };
  }
  const clock = `${String(Math.floor(local.minutes / 60)).padStart(2, '0')}:${String(local.minutes % 60).padStart(2, '0')}`;
  if (!partyStartClocks.includes(clock as (typeof partyStartClocks)[number])) {
    return { success: false as const, message: 'Parties start at 11:00 AM, 3:00 PM, or 7:00 PM', code: 'SLOT_NOT_OFFERED' };
  }
  return null;
}

async function partyTaken(db: Postgres, row: Record<string, unknown>, startAt: string, durationMinutes = Number(row.duration_minutes)) {
  const end = new Date(new Date(startAt).getTime() + durationMinutes * 60_000).toISOString();
  const values = [row.venue_id, startAt, end, row.party_room_id ?? null, row.id];
  const booking = await db.query(
    `SELECT id FROM bookings
     WHERE venue_id=$1 AND id <> $5
       AND status NOT IN ('CANCELLED', 'PAYMENT_FAILED', 'EXPIRED')
       AND (
         status <> 'PENDING_PAYMENT'
         OR COALESCE(GREATEST(hold_expires_at, payment_deadline_at), created_at + interval '10 minutes') > now()
       )
       AND start_at < $3 AND start_at + (duration_minutes * interval '1 minute') > $2
       AND (($4::uuid IS NULL AND party_room_id IS NULL) OR party_room_id=$4)
     LIMIT 1`,
    values,
  );
  if (booking.rows[0]) return true;
  const hold = await db.query(
    `SELECT h.id FROM booking_reschedule_holds h
     JOIN bookings b ON b.id=h.booking_id
     WHERE b.venue_id=$1 AND b.id <> $5 AND h.status='OPEN' AND h.expires_at > now()
       AND h.start_at < $3 AND h.start_at + (b.duration_minutes * interval '1 minute') > $2
       AND (($4::uuid IS NULL AND b.party_room_id IS NULL) OR b.party_room_id=$4)
     LIMIT 1`,
    values,
  );
  if (hold.rows[0]) return true;
  const checkout = await db.query(
    `SELECT id FROM party_holds
     WHERE venue_id=$1 AND expires_at > now()
       AND start_at < $3 AND start_at + (duration_minutes * interval '1 minute') > $2
       AND (($4::uuid IS NULL AND party_room_id IS NULL) OR party_room_id=$4)
     LIMIT 1`,
    [row.venue_id, startAt, end, row.party_room_id ?? null],
  );
  return Boolean(checkout.rows[0]);
}

async function openDifference(deps: Deps, built: Built) {
  const minutes = deps.parties ? await deps.parties.rules().then((rules) => rules.holdMinutes).catch(() => 10) : 10;
  const expires = new Date(Date.now() + minutes * 60_000).toISOString();
  await deps.db.query(`UPDATE booking_reschedule_holds SET status='EXPIRED' WHERE booking_id=$1 AND status='OPEN'`, [built.row.id]);
  const inserted = await deps.db.query(
    `INSERT INTO booking_reschedule_holds(booking_id, start_at, expires_at, amount_cents, difference_cents, quote, status)
     VALUES($1,$2,$3,$4,$5,$6::jsonb,'OPEN') RETURNING id`,
    [built.row.id, built.preview.startAt, expires, built.preview.amountCents, built.preview.differenceCents, JSON.stringify({
      ...built.preview,
      customerEmail: built.customerEmail ?? null,
      guestCount: built.guestCount ?? null,
      packageCode: built.packageCode ?? null,
      addons: built.addons ?? null,
    })],
  );
  const holdId = String(inserted.rows[0]?.id ?? '');
  if (!built.row.venue_id && deps.inventory.holdReschedule) {
    try {
      await deps.inventory.holdReschedule({
        holdId,
        machineId: String(built.row.machine_id),
        startAt: built.preview.startAt,
        durationMinutes: Number(built.row.duration_minutes),
        holdExpiresAt: expires,
        excludeBookingId: String(built.row.id),
      });
    } catch {
      await deps.db.query(`UPDATE booking_reschedule_holds SET status='EXPIRED' WHERE id=$1`, [holdId]);
      return null;
    }
  }
  if (!deps.paymentServiceUrl) return null;
  const response = await fetch(new URL('/v1/reschedule-orders', deps.paymentServiceUrl), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-auth-subject': built.actorId, 'x-auth-roles': 'ADMIN' },
    body: JSON.stringify({
      bookingId: built.row.id,
      userId: built.row.user_id,
      amountCents: built.preview.differenceCents,
      currency: built.preview.currency,
      startAt: built.preview.startAt,
      ...(built.customerEmail ? { customerEmail: built.customerEmail } : {}),
    }),
  }).catch(() => null);
  const body = await response?.json().catch(() => null) as { success?: boolean; data?: unknown } | null;
  if (!response?.ok || !body?.success) {
    await dropHold(deps, String(built.row.id), built.preview.startAt);
    return null;
  }
  return body.data;
}

async function commitMove(deps: Deps, built: Built, holdId?: string) {
  const preview = built.preview;
  const moved = await deps.db.transaction(async (client) => {
    const updated = await client.query(
      `UPDATE bookings
       SET start_at=$2, amount_cents=$3, promotion_discount_cents=$4, coupon_discount_cents=$5,
           coupon_code=$6, promotion_id=$7, loyalty_discount_cents=$8, loyalty_points=$9,
           loyalty_redemption_id=CASE WHEN $10 THEN NULL ELSE loyalty_redemption_id END,
           guest_count=COALESCE($11::int, guest_count),
           package_cents=COALESCE($12::int, package_cents),
           package_code=COALESCE($13, package_code),
           duration_minutes=COALESCE($14::int, duration_minutes)
       WHERE id=$1 AND status='CONFIRMED'
       RETURNING *`,
      [
        built.row.id, preview.startAt, preview.amountCents, preview.promotionDiscountCents, preview.couponDiscountCents,
        preview.couponCode, null, preview.loyaltyDiscountCents, preview.loyaltyReleased ? 0 : Number(built.row.loyalty_points ?? 0),
        preview.loyaltyReleased, built.guestCount ?? null, built.packageCents ?? null,
        built.packageCode ?? null, built.durationMinutes ?? null,
      ],
    );
    const saved = updated.rows[0];
    if (!saved) throw new Error('Booking was not confirmed');
    const priced = await priceBooking(client, deps.loyalty, {
      kind: built.row.venue_id ? 'PARTY' : 'MACHINE',
      venueId: built.row.venue_id ? String(built.row.venue_id) : null,
      packageCode: built.packageCode ?? (built.row.package_code ? String(built.row.package_code) : null),
      lines: built.lines,
      startAt: preview.startAt,
      timeZone: built.timeZone,
      userId: String(built.row.user_id),
      couponCode: built.row.coupon_code ? String(built.row.coupon_code) : null,
      strictCoupon: false,
      lock: true,
      exceptBookingId: String(built.row.id),
    });
    const checked = applyStoredLoyalty({
      payableBeforeLoyalty: priced.payableCents,
      loyaltyDiscountCents: Number(built.row.loyalty_discount_cents ?? 0),
      loyaltyPoints: Number(built.row.loyalty_points ?? 0),
      stackWithLoyalty: priced.stackWithLoyalty,
    });
    const taxed = await quoteBookingTax(deps.parties, checked.payableCents);
    if (taxed.payablePaise !== preview.amountCents) {
      const changed = new Error('The price changed');
      (changed as Error & { code?: string }).code = 'RESCHEDULE_CHANGED';
      throw changed;
    }
    await saveBookingTax(client, String(built.row.id), taxed);
    await client.query(
      `UPDATE bookings SET promotion_id=$2, coupon_code=$3, promotion_discount_cents=$4, coupon_discount_cents=$5 WHERE id=$1`,
      [built.row.id, priced.promotion?.id ?? null, priced.coupon?.code ?? null, priced.promotionDiscountCents, priced.couponDiscountCents],
    );
    await replaceConfirmedOffers(client, priced, {
      userId: String(built.row.user_id),
      bookingId: String(built.row.id),
    });
    const fromAddons = await addonSnapshot(client, String(built.row.id));
    const toAddons = built.addonLines ? quotedSnapshot(built.addonLines) : fromAddons;
    if (built.addonLines) await replaceAddonLines(client, String(built.row.id), built.addonLines);
    const fromPromotionName = await promotionName(client, built.row.promotion_id);
    const historyId = randomUUID();
    await client.query(
      `INSERT INTO booking_reschedules(
         id, booking_id, from_start_at, to_start_at, from_amount_cents, to_amount_cents,
         from_coupon_code, to_coupon_code, from_promotion_id, to_promotion_id,
         from_loyalty_discount_cents, to_loyalty_discount_cents, actor_id, actor_role,
         from_package_code, to_package_code, from_guest_count, to_guest_count,
         from_addons, to_addons, from_promotion_name, to_promotion_name)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,$20::jsonb,$21,$22)`,
      [
        historyId, built.row.id, built.row.start_at, preview.startAt, built.row.amount_cents, preview.amountCents,
        built.row.coupon_code, priced.coupon?.code ?? null, built.row.promotion_id, priced.promotion?.id ?? null,
        built.row.loyalty_discount_cents ?? 0, preview.loyaltyDiscountCents, built.actorId, built.actorRole,
        built.row.package_code ?? null, built.packageCode ?? built.row.package_code ?? null,
        built.row.guest_count ?? null, built.guestCount ?? built.row.guest_count ?? null,
        JSON.stringify(fromAddons), JSON.stringify(toAddons),
        fromPromotionName, priced.promotion?.name ?? null,
      ],
    );
    if (holdId) await client.query(`UPDATE booking_reschedule_holds SET status='COMPLETED' WHERE id=$1`, [holdId]);
    const event = bookingRescheduledEventSchema.parse({
      eventId: randomUUID(),
      eventType: eventTypes.bookingRescheduled,
      version: 1,
      occurredAt: new Date().toISOString(),
      correlationId: String(built.row.id),
      producer: 'booking',
      payload: {
        bookingId: String(built.row.id),
        userId: String(built.row.user_id),
        fromStartAt: new Date(String(built.row.start_at)).toISOString(),
        toStartAt: preview.startAt,
        fromAmountCents: Number(built.row.amount_cents),
        toAmountCents: preview.amountCents,
        currency: preview.currency.trim(),
        ...(built.customerEmail ? { customerEmail: built.customerEmail } : {}),
        ...(typeof built.row.booking_number === 'string' ? { bookingNumber: built.row.booking_number } : {}),
        timeZone: built.timeZone,
        ...(built.venueName ? { venueName: built.venueName } : {}),
        ...(Number(saved.duration_minutes) > 0 ? { durationMinutes: Number(saved.duration_minutes) } : {}),
        fromPackageCode: built.row.package_code ? String(built.row.package_code) : null,
        toPackageCode: String(built.packageCode ?? built.row.package_code ?? '') || null,
        fromGuestCount: built.row.guest_count == null ? null : Number(built.row.guest_count),
        toGuestCount: (built.guestCount ?? built.row.guest_count) == null ? null : Number(built.guestCount ?? built.row.guest_count),
        fromAddons: mailAddons(fromAddons),
        toAddons: mailAddons(toAddons),
        ...(priced.coupon?.code ? { couponCode: priced.coupon.code } : {}),
        ...(priced.promotion?.name ? { promotionName: priced.promotion.name } : {}),
      },
    });
    await client.query('INSERT INTO outbox(event_id,topic,payload) VALUES($1,$2,$3)', [event.eventId, event.eventType, event]);
    return { saved, historyId, priced };
  });
  if (!built.row.venue_id && holdId && deps.inventory.commitReschedule) {
    let committed = false;
    let last: unknown;
    for (let attempt = 0; attempt < 3 && !committed; attempt += 1) {
      try {
        await deps.inventory.commitReschedule(holdId, String(built.row.id));
        committed = true;
      } catch (error) {
        last = error;
      }
    }
    if (!committed) {
      const failed = new Error(last instanceof Error ? last.message : 'The machine calendar could not be updated');
      (failed as Error & { code?: string }).code = 'INVENTORY_COMMIT';
      throw failed;
    }
  }
  if (deps.loyalty) {
    const adjusted = await deps.loyalty.reschedule({
      bookingId: built.row.id,
      userId: built.row.user_id,
      packageCents: built.lines.find((line) => line.kind === 'PACKAGE')?.amountCents ?? 0,
      addonCents: built.lines.filter((line) => line.kind === 'ADDON').reduce((sum, line) => sum + line.amountCents, 0),
      offerDiscountCents: moved.priced.promotionDiscountCents + moved.priced.couponDiscountCents,
      venueId: built.row.venue_id ?? null,
      packageCode: built.packageCode ?? built.row.package_code ?? null,
      bookingKind: built.row.venue_id ? 'PARTY' : 'MACHINE',
      ...(preview.loyaltyReleased && built.row.loyalty_redemption_id ? { releaseRedemptionId: built.row.loyalty_redemption_id } : {}),
      ...(built.customerEmail ? { customerEmail: built.customerEmail } : {}),
      startAt: preview.startAt,
      ...(Number(built.row.duration_minutes) > 0 ? { durationMinutes: Number(built.durationMinutes ?? built.row.duration_minutes) } : {}),
      ...((built.guestCount ?? built.row.guest_count) != null ? { guestCount: Number(built.guestCount ?? built.row.guest_count) } : {}),
      amountCents: preview.amountCents,
      currency: preview.currency,
    }).catch(() => undefined);
    if (adjusted) {
      await deps.db.query(`UPDATE booking_reschedules SET points_delta=$2 WHERE id=$1`, [moved.historyId, adjusted.earnPoints]);
    }
  }
  if (preview.refundCents > 0 && deps.paymentServiceUrl) {
    const response = await fetch(new URL('/v1/refunds', deps.paymentServiceUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-auth-subject': built.actorId, 'x-auth-roles': 'ADMIN' },
      body: JSON.stringify({
        bookingId: built.row.id,
        amountCents: preview.refundCents,
        reason: `RESCHEDULE:${moved.historyId}`,
      }),
    }).catch(() => undefined);
    const body = response ? await response.json().catch(() => null) as { data?: { id?: string } } | null : null;
    if (body?.data?.id) {
      await issueDocument(deps.db, {
        bookingId: String(built.row.id),
        kind: 'CREDIT_NOTE',
        refundId: body.data.id,
        amountCents: preview.refundCents,
        currency: preview.currency,
        refundReason: `RESCHEDULE:${moved.historyId}`,
      }, deps.documentSources).catch(() => undefined);
    }
  }
  return moved.saved;
}

async function reserveMachine(deps: Deps, built: Built) {
  if (!deps.inventory.holdReschedule) return undefined;
  const holdId = randomUUID();
  const minutes = deps.parties ? await deps.parties.rules().then((rules) => rules.holdMinutes).catch(() => 10) : 10;
  try {
    await deps.inventory.holdReschedule({
      holdId,
      machineId: String(built.row.machine_id),
      startAt: built.preview.startAt,
      durationMinutes: Number(built.row.duration_minutes),
      holdExpiresAt: new Date(Date.now() + minutes * 60_000).toISOString(),
      excludeBookingId: String(built.row.id),
    });
    return holdId;
  } catch {
    return undefined;
  }
}

async function syncReceipts(deps: Deps, bookingId: string) {
  if (!deps.paymentServiceUrl) return;
  await syncBookingDocuments(deps.db, deps.paymentServiceUrl, bookingId, deps.documentSources).catch(() => undefined);
}

async function dropHold(deps: Deps, bookingId: string, startAt: string) {
  const rows = await deps.db.query(
    `UPDATE booking_reschedule_holds SET status='EXPIRED'
     WHERE booking_id=$1 AND start_at=$2 AND status='OPEN' RETURNING id`,
    [bookingId, startAt],
  );
  await Promise.all(rows.rows.map((row) => deps.inventory.releaseReschedule?.(String(row.id)).catch(() => undefined)));
}

type AddonSnap = { name: string; quantity: number; lineTotalCents: number; toppings: Array<{ key: string; quantity: number }> };

async function addonSnapshot(client: PoolClient, bookingId: string): Promise<AddonSnap[]> {
  const lines = await client.query(
    `SELECT name, quantity, line_key, line_total_cents FROM booking_addons WHERE booking_id=$1 ORDER BY name, line_key`,
    [bookingId],
  );
  const toppings = await client.query(
    `SELECT line_key, topping_key, quantity FROM booking_toppings WHERE booking_id=$1`,
    [bookingId],
  );
  return (lines.rows as Array<Record<string, unknown>>).map((row) => ({
    name: String(row.name ?? ''),
    quantity: Number(row.quantity ?? 1),
    lineTotalCents: Number(row.line_total_cents ?? 0),
    toppings: (toppings.rows as Array<Record<string, unknown>>)
      .filter((topping) => topping.line_key === row.line_key)
      .map((topping) => ({ key: String(topping.topping_key ?? ''), quantity: Number(topping.quantity ?? 1) })),
  }));
}

function mailAddons(snaps: AddonSnap[]) {
  return snaps
    .filter((item) => item.name.trim())
    .map((item) => ({ name: item.name.trim(), quantity: Math.max(1, Math.round(item.quantity) || 1) }));
}

function quotedSnapshot(lines: QuotedAddonLine[]): AddonSnap[] {
  return lines.map((line) => ({
    name: line.name,
    quantity: line.quantity,
    lineTotalCents: line.lineTotalCents,
    toppings: line.toppings,
  }));
}

async function promotionName(client: PoolClient, id: unknown) {
  if (!id) return null;
  const found = await client.query('SELECT name FROM promotions WHERE id=$1', [id]);
  const row = found.rows[0] as { name?: string } | undefined;
  return row?.name ? String(row.name) : null;
}

function changeView(row: Record<string, unknown>) {
  const text = (value: unknown) => (value == null || value === '' ? null : String(value));
  const count = (value: unknown) => (value == null || value === '' ? null : Number(value));
  const addons = (value: unknown): AddonSnap[] | null => (Array.isArray(value) ? value as AddonSnap[] : null);
  return {
    id: String(row.id),
    createdAt: new Date(String(row.created_at)).toISOString(),
    fromStartAt: new Date(String(row.from_start_at)).toISOString(),
    toStartAt: new Date(String(row.to_start_at)).toISOString(),
    fromAmountCents: Number(row.from_amount_cents),
    toAmountCents: Number(row.to_amount_cents),
    fromCouponCode: text(row.from_coupon_code),
    toCouponCode: text(row.to_coupon_code),
    fromLoyaltyDiscountCents: Number(row.from_loyalty_discount_cents ?? 0),
    toLoyaltyDiscountCents: Number(row.to_loyalty_discount_cents ?? 0),
    fromPackageCode: text(row.from_package_code),
    toPackageCode: text(row.to_package_code),
    fromGuestCount: count(row.from_guest_count),
    toGuestCount: count(row.to_guest_count),
    fromAddons: addons(row.from_addons),
    toAddons: addons(row.to_addons),
    fromPromotionName: text(row.from_promotion_name),
    toPromotionName: text(row.to_promotion_name),
    pointsDelta: row.points_delta == null ? null : Number(row.points_delta),
  };
}

function actorFor(subject: string | undefined, ownerId: string) {
  return subject && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(subject) ? subject : ownerId;
}

function inventoryCommitFailed(error: unknown) {
  return Boolean(error && typeof error === 'object' && (error as { code?: string }).code === 'INVENTORY_COMMIT');
}

function priceChanged(error: unknown) {
  return Boolean(error && typeof error === 'object' && (error as { code?: string }).code === 'RESCHEDULE_CHANGED');
}

function isOverlap(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const row = error as { code?: string; constraint?: string };
  return row.code === '23P01' || row.constraint === 'bookings_no_party_overlap' || (error instanceof Error && error.message.includes('bookings_no_party_overlap'));
}

function minutesOf(clock: string) {
  const [hour, minute] = clock.split(':').map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
}

function localParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  }).formatToParts(date);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return {
    date: `${read('year')}-${read('month')}-${read('day')}`,
    minutes: Number(read('hour')) * 60 + Number(read('minute')),
    weekday: weekdays.indexOf(read('weekday')),
  };
}
