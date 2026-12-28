import { randomBytes, randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  bookingCancelledEventSchema,
  bookingCompletedEventSchema,
  bookingConfirmedEventSchema,
  bookingCreatedEventSchema,
  createBookingSchema,
  createPartyBookingSchema,
  staffClaimPartyHoldSchema,
  updateBookingSchema,
  eventEnvelopeSchema,
  eventTypes,
  inventoryRejectedEventSchema,
  inventoryReleasedEventSchema,
  inventoryReservedEventSchema,
  packageCodeSchema,
  partyAvailabilitySchema,
  partyStartClocks,
  paymentCompletedEventSchema,
  paymentFailedEventSchema,
  paymentRefundedEventSchema,
} from '@arcade/contracts';
import { log } from '@arcade/observability';
import { readAuthContext, requireAnyRole, requireAuth } from '@arcade/service-auth';
import { Postgres } from '../adapters/postgres';
import { RedisAdapter } from '../adapters/redis';
import type { PartyCatalog, QuoteProvider } from '../adapters/catalog';
import type { SlotAvailability } from '../adapters/inventory';
import { LoyaltyClient, LoyaltyError } from '../adapters/loyalty';
import { getIdentityUser } from '../adapters/identity';
import { availabilitySpanDays, buildPartyAvailability, type AvailabilityOccupancy } from './availability';
import { quoteAddons, type AddonOfferInput, type QuotedAddonLine } from './partyAddons';
import { HOLD_TTL_SECONDS, bookingHoldKeys } from './holds';
import { needsPriceConfirm, type PriceLine } from '../domain/offers';
import { attachHoldOffers, offerAdminRouter, priceBooking, redeemOfferUses, releaseOfferUses, reserveOffers, sendOfferError } from './offers';
import { cancellationReasonLabel } from '../domain/cancel';
import { registerCancellationRoutes } from './cancel';
import { registerReviewRoutes } from './reviews';
import { renderReceiptPdf } from '../domain/receiptPdf';
import { readStoredSnapshot, SnapshotError } from '../domain/snapshot';
import { assignBookingNumber, issueDocument, presentDocument, syncBookingDocuments } from './documents';
import { ensureDocumentSnapshot, type DocumentSources } from './receiptSnapshot';
import { registerRescheduleRoutes } from './reschedule';
import { quoteBookingTax, saveBookingTax, saveHoldTax, sendTaxError, snapshotFromRow, taxFields } from './taxQuote';
import { readTaxSnapshot } from '../domain/tax';

function isPartyOverlap(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const row = error as { code?: string; constraint?: string };
  return row.code === '23P01'
    || row.constraint === 'bookings_no_party_overlap'
    || (error instanceof Error && error.message.includes('bookings_no_party_overlap'));
}

export async function applyPaymentResult(
  db: Postgres,
  bookingId: string,
  paymentStatus: 'COMPLETED' | 'FAILED',
  customerEmail?: string,
): Promise<void> {
  let updated;
  try {
    updated = await db.query(
    `UPDATE bookings
     SET payment_status=$2,
         status=CASE
           WHEN $2='COMPLETED' AND status IN ('PENDING_PAYMENT', 'EXPIRED', 'PAYMENT_FAILED') THEN 'CONFIRMED'
           WHEN $2='FAILED' AND status='PENDING_PAYMENT' THEN 'PAYMENT_FAILED'
           ELSE status
         END
     WHERE id=$1
       AND NOT (status IN ('CONFIRMED', 'COMPLETED') AND $2='COMPLETED')
       AND NOT (payment_status='COMPLETED' AND $2='FAILED')
     RETURNING id, user_id, status, amount_cents, currency, venue_id, package_code,
               loyalty_discount_cents, loyalty_redemption_id, package_cents,
               promotion_discount_cents, coupon_discount_cents, tax_snapshot`,
    [bookingId, paymentStatus],
    );
  } catch (error) {
    if (paymentStatus !== 'COMPLETED' || !isPartyOverlap(error)) throw error;
    await db.query(
      `UPDATE bookings SET payment_status='COMPLETED' WHERE id=$1 AND payment_status IS DISTINCT FROM 'COMPLETED'`,
      [bookingId],
    );
    return;
  }
  const row = updated.rows[0] as Record<string, unknown> | undefined;
  if (!row) return;
  if (String(row.status) === 'CONFIRMED') {
    await redeemOfferUses(db, String(row.id));
    await publishConfirmed(db, row, customerEmail);
  }
  if (String(row.status) === 'PAYMENT_FAILED') {
    await releaseOfferUses(db, { bookingId: String(row.id), fromStatus: 'RESERVED' });
    await publishBookingNotice(db, eventTypes.bookingPaymentFailed, row);
  }
}

export async function handleBookingEvent(db: Postgres, event: unknown, sources?: DocumentSources): Promise<void> {
  const eventType = (event as { eventType?: string })?.eventType;
  if (eventType === eventTypes.paymentRefunded) {
    const parsed = paymentRefundedEventSchema.parse(event);
    await issueDocument(db, {
      bookingId: parsed.payload.bookingId,
      kind: 'CREDIT_NOTE',
      refundId: parsed.payload.refundId,
      amountCents: parsed.payload.amountCents,
      currency: parsed.payload.currency,
      issuedAt: parsed.occurredAt,
      refundReason: parsed.payload.reason ?? null,
    }, sources);
    if (parsed.payload.amountCents >= parsed.payload.cashPaidCents) {
      await releaseOfferUses(db, { bookingId: parsed.payload.bookingId, fromStatus: 'REDEEMED' });
    }
    return;
  }
  if (eventType === eventTypes.paymentCompleted || eventType === eventTypes.paymentFailed) {
    const parsed = eventType === eventTypes.paymentCompleted
      ? paymentCompletedEventSchema.parse(event)
      : paymentFailedEventSchema.parse(event);
    await applyPaymentResult(
      db,
      parsed.payload.bookingId,
      eventType === eventTypes.paymentCompleted ? 'COMPLETED' : 'FAILED',
      parsed.payload.customerEmail,
    );
    if (eventType === eventTypes.paymentCompleted) {
      await issueDocument(db, {
        bookingId: parsed.payload.bookingId,
        kind: 'BILL',
        paymentId: parsed.payload.id,
        amountCents: parsed.payload.amountCents,
        currency: parsed.payload.currency,
        issuedAt: parsed.occurredAt,
        purpose: parsed.payload.purpose === 'RESCHEDULE' ? 'RESCHEDULE' : 'BOOKING',
        customerEmail: parsed.payload.customerEmail ?? null,
      }, sources);
    }
    return;
  }
  if (eventType === eventTypes.inventoryReleased) {
    const parsed = inventoryReleasedEventSchema.parse(event);
    await db.query(
      `UPDATE bookings
       SET inventory_status='RELEASED',
           status=CASE WHEN status='CONFIRMED' THEN status ELSE 'PAYMENT_FAILED' END
       WHERE id=$1`,
      [parsed.payload.bookingId],
    );
    await releaseOfferUses(db, { bookingId: parsed.payload.bookingId, fromStatus: 'RESERVED' });
    return;
  }
  if (eventType === eventTypes.inventoryReserved || eventType === eventTypes.inventoryRejected) {
    const parsed = eventType === eventTypes.inventoryReserved
      ? inventoryReservedEventSchema.parse(event)
      : inventoryRejectedEventSchema.parse(event);
    const inventoryStatus = eventType === eventTypes.inventoryReserved ? 'RESERVED' : 'REJECTED';
    await db.query(
      `UPDATE bookings
       SET inventory_status=$2,
           status=CASE
             WHEN $2='REJECTED' THEN 'CANCELLED'
             WHEN payment_status='COMPLETED' THEN 'CONFIRMED'
             ELSE status
           END
       WHERE id=$1`,
      [parsed.payload.bookingId, inventoryStatus],
    );
    if (inventoryStatus === 'REJECTED') {
      await releaseOfferUses(db, { bookingId: parsed.payload.bookingId, fromStatus: 'RESERVED' });
    }
  }
}

const activeHoldSql = `status NOT IN ('CANCELLED', 'PAYMENT_FAILED', 'EXPIRED')
  AND (
    status <> 'PENDING_PAYMENT'
    OR COALESCE(GREATEST(hold_expires_at, payment_deadline_at), created_at + interval '10 minutes') > now()
  )`;

export async function expireHeldBookings(db: Postgres, loyalty?: LoyaltyClient, inventory?: { releaseReschedule?(holdId: string): Promise<void> }): Promise<number> {
  const expired = await db.query(
    `WITH due AS (
       UPDATE bookings
       SET status='EXPIRED',
           expired_reason=CASE
             WHEN payment_deadline_at IS NOT NULL AND payment_deadline_at <= now() THEN 'PAYMENT_GRACE_TIMEOUT'
             ELSE 'HOLD_TIMEOUT'
           END,
           payment_status=CASE WHEN payment_status='COMPLETED' THEN payment_status ELSE 'FAILED' END
       WHERE status='PENDING_PAYMENT'
         AND COALESCE(GREATEST(hold_expires_at, payment_deadline_at), created_at + interval '10 minutes') <= now()
       RETURNING id, expired_reason
     )
     INSERT INTO booking_status_history(booking_id, from_status, to_status, reason, actor_role)
     SELECT id, 'PENDING_PAYMENT', 'EXPIRED', expired_reason, 'SYSTEM' FROM due
     RETURNING booking_id`,
  );
  const dropped = await db.query(
    `DELETE FROM party_holds WHERE booking_id IS NULL AND expires_at <= now() RETURNING id, loyalty_redemption_id`,
  );
  await Promise.all(dropped.rows.map((row) => releaseOfferUses(db, {
    holdId: String((row as { id: string }).id),
    fromStatus: 'RESERVED',
  })));
  const droppedHolds = await db.query(
    `UPDATE booking_reschedule_holds SET status='EXPIRED' WHERE status='OPEN' AND expires_at <= now() RETURNING id`,
  );
  await Promise.all(droppedHolds.rows.map((row) => inventory?.releaseReschedule?.(String((row as { id: string }).id)).catch(() => undefined)));
  await Promise.all(expired.rows.map((row) => releaseOfferUses(db, {
    bookingId: String((row as { booking_id: string }).booking_id),
    fromStatus: 'RESERVED',
  })));
  const expiredBookings = await db.query(
    `SELECT loyalty_redemption_id FROM bookings WHERE id = ANY($1::uuid[]) AND loyalty_redemption_id IS NOT NULL`,
    [expired.rows.map((row) => (row as { booking_id: string }).booking_id)],
  );
  const redemptionIds = [...dropped.rows, ...expiredBookings.rows]
    .map((row) => (row as { loyalty_redemption_id?: string | null }).loyalty_redemption_id)
    .filter((id): id is string => Boolean(id));
  await Promise.all(redemptionIds.map((id) => loyalty?.release(id).catch(() => undefined)));
  return expired.rowCount ?? 0;
}

export function bookingRoutes(
  db: Postgres,
  redis: RedisAdapter,
  quotes: QuoteProvider,
  inventory: SlotAvailability,
  parties?: PartyCatalog,
  loyalty?: LoyaltyClient,
  paymentServiceUrl?: string,
  documentSources?: DocumentSources,
): Router {
  const router = Router();
  registerReviewRoutes(router, { db, identityUrl: documentSources?.identityUrl });
  router.use(offerAdminRouter(db));
  registerRescheduleRoutes(router, { db, quotes, inventory, parties, loyalty, paymentServiceUrl, documentSources });
  registerCancellationRoutes(router, { db, inventory, parties, loyalty, paymentServiceUrl, documentSources });
  router.post('/coupon-preview', async (req, res) => {
    const input = z.object({
      couponCode: z.string().trim().min(1).max(40).optional(),
      machineId: z.uuid(),
      durationMinutes: z.number().int().min(15).max(480),
      startAt: z.iso.datetime(),
      userId: z.uuid().optional(),
    }).parse(req.body);
    let quote;
    try {
      quote = await quotes.quote(input.machineId, input.durationMinutes);
    } catch {
      res.status(422).json({ success: false, message: 'The selected machine cannot be priced for this booking', code: 'BOOKING_QUOTE_UNAVAILABLE' });
      return;
    }
    try {
      const priced = await priceBooking(db, loyalty, {
        kind: 'MACHINE',
        venueId: null,
        packageCode: null,
        lines: [{ kind: 'PACKAGE', id: input.machineId, amountCents: quote.amountCents }],
        startAt: input.startAt,
        timeZone: 'Asia/Kolkata',
        userId: await resolveOfferUserId(req, input.userId),
        couponCode: input.couponCode,
        strictCoupon: Boolean(input.couponCode),
      });
      const taxed = await quoteBookingTax(parties, priced.payableCents);
      res.json({
        success: true,
        data: {
          ...priced,
          payableCents: taxed.payablePaise,
          currency: quote.currency,
          packageCents: quote.amountCents,
          ...taxFields(taxed.snapshot, taxed.payableBeforeTaxPaise),
        },
      });
    } catch (error) {
      if (sendBookingDenied(res, error)) return;
      if (sendTaxError(res, error)) return;
      if (!sendOfferError(res, error)) throw error;
    }
  });
  router.post('/bookings', requireAuth, async (req, res) => {
    if (req.body && typeof req.body === 'object' && 'venueId' in req.body && req.body.venueId) {
      await bookParty(req, res);
      return;
    }
    const auth = readAuthContext(req)!;
    const input = createBookingSchema.parse(req.body);
    const staff = auth.roles.has('ADMIN') || auth.roles.has('STAFF');
    let userId = auth.subject;
    let customerEmail = auth.email ?? input.customerEmail;
    try {
      if (staff) await assertStaffVenue(auth, null);
      if (staff && input.userId) {
        const customer = await assertBookableCustomer(input.userId);
        userId = customer.id;
        customerEmail = customer.email ?? input.customerEmail;
      }
    } catch (error) {
      if (sendBookingDenied(res, error)) return;
      throw error;
    }
    let quote;
    try {
      quote = await quotes.quote(input.machineId, input.durationMinutes);
    } catch {
      return res.status(422).json({
        success: false,
        message: 'The selected machine cannot be priced for this booking',
        code: 'BOOKING_QUOTE_UNAVAILABLE',
      });
    }
    let available: boolean;
    try {
      available = await inventory.available(input.machineId, input.startAt, input.durationMinutes);
    } catch {
      return res.status(503).json({
        success: false,
        message: 'Could not confirm machine availability',
        code: 'BOOKING_SLOT_CHECK_UNAVAILABLE',
      });
    }
    if (!available) {
      return res.status(409).json({
        success: false,
        message: 'This machine is already booked for that time',
        code: 'BOOKING_SLOT_UNAVAILABLE',
      });
    }
    const holdKeys = bookingHoldKeys(input.machineId, input.startAt, input.durationMinutes);
    const holdOwner = randomUUID();
    if (!(await redis.acquire(holdKeys, holdOwner, HOLD_TTL_SECONDS))) {
      return res.status(409).json({
        success: false,
        message: 'This machine and time slot is currently being booked',
        code: 'BOOKING_HOLD_EXISTS',
      });
    }
    const minutes = await holdMinutes(parties);
    try {
      const booking = await db.transaction(async (client) => {
        const priced = await priceBooking(client, loyalty, {
          kind: 'MACHINE',
          venueId: null,
          packageCode: null,
          lines: [{ kind: 'PACKAGE', id: input.machineId, amountCents: quote.amountCents }],
          startAt: input.startAt,
          timeZone: 'Asia/Kolkata',
          userId,
          couponCode: input.couponCode,
          strictCoupon: true,
          lock: true,
        });
        const taxed = await quoteBookingTax(parties, priced.payableCents);
        const result = await client.query(
          `INSERT INTO bookings(user_id,machine_id,start_at,duration_minutes,amount_cents,currency,status,hold_expires_at,package_cents)
           VALUES($1,$2,$3,$4,$5,$6,'PENDING_PAYMENT', now() + make_interval(mins => $7::integer), $8) RETURNING *`,
          [userId, input.machineId, input.startAt, input.durationMinutes, taxed.payablePaise, quote.currency, minutes, quote.amountCents],
        );
        const row = result.rows[0];
        row.booking_number = await assignBookingNumber(client, String(row.id));
        await saveBookingTax(client, String(row.id), taxed);
        if (priced.coupon || priced.promotion) {
          await reserveOffers(client, priced, {
            userId,
            holdId: null,
            bookingId: String(row.id),
            expiresAt: new Date(Date.now() + minutes * 60_000).toISOString(),
          });
          await client.query(
            `UPDATE bookings
             SET promotion_discount_cents=$2, coupon_discount_cents=$3, coupon_code=$4, promotion_id=$5, package_cents=$6
             WHERE id=$1`,
            [row.id, priced.promotionDiscountCents, priced.couponDiscountCents, priced.coupon?.code ?? null, priced.promotion?.id ?? null, quote.amountCents],
          );
        }
        const event = bookingCreatedEventSchema.parse({
          eventId: randomUUID(), eventType: eventTypes.bookingCreated, version: 1,
          occurredAt: new Date().toISOString(), correlationId: randomUUID(), producer: 'booking',
          payload: {
            id: row.id,
            userId: row.user_id,
            machineId: row.machine_id,
            startAt: new Date(row.start_at).toISOString(),
            durationMinutes: row.duration_minutes,
            amountCents: row.amount_cents,
            currency: row.currency,
            ...(customerEmail ? { customerEmail } : {}),
            ...(row.booking_number ? { bookingNumber: String(row.booking_number) } : {}),
          },
        });
        await client.query('INSERT INTO outbox(event_id,topic,payload) VALUES($1,$2,$3)', [event.eventId, event.eventType, event]);
        return row;
      });
      return res.status(201).json({ success: true, data: booking });
    } catch (error) {
      if (sendBookingDenied(res, error)) return;
      if (sendTaxError(res, error)) return;
      if (sendOfferError(res, error)) return;
      throw error;
    } finally {
      await redis.delete(holdKeys);
    }
  });
  router.patch('/bookings/:id', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    const input = updateBookingSchema.parse(req.body);
    const found = await db.query('SELECT * FROM bookings WHERE id=$1', [req.params.id]);
    const row = found.rows[0];
    if (!row) {
      return res.status(404).json({ success: false, message: 'Booking not found', code: 'BOOKING_NOT_FOUND' });
    }
    if (!canManageBooking(auth.roles, auth.subject, row.user_id)) {
      return res.status(403).json({ success: false, message: 'You can only change your own booking', code: 'BOOKING_FORBIDDEN' });
    }
    if (row.venue_id) {
      return res.status(409).json({
        success: false,
        message: 'Party bookings stay as booked',
        code: 'BOOKING_LOCKED',
      });
    }
    if (!editableStatus(row.status)) {
      return res.status(409).json({
        success: false,
        message: 'Only unpaid bookings can be edited',
        code: 'BOOKING_LOCKED',
      });
    }
    const machineId = input.machineId ?? row.machine_id;
    const startAt = input.startAt ?? new Date(row.start_at).toISOString();
    const durationMinutes = input.durationMinutes ?? Number(row.duration_minutes);
    let quote;
    try {
      quote = await quotes.quote(machineId, durationMinutes);
    } catch {
      return res.status(422).json({
        success: false,
        message: 'The selected machine cannot be priced for this booking',
        code: 'BOOKING_QUOTE_UNAVAILABLE',
      });
    }
    let available: boolean;
    try {
      available = await inventory.available(machineId, startAt, durationMinutes);
    } catch {
      return res.status(503).json({
        success: false,
        message: 'Could not confirm machine availability',
        code: 'BOOKING_SLOT_CHECK_UNAVAILABLE',
      });
    }
    if (!available) {
      return res.status(409).json({
        success: false,
        message: 'This machine is already booked for that time',
        code: 'BOOKING_SLOT_UNAVAILABLE',
      });
    }
    let priced;
    try {
      priced = await priceBooking(db, loyalty, {
        kind: 'MACHINE',
        venueId: null,
        packageCode: null,
        lines: [{ kind: 'PACKAGE', id: String(machineId), amountCents: quote.amountCents }],
        startAt,
        timeZone: 'Asia/Kolkata',
        userId: String(row.user_id),
        couponCode: row.coupon_code ? String(row.coupon_code) : null,
        strictCoupon: false,
      });
    } catch (error) {
      if (sendOfferError(res, error)) return;
      throw error;
    }
    let taxed;
    try {
      taxed = await quoteBookingTax(parties, priced.payableCents);
    } catch (error) {
      if (sendTaxError(res, error)) return;
      throw error;
    }
    if (needsPriceConfirm(Number(row.amount_cents), taxed.payablePaise) && input.confirmPrice !== true) {
      return res.status(409).json({
        success: false,
        message: 'This change costs more. Confirm to save the new price.',
        code: 'PRICE_INCREASE',
        data: {
          currentAmountCents: Number(row.amount_cents),
          amountCents: taxed.payablePaise,
          currency: quote.currency,
        },
      });
    }
    const updated = await db.query(
      `UPDATE bookings
       SET machine_id=$2, start_at=$3, duration_minutes=$4, amount_cents=$5, currency=$6,
           promotion_discount_cents=$7, coupon_discount_cents=$8, coupon_code=$9, promotion_id=$10, package_cents=$11
       WHERE id=$1 RETURNING *`,
      [
        row.id, machineId, startAt, durationMinutes, taxed.payablePaise, quote.currency,
        priced.promotionDiscountCents, priced.couponDiscountCents, priced.coupon?.code ?? null, priced.promotion?.id ?? null, quote.amountCents,
      ],
    );
    await saveBookingTax(db, String(row.id), taxed);
    if (row.coupon_code || row.promotion_id || priced.coupon || priced.promotion) {
      await releaseOfferUses(db, { bookingId: String(row.id), fromStatus: 'RESERVED' });
      const minutes = await holdMinutes(parties);
      await reserveOffers(db, priced, {
        userId: String(row.user_id),
        holdId: null,
        bookingId: String(row.id),
        expiresAt: new Date(Date.now() + minutes * 60_000).toISOString(),
      });
    }
    return res.json({ success: true, data: updated.rows[0] });
  });
  router.delete('/bookings/:id', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    const found = await db.query('SELECT * FROM bookings WHERE id=$1', [req.params.id]);
    const row = found.rows[0];
    if (!row) {
      return res.status(404).json({ success: false, message: 'Booking not found', code: 'BOOKING_NOT_FOUND' });
    }
    if (!canManageBooking(auth.roles, auth.subject, row.user_id)) {
      return res.status(403).json({ success: false, message: 'You can only change your own booking', code: 'BOOKING_FORBIDDEN' });
    }
    if (row.status === 'CONFIRMED') {
      const cancelled = await db.query(
        `UPDATE bookings SET status='CANCELLED' WHERE id=$1 RETURNING *`,
        [row.id],
      );
      await publishBookingNotice(db, eventTypes.bookingCancelled, cancelled.rows[0] as Record<string, unknown>);
      return res.json({ success: true, data: cancelled.rows[0] });
    }
    if (row.loyalty_redemption_id) await loyalty?.release(String(row.loyalty_redemption_id)).catch(() => undefined);
    if (row.status === 'PENDING_PAYMENT' || row.status === 'PAYMENT_FAILED' || row.status === 'EXPIRED') {
      await releaseOfferUses(db, { bookingId: String(row.id), fromStatus: 'RESERVED' });
    }
    await db.query('DELETE FROM bookings WHERE id=$1', [row.id]);
    return res.status(204).send();
  });
  router.get('/bookings/:id', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    const found = await db.query('SELECT * FROM bookings WHERE id=$1', [req.params.id]);
    const row = found.rows[0];
    if (!row) {
      return res.status(404).json({ success: false, message: 'Booking not found', code: 'BOOKING_NOT_FOUND' });
    }
    const staff = auth.roles.has('ADMIN') || auth.roles.has('STAFF');
    if (!staff && row.user_id !== auth.subject) {
      return res.status(403).json({ success: false, message: 'You can only view your own booking', code: 'BOOKING_FORBIDDEN' });
    }
    if (staff && !(await staffCanSeeBooking(auth, row as Record<string, unknown>))) {
      return res.status(403).json({ success: false, message: 'This booking is outside your assigned venues', code: 'VENUE_SCOPE_DENIED' });
    }
    const [detailed] = await attachAddonLines(db, [row as Record<string, unknown>]);
    return res.json({ success: true, data: detailed });
  });
  router.get('/bookings/:id/documents', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    const found = await db.query('SELECT user_id FROM bookings WHERE id=$1', [req.params.id]);
    const row = found.rows[0] as { user_id?: string } | undefined;
    if (!row) return res.status(404).json({ success: false, message: 'Booking not found', code: 'BOOKING_NOT_FOUND' });
    const staff = auth.roles.has('ADMIN') || auth.roles.has('STAFF');
    if (!staff && row.user_id !== auth.subject) {
      return res.status(403).json({ success: false, message: 'You can only view your own booking', code: 'BOOKING_FORBIDDEN' });
    }
    if (paymentServiceUrl) await syncBookingDocuments(db, paymentServiceUrl, String(req.params.id), documentSources).catch(() => undefined);
    const documents = await db.query(
      `SELECT * FROM booking_documents WHERE booking_id=$1 ORDER BY issued_at, sequence_no`,
      [req.params.id],
    );
    return res.json({ success: true, data: documents.rows.map((item) => presentDocument(item as Record<string, unknown>)) });
  });
  router.get('/bookings/:id/documents/:documentNumber', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    const rawNumber = String(req.params.documentNumber ?? '');
    const pdf = rawNumber.endsWith('.pdf');
    const documentNumber = pdf ? rawNumber.slice(0, -'.pdf'.length) : rawNumber;
    const found = await db.query('SELECT * FROM bookings WHERE id=$1', [req.params.id]);
    const row = found.rows[0] as Record<string, unknown> | undefined;
    if (!row) return res.status(404).json({ success: false, message: 'Booking not found', code: 'BOOKING_NOT_FOUND' });
    const staff = auth.roles.has('ADMIN') || auth.roles.has('STAFF');
    if (!staff && row.user_id !== auth.subject) {
      if (pdf) return res.status(404).json({ success: false, message: 'Receipt not found', code: 'DOCUMENT_NOT_FOUND' });
      return res.status(403).json({ success: false, message: 'You can only view your own booking', code: 'BOOKING_FORBIDDEN' });
    }
    const documents = await db.query(
      `SELECT * FROM booking_documents WHERE booking_id=$1 AND document_number=$2`,
      [req.params.id, documentNumber],
    );
    const document = documents.rows[0] as Record<string, unknown> | undefined;
    if (!document) return res.status(404).json({ success: false, message: 'Receipt not found', code: 'DOCUMENT_NOT_FOUND' });
    if (pdf) {
      try {
        const snapshot = documentSources
          ? await ensureDocumentSnapshot(db, documentSources, document)
          : readStoredSnapshot(document.snapshot);
        if (!snapshot) {
          return res.status(503).json({ success: false, message: 'Receipt is not available', code: 'SNAPSHOT_UNAVAILABLE' });
        }
        const body = await renderReceiptPdf(presentDocument(document), snapshot);
        const filename = `${documentNumber.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf`;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        return res.send(body);
      } catch (error) {
        if (error instanceof SnapshotError) {
          log('error', 'booking.document.pdf.failed', {
            service: 'booking',
            bookingId: String(req.params.id),
            code: error.code,
          });
          return res.status(409).json({ success: false, message: 'Receipt is not available', code: error.code });
        }
        throw error;
      }
    }
    const [detailed] = await attachAddonLines(db, [row]);
    let frozenTax = null;
    if (documentSources) {
      const snapshot = await ensureDocumentSnapshot(db, documentSources, document).catch(() => readStoredSnapshot(document.snapshot));
      frozenTax = snapshot?.tax ?? null;
    }
    return res.json({ success: true, data: { document: { ...presentDocument(document), tax: frozenTax }, booking: detailed } });
  });
  router.get('/party-slots', async (req, res) => {
    const venueId = z.string().uuid().safeParse(req.query.venueId);
    const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).safeParse(req.query.date);
    if (!venueId.success || !date.success || !parties) {
      res.status(400).json({ success: false, message: 'Choose a venue and a date', code: 'VALIDATION_ERROR' });
      return;
    }
    let venue;
    try {
      venue = await parties.venue(venueId.data);
    } catch {
      res.status(404).json({ success: false, message: 'That venue was not found', code: 'VENUE_UNAVAILABLE' });
      return;
    }
    const zone = venue.timezone || 'Asia/Kolkata';
    const slots = [];
    for (const clock of partyStartClocks) {
      const start = zonedStart(date.data, clock, zone);
      const rows = (await db.query(
        `SELECT status FROM bookings
         WHERE venue_id=$1
           AND ${activeHoldSql}
           AND start_at <= $2::timestamptz
           AND start_at + (duration_minutes * interval '1 minute') > $2::timestamptz`,
        [venueId.data, start],
      )).rows as Array<{ status: string }>;
      const held = await db.query(
        `SELECT id FROM party_holds
         WHERE venue_id=$1
           AND booking_id IS NULL
           AND expires_at > now()
           AND start_at <= $2::timestamptz
           AND start_at + (duration_minutes * interval '1 minute') > $2::timestamptz
         LIMIT 1`,
        [venueId.data, start],
      );
      const state = rows.some((row) => row.status === 'CONFIRMED')
        ? 'booked'
        : rows.length > 0 || held.rows.length > 0
          ? 'held'
          : 'open';
      slots.push({ clock, state });
    }
    res.json({ success: true, data: { slots } });
  });
  router.get('/party-availability', async (req, res) => {
    const venueId = z.string().uuid().safeParse(req.query.venueId);
    const packageCode = packageCodeSchema.safeParse(req.query.packageCode);
    const from = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).safeParse(req.query.from);
    const to = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).safeParse(req.query.to);
    if (!venueId.success || !packageCode.success || !from.success || !to.success || !parties) {
      res.status(400).json({ success: false, message: 'Choose a venue, package, and date range', code: 'VALIDATION_ERROR' });
      return;
    }
    const span = availabilitySpanDays(from.data, to.data);
    if (span < 0 || span > 41) {
      res.status(400).json({ success: false, message: 'Choose at most 42 days', code: 'VALIDATION_ERROR' });
      return;
    }
    let venue;
    let packages;
    let hours;
    let blackouts;
    try {
      [venue, packages, hours, blackouts] = await Promise.all([
        parties.venue(venueId.data),
        parties.packages(venueId.data),
        parties.hours(venueId.data),
        parties.blackouts(venueId.data),
      ]);
    } catch {
      res.status(404).json({ success: false, message: 'That venue was not found', code: 'VENUE_UNAVAILABLE' });
      return;
    }
    if (!venue.active) {
      res.status(404).json({ success: false, message: 'That venue was not found', code: 'VENUE_UNAVAILABLE' });
      return;
    }
    const pack = packages.find((item) => item.code === packageCode.data && item.active);
    if (!pack) {
      res.status(404).json({ success: false, message: 'That package is not offered at this venue', code: 'PACKAGE_NOT_FOUND' });
      return;
    }
    const zone = venue.timezone || 'Asia/Kolkata';
    const rangeStart = zonedStart(from.data, '00:00', zone);
    const rangeEnd = zonedStart(addUtcDays(to.data, 1), '00:00', zone);
    const bookings = await db.query(
      `SELECT status, start_at, duration_minutes FROM bookings
       WHERE venue_id=$1
         AND ${activeHoldSql}
         AND start_at < $3::timestamptz
         AND start_at + (duration_minutes * interval '1 minute') > $2::timestamptz`,
      [venueId.data, rangeStart, rangeEnd],
    );
    const holds = await db.query(
      `SELECT start_at, duration_minutes FROM party_holds
       WHERE venue_id=$1
         AND booking_id IS NULL
         AND expires_at > now()
         AND start_at < $3::timestamptz
         AND start_at + (duration_minutes * interval '1 minute') > $2::timestamptz`,
      [venueId.data, rangeStart, rangeEnd],
    );
    const occupancy: AvailabilityOccupancy[] = [
      ...bookings.rows.map((row) => occupancyFrom(row as OccupancyRow)),
      ...holds.rows.map((row) => ({ ...occupancyFrom(row as OccupancyRow), status: 'HOLD' })),
    ];
    const data = partyAvailabilitySchema.parse(buildPartyAvailability({
      timezone: zone,
      from: from.data,
      to: to.data,
      durationMinutes: pack.durationMinutes,
      hours,
      blackouts: blackouts.map((item) => item.blackoutDate),
      occupancy,
      now: new Date(),
    }));
    res.json({ success: true, data });
  });
  router.get('/bookings', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    const userId = auth.subject;
    const roles = auth.roles;
    const canReadAll = roles.has('ADMIN') || roles.has('STAFF');
    const requestedUserId = canReadAll && req.query.userId ? String(req.query.userId) : userId;
    const values = canReadAll && !req.query.userId ? [] : [requestedUserId];
    const sql = values.length
      ? 'SELECT * FROM bookings WHERE user_id=$1 ORDER BY created_at DESC'
      : 'SELECT * FROM bookings ORDER BY created_at DESC';
    const rows = (await db.query(sql, values)).rows as Array<Record<string, unknown>>;
    const scoped = await scopeStaffBookings(auth, rows);
    res.json({ success: true, data: await attachBillNumbers(db, await attachLatestCancellation(db, await attachAddonLines(db, scoped))) });
  });
  router.post('/party-quote', async (req, res) => {
    const input = createPartyBookingSchema.parse(req.body);
    const quoted = await quoteParty(res, input);
    if (!quoted) return;
    let offers;
    let offerUserId: string | null = null;
    try {
      const auth = readAuthContext(req);
      if (auth && (auth.roles.has('ADMIN') || auth.roles.has('STAFF'))) {
        await assertStaffVenue(auth, quoted.venueId);
      }
      offerUserId = await resolveOfferUserId(req, input.userId);
      offers = await priceBooking(db, loyalty, {
        kind: 'PARTY',
        venueId: quoted.venueId,
        packageCode: quoted.packageCode,
        lines: partyLines(quoted.packageCode, quoted.packageCents, quoted.lines),
        startAt: quoted.start.toISOString(),
        timeZone: quoted.zone,
        userId: offerUserId,
        couponCode: input.couponCode,
        strictCoupon: true,
      });
    } catch (error) {
      if (sendBookingDenied(res, error)) return;
      if (!sendOfferError(res, error)) throw error;
      return;
    }
    const points = input.redeemPoints ?? 0;
    if (points > 0 && !offers.stackWithLoyalty) {
      res.status(422).json({ success: false, message: 'This offer cannot be combined with reward points', code: 'COUPON_KIND' });
      return;
    }
    const offerCents = offers.promotionDiscountCents + offers.couponDiscountCents;
    const priced = await loyaltyPrice(req, res, loyalty, quoted, points, offerCents, offerUserId);
    if (!priced) return;
    const cash = points > 0 ? priced.cashCents : offers.payableCents;
    let taxed;
    try {
      taxed = await quoteBookingTax(parties, cash);
    } catch (error) {
      if (!sendTaxError(res, error)) throw error;
      return;
    }
    res.json({
      success: true,
      data: {
        packageCents: quoted.packageCents,
        lines: quoted.lines,
        subtotalCents: offers.subtotalCents,
        promotionDiscountCents: offers.promotionDiscountCents,
        couponDiscountCents: offers.couponDiscountCents,
        couponCode: offers.coupon?.code ?? null,
        promotionName: offers.promotion?.name ?? null,
        publicOffers: offers.publicOffers,
        amountCents: taxed.payablePaise,
        loyaltyDiscountCents: points > 0 ? priced.discountCents : 0,
        currency: quoted.currency,
        offers: quoted.offers,
        ...taxFields(taxed.snapshot, taxed.payableBeforeTaxPaise),
      },
    });
  });
  router.post('/party-holds', async (req, res) => {
    await createPartyHold(req, res);
  });
  router.post('/party-holds/:id/release', async (req, res) => {
    await releasePartyHold(req, res);
  });
  router.post('/party-holds/:id/claim', requireAuth, async (req, res) => {
    await claimPartyHold(req, res);
  });
  router.post('/party-holds/:id/staff-claim', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    await claimPartyHold(req, res, true);
  });
  router.post('/bookings/:id/payment-window', requireAuth, async (req, res) => {
    await openPaymentWindow(req, res);
  });
  router.post('/bookings/:id/payment-settled', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    await settlePaidBooking(req, res);
  });
  router.get('/bookings/:id/history', requireAuth, async (req, res) => {
    await bookingHistory(req, res);
  });
  router.post('/bookings/:id/check-in', requireAuth, async (req, res) => {
    await markSession(req, res, 'check-in');
  });
  router.post('/bookings/:id/complete', requireAuth, async (req, res) => {
    await markSession(req, res, 'complete');
  });
  return router;

  async function bookParty(req: Request, res: Response) {
    const auth = readAuthContext(req)!;
    const input = createPartyBookingSchema.parse(req.body);
    const quoted = await quoteParty(res, input);
    if (!quoted) return;
    let ownerId = auth.subject;
    try {
      if (auth.roles.has('ADMIN') || auth.roles.has('STAFF')) await assertStaffVenue(auth, quoted.venueId);
      ownerId = (await resolveOfferUserId(req, input.userId)) ?? auth.subject;
    } catch (error) {
      if (sendBookingDenied(res, error)) return;
      throw error;
    }
    const minutes = await holdMinutes(parties);
    const requestedPoints = input.redeemPoints ?? 0;
    if (requestedPoints > 0 && !loyalty) {
      res.status(503).json({ success: false, message: 'Rewards are unavailable right now', code: 'LOYALTY_UNAVAILABLE' });
      return;
    }
    const placed: { current: { id: string; points: number; discountCents: number; cashCents: number } | null } = { current: null };
    let booking;
    try {
      booking = await db.transaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [quoted.venueId]);
        if (await slotBusy((sql, values) => client.query(sql, [...values]), quoted.venueId, quoted.start.toISOString(), quoted.end.toISOString(), quoted.partyRoomId)) throw new SlotTaken();
        const offers = await priceBooking(client, loyalty, {
          kind: 'PARTY',
          venueId: quoted.venueId,
          packageCode: quoted.packageCode,
          lines: partyLines(quoted.packageCode, quoted.packageCents, quoted.lines),
          startAt: quoted.start.toISOString(),
          timeZone: quoted.zone,
          userId: ownerId,
          couponCode: input.couponCode,
          strictCoupon: true,
          lock: true,
        });
        if (requestedPoints > 0 && !offers.stackWithLoyalty) {
          throw new LoyaltyError(422, 'COUPON_KIND', 'This offer cannot be combined with reward points');
        }
        if (requestedPoints > 0 && loyalty) {
          placed.current = await loyalty.hold({
            userId: ownerId,
            holdId: randomUUID(),
            holdExpiresAt: new Date(Date.now() + minutes * 60_000).toISOString(),
            packageCents: quoted.packageCents,
            addonCents: Math.max(0, quoted.amountCents - quoted.packageCents),
            packageCode: quoted.packageCode,
            addonIds: [...new Set(quoted.lines.map((line) => line.addonId))],
            venueId: quoted.venueId,
            bookingKind: 'PARTY',
            redeemPoints: requestedPoints,
            couponCents: offers.promotionDiscountCents + offers.couponDiscountCents,
          });
        }
        const taxed = await quoteBookingTax(parties, placed.current?.cashCents ?? offers.payableCents);
        const inserted = await client.query(
          `INSERT INTO bookings(
             user_id, machine_id, start_at, duration_minutes, amount_cents, currency, status,
             venue_id, package_code, guest_count, party_room_id, hold_expires_at,
             loyalty_discount_cents, loyalty_points, loyalty_redemption_id,
             package_cents, promotion_discount_cents, coupon_discount_cents, coupon_code, promotion_id
           ) VALUES($1,NULL,$2,$3,$4,$5,'PENDING_PAYMENT',$6,$7,$8,$9, now() + make_interval(mins => $10::integer), $11, $12, $13, $14, $15, $16, $17, $18) RETURNING *`,
          [
            ownerId,
            quoted.start.toISOString(),
            quoted.durationMinutes,
            taxed.payablePaise,
            quoted.currency,
            quoted.venueId,
            quoted.packageCode,
            quoted.guestCount,
            quoted.partyRoomId,
            minutes,
            placed.current?.discountCents ?? 0,
            placed.current?.points ?? 0,
            placed.current?.id ?? null,
            quoted.packageCents,
            offers.promotionDiscountCents,
            offers.couponDiscountCents,
            offers.coupon?.code ?? null,
            offers.promotion?.id ?? null,
          ],
        );
        const row = inserted.rows[0] as Record<string, unknown>;
        row.booking_number = await assignBookingNumber(client, String(row.id));
        await saveBookingTax(client, String(row.id), taxed);
        await reserveOffers(client, offers, {
          userId: ownerId,
          holdId: null,
          bookingId: String(row.id),
          expiresAt: new Date(Date.now() + minutes * 60_000).toISOString(),
        });
        if (placed.current) await loyalty?.attach(placed.current.id, { bookingId: String(row.id), userId: ownerId });
        return row;
      });
    } catch (error) {
      const redemptionId = placed.current?.id;
      if (redemptionId) await loyalty?.release(redemptionId).catch(() => undefined);
      if (error instanceof SlotTaken) {
        res.status(409).json({ success: false, message: 'That party slot is already booked', code: 'PARTY_SLOT_UNAVAILABLE' });
        return;
      }
      if (sendBookingDenied(res, error)) return;
      if (error instanceof LoyaltyError || sendTaxError(res, error) || sendOfferError(res, error)) {
        if (error instanceof LoyaltyError) {
          res.status(error.status).json({ success: false, message: error.message, code: error.code });
        }
        return;
      }
      throw error;
    }
    res.status(201).json({ success: true, data: booking });
  }

  async function createPartyHold(req: Request, res: Response) {
    const input = createPartyBookingSchema.parse(req.body);
    const quoted = await quoteParty(res, input);
    if (!quoted) return;
    let offerUserId: string | null = null;
    try {
      const auth = readAuthContext(req);
      if (auth && (auth.roles.has('ADMIN') || auth.roles.has('STAFF'))) {
        await assertStaffVenue(auth, quoted.venueId);
      }
      offerUserId = await resolveOfferUserId(req, input.userId);
    } catch (error) {
      if (sendBookingDenied(res, error)) return;
      throw error;
    }
    const minutes = await holdMinutes(parties);
    const token = randomBytes(24).toString('hex');
    let hold;
    let placedId: string | null = null;
    try {
      hold = await db.transaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [quoted.venueId]);
        let ignoreHoldId: string | undefined;
        if (input.replaceHoldId && input.replaceHoldToken) {
          const owned = await client.query(
            `SELECT id, start_at FROM party_holds WHERE id=$1 AND token=$2 AND booking_id IS NULL AND venue_id=$3`,
            [input.replaceHoldId, input.replaceHoldToken, quoted.venueId],
          );
          const row = owned.rows[0] as { start_at?: Date | string } | undefined;
          if (row && Math.abs(new Date(String(row.start_at)).getTime() - quoted.start.getTime()) < 1000) ignoreHoldId = input.replaceHoldId;
        }
        if (await slotBusy((sql, values) => client.query(sql, [...values]), quoted.venueId, quoted.start.toISOString(), quoted.end.toISOString(), quoted.partyRoomId, ignoreHoldId)) throw new SlotTaken();
        if (ignoreHoldId) await releaseOfferUses(client, { holdId: ignoreHoldId, fromStatus: 'RESERVED' });
        const query = (sql: string, values: readonly unknown[]) => client.query(sql, [...values]);
        const reserved = await reservedAddonQuantities(query, quoted.venueId, quoted.zone, quoted.serviceDate);
        const reservedSizes = await reservedChoiceQuantities(query, quoted.venueId, quoted.zone, quoted.serviceDate, 'line_key');
        const reservedToppings = await reservedChoiceQuantities(query, quoted.venueId, quoted.zone, quoted.serviceDate, 'topping_key');
        const priced = quoteAddons({
          guestCount: quoted.guestCount,
          startAt: quoted.start,
          now: new Date(),
          selections: quoted.selections,
          offers: quoted.offersInput,
          reserved,
          reservedSizes,
          reservedToppings,
        });
        if (!priced.ok) throw new AddonRejected(priced.status, priced.code, priced.message);
        const grossCents = priced.lines.reduce((sum, line) => sum + line.lineTotalCents, quoted.packageCents);
        const requested = input.redeemPoints ?? 0;
        const offers = await priceBooking(client, loyalty, {
          kind: 'PARTY',
          venueId: quoted.venueId,
          packageCode: quoted.packageCode,
          lines: partyLines(quoted.packageCode, quoted.packageCents, priced.lines),
          startAt: quoted.start.toISOString(),
          timeZone: quoted.zone,
          userId: offerUserId,
          couponCode: input.couponCode,
          strictCoupon: true,
          lock: true,
        });
        if (requested > 0 && !offerUserId) throw new LoyaltyError(401, 'UNAUTHORIZED', 'Sign in to use reward points');
        if (requested > 0 && !loyalty) throw new LoyaltyError(503, 'LOYALTY_UNAVAILABLE', 'Rewards are unavailable right now');
        if (requested > 0 && !offers.stackWithLoyalty) throw new LoyaltyError(422, 'COUPON_KIND', 'This offer cannot be combined with reward points');
        let cashCents = offers.payableCents;
        let discountCents = 0;
        let points = 0;
        let redemptionId: string | null = null;
        if (requested > 0 && offerUserId && loyalty) {
          const held = await loyalty.hold({
            userId: offerUserId,
            holdId: randomUUID(),
            holdExpiresAt: new Date(Date.now() + minutes * 60_000).toISOString(),
            packageCents: quoted.packageCents,
            addonCents: Math.max(0, grossCents - quoted.packageCents),
            packageCode: quoted.packageCode,
            addonIds: [...new Set(priced.lines.map((line) => line.addonId))],
            venueId: quoted.venueId,
            bookingKind: 'PARTY',
            redeemPoints: requested,
            couponCents: offers.promotionDiscountCents + offers.couponDiscountCents,
          });
          if (held) {
            redemptionId = held.id;
            placedId = held.id;
            cashCents = held.cashCents;
            discountCents = held.discountCents;
            points = held.points;
          }
        }
        const taxed = await quoteBookingTax(parties, cashCents);
        const inserted = await client.query(
          `INSERT INTO party_holds(
             token, venue_id, package_code, guest_count, party_room_id, start_at,
             duration_minutes, amount_cents, currency, expires_at,
             loyalty_discount_cents, loyalty_points, loyalty_redemption_id,
             package_cents, promotion_discount_cents, coupon_discount_cents, coupon_code, promotion_id
           ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + make_interval(mins => $10::integer), $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id, expires_at`,
          [
            token,
            quoted.venueId,
            quoted.packageCode,
            quoted.guestCount,
            quoted.partyRoomId,
            quoted.start.toISOString(),
            quoted.durationMinutes,
            taxed.payablePaise,
            quoted.currency,
            minutes,
            discountCents,
            points,
            redemptionId,
            quoted.packageCents,
            offers.promotionDiscountCents,
            offers.couponDiscountCents,
            offers.coupon?.code ?? null,
            offers.promotion?.id ?? null,
          ],
        );
        const row = inserted.rows[0] as { id: string; expires_at: Date | string };
        await saveHoldTax(client, row.id, taxed);
        await reserveOffers(client, offers, {
          userId: offerUserId,
          holdId: row.id,
          bookingId: null,
          expiresAt: new Date(row.expires_at).toISOString(),
        });
        await insertHoldAddons((sql, values) => client.query(sql, [...values]), row.id, priced.lines);
        return {
          ...row,
          lines: priced.lines,
          amountCents: taxed.payablePaise,
          tax: taxed,
          subtotalCents: offers.subtotalCents,
          promotionDiscountCents: offers.promotionDiscountCents,
          couponDiscountCents: offers.couponDiscountCents,
          couponCode: offers.coupon?.code ?? null,
          promotionName: offers.promotion?.name ?? null,
          loyaltyDiscountCents: discountCents,
          loyaltyPoints: points,
          redemptionId,
        };
      });
    } catch (error) {
      if (placedId) await loyalty?.release(placedId).catch(() => undefined);
      if (sendBookingDenied(res, error) || sendTaxError(res, error) || sendOfferError(res, error)) return;
      if (error instanceof LoyaltyError) {
        res.status(error.status).json({ success: false, message: error.message, code: error.code });
        return;
      }
      if (error instanceof SlotTaken) {
        res.status(409).json({ success: false, message: 'That time is held. Pick another one.', code: 'PARTY_SLOT_UNAVAILABLE' });
        return;
      }
      if (error instanceof AddonRejected) {
        res.status(error.status).json({ success: false, message: error.message, code: error.code });
        return;
      }
      throw error;
    }
    res.status(201).json({
      success: true,
      data: {
        id: hold.id,
        token,
        expiresAt: new Date(hold.expires_at).toISOString(),
        amountCents: hold.amountCents,
        subtotalCents: hold.subtotalCents,
        promotionDiscountCents: hold.promotionDiscountCents,
        couponDiscountCents: hold.couponDiscountCents,
        couponCode: hold.couponCode,
        promotionName: hold.promotionName,
        loyaltyDiscountCents: hold.loyaltyDiscountCents,
        loyaltyPoints: hold.loyaltyPoints,
        currency: quoted.currency,
        lines: hold.lines,
        ...taxFields(hold.tax.snapshot, hold.tax.payableBeforeTaxPaise),
      },
    });
    await recordStatus(db, { holdId: hold.id, toStatus: 'HELD', reason: 'SLOT_HELD' });
    log('info', 'booking.hold.created', { service: 'booking', holdId: hold.id, venueId: quoted.venueId });
  }

  async function releasePartyHold(req: Request, res: Response) {
    const token = z.object({ token: z.string().min(16).max(200) }).safeParse(req.body);
    const id = z.uuid().safeParse(req.params.id);
    if (!token.success || !id.success) {
      res.status(400).json({ success: false, message: 'That hold could not be released', code: 'VALIDATION_ERROR' });
      return;
    }
    const removed = await db.query(
      `DELETE FROM party_holds WHERE id=$1 AND token=$2 AND booking_id IS NULL RETURNING id, loyalty_redemption_id`,
      [id.data, token.data.token],
    );
    const removedHold = removed.rows[0] as { id?: string; loyalty_redemption_id?: string | null } | undefined;
    if (removedHold?.id) await releaseOfferUses(db, { holdId: removedHold.id, fromStatus: 'RESERVED' });
    if (removedHold?.loyalty_redemption_id) await loyalty?.release(removedHold.loyalty_redemption_id).catch(() => undefined);
    res.status(204).send();
  }

  async function claimPartyHold(req: Request, res: Response, staffClaim = false) {
    const auth = readAuthContext(req)!;
    const staffInput = staffClaim ? staffClaimPartyHoldSchema.safeParse(req.body) : null;
    const token = staffClaim
      ? staffInput
      : z.object({ token: z.string().min(16).max(200) }).safeParse(req.body);
    const id = z.uuid().safeParse(req.params.id);
    if (!token?.success || !id.success) {
      res.status(400).json({ success: false, message: 'That hold could not be used', code: 'VALIDATION_ERROR' });
      return;
    }
    let ownerId = auth.subject;
    try {
      if (staffClaim && staffInput?.success) {
        await assertBookableCustomer(staffInput.data.userId);
        ownerId = staffInput.data.userId;
      }
      const booking = await db.transaction(async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [id.data]);
        const found = await client.query(
          `SELECT * FROM party_holds WHERE id=$1 AND token=$2 FOR UPDATE`,
          [id.data, token.data.token],
        );
        const hold = found.rows[0] as Record<string, unknown> | undefined;
        if (!hold) throw new HoldMissing();
        if (staffClaim) await assertStaffVenue(auth, String(hold.venue_id));
        if (hold.booking_id) {
          const existing = await client.query('SELECT * FROM bookings WHERE id=$1', [hold.booking_id]);
          const row = existing.rows[0] as Record<string, unknown> | undefined;
          if (!row || row.user_id !== ownerId) throw new HoldMissing();
          if (row.status === 'PAYMENT_FAILED' || row.status === 'CANCELLED' || new Date(String(row.hold_expires_at)) <= new Date()) {
            throw new HoldExpired();
          }
          if (row.loyalty_redemption_id) await loyalty?.attach(String(row.loyalty_redemption_id), { bookingId: String(row.id), userId: ownerId });
          return row;
        }
        if (new Date(String(hold.expires_at)) <= new Date()) throw new HoldExpired();
        const start = new Date(String(hold.start_at));
        const end = new Date(start.getTime() + Number(hold.duration_minutes) * 60_000);
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [String(hold.venue_id)]);
        if (await slotBusy((sql, values) => client.query(sql, [...values]), String(hold.venue_id), start.toISOString(), end.toISOString(), (hold.party_room_id as string | null) ?? null, id.data)) {
          throw new SlotTaken();
        }
        const heldTax = readTaxSnapshot(hold.tax_snapshot);
        const inserted = await client.query(
          `INSERT INTO bookings(
             user_id, machine_id, start_at, duration_minutes, amount_cents, currency, status,
             venue_id, package_code, guest_count, party_room_id, hold_expires_at,
             loyalty_discount_cents, loyalty_points, loyalty_redemption_id,
             package_cents, promotion_discount_cents, coupon_discount_cents, coupon_code, promotion_id,
             tax_snapshot, taxable_cents, cgst_cents, sgst_cents, igst_cents
           ) VALUES($1,NULL,$2,$3,$4,$5,'PENDING_PAYMENT',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,$20,$21,$22,$23) RETURNING *`,
          [
            ownerId,
            start.toISOString(),
            hold.duration_minutes,
            hold.amount_cents,
            hold.currency,
            hold.venue_id,
            hold.package_code,
            hold.guest_count,
            hold.party_room_id ?? null,
            new Date(String(hold.expires_at)).toISOString(),
            hold.loyalty_discount_cents ?? 0,
            hold.loyalty_points ?? 0,
            hold.loyalty_redemption_id ?? null,
            hold.package_cents ?? 0,
            hold.promotion_discount_cents ?? 0,
            hold.coupon_discount_cents ?? 0,
            hold.coupon_code ?? null,
            hold.promotion_id ?? null,
            heldTax ? JSON.stringify(heldTax) : null,
            heldTax?.taxablePaise ?? null,
            heldTax?.cgstPaise ?? null,
            heldTax?.sgstPaise ?? null,
            heldTax?.igstPaise ?? null,
          ],
        );
        const row = inserted.rows[0] as Record<string, unknown>;
        row.booking_number = await assignBookingNumber(client, String(row.id));
        await client.query('UPDATE party_holds SET booking_id=$2 WHERE id=$1', [id.data, row.id]);
        await attachHoldOffers(client, id.data, String(row.id), ownerId);
        await client.query(
          `INSERT INTO booking_addons(
             booking_id, addon_id, line_key, name, pricing_model, unit_price_cents, quantity, guest_count, line_total_cents, currency
           )
           SELECT $2, addon_id, line_key, name, pricing_model, unit_price_cents, quantity, guest_count, line_total_cents, currency
           FROM party_hold_addons WHERE hold_id=$1`,
          [id.data, row.id],
        );
        await client.query(
          `INSERT INTO booking_toppings(booking_id, line_key, topping_key, quantity)
           SELECT $2, line_key, topping_key, quantity FROM party_hold_toppings WHERE hold_id=$1`,
          [id.data, row.id],
        );
        if (row.loyalty_redemption_id) {
          await loyalty?.attach(String(row.loyalty_redemption_id), { bookingId: String(row.id), userId: ownerId });
        }
        return row;
      });
      res.status(201).json({ success: true, data: { id: booking.id, holdExpiresAt: booking.hold_expires_at } });
      await recordStatus(db, {
        bookingId: String(booking.id),
        toStatus: 'PENDING_PAYMENT',
        fromStatus: 'HELD',
        reason: 'HOLD_CLAIMED',
        actorId: auth.subject,
      });
    } catch (error) {
      if (sendBookingDenied(res, error)) return;
      if (error instanceof HoldExpired) {
        res.status(409).json({ success: false, message: 'This reservation time ran out. Choose the time again.', code: 'HOLD_EXPIRED' });
        return;
      }
      if (error instanceof SlotTaken) {
        res.status(409).json({ success: false, message: 'That party slot is already booked', code: 'PARTY_SLOT_UNAVAILABLE' });
        return;
      }
      if (error instanceof HoldMissing) {
        res.status(404).json({ success: false, message: 'This reservation time ran out. Choose the time again.', code: 'HOLD_NOT_FOUND' });
        return;
      }
      if (sendOfferError(res, error)) return;
      throw error;
    }
  }

  async function settlePaidBooking(req: Request, res: Response) {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ success: false, message: 'That booking was not found', code: 'VALIDATION_ERROR' });
      return;
    }
    const body = z.object({
      status: z.enum(['COMPLETED', 'FAILED']),
      customerEmail: z.string().optional(),
    }).parse(req.body ?? {});
    const found = await db.query('SELECT id FROM bookings WHERE id=$1', [id.data]);
    if (!found.rows[0]) {
      res.status(404).json({ success: false, message: 'Booking not found', code: 'BOOKING_NOT_FOUND' });
      return;
    }
    await applyPaymentResult(db, id.data, body.status, body.customerEmail);
    if (body.status === 'COMPLETED' && paymentServiceUrl) {
      await syncBookingDocuments(db, paymentServiceUrl, id.data, documentSources).catch(() => undefined);
    }
    res.json({ success: true, data: { id: id.data, status: body.status } });
  }

  async function openPaymentWindow(req: Request, res: Response) {
    const auth = readAuthContext(req)!;
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ success: false, message: 'That booking was not found', code: 'VALIDATION_ERROR' });
      return;
    }
    const minutes = await graceMinutes(parties);
    const found = await db.query('SELECT * FROM bookings WHERE id=$1', [id.data]);
    const row = found.rows[0] as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ success: false, message: 'Booking not found', code: 'BOOKING_NOT_FOUND' });
      return;
    }
    const staff = auth.roles.has('ADMIN') || auth.roles.has('STAFF');
    if (!staff && row.user_id !== auth.subject) {
      res.status(403).json({ success: false, message: 'You can only pay for your own booking', code: 'BOOKING_FORBIDDEN' });
      return;
    }
    if (row.status === 'PAYMENT_FAILED') {
      if (new Date(String(row.start_at)).getTime() <= Date.now()) {
        res.status(409).json({ success: false, message: 'This booking time has already passed', code: 'VISIT_PASSED' });
        return;
      }
      const reopened = await db.query(
        `UPDATE bookings
         SET status='PENDING_PAYMENT',
             payment_status='PENDING',
             payment_deadline_at = now() + make_interval(mins => $2::integer)
         WHERE id=$1 AND status='PAYMENT_FAILED'
         RETURNING id, payment_deadline_at`,
        [id.data, minutes],
      );
      const next = reopened.rows[0] as { id: string; payment_deadline_at: Date | string } | undefined;
      if (!next) {
        res.status(409).json({ success: false, message: 'This payment cannot be tried again', code: 'PAYMENT_NOT_PENDING' });
        return;
      }
      await recordStatus(db, {
        bookingId: next.id,
        fromStatus: 'PAYMENT_FAILED',
        toStatus: 'PENDING_PAYMENT',
        reason: 'PAYMENT_RETRY',
        actorId: auth.subject,
      });
      res.json({ success: true, data: { id: next.id, paymentDeadlineAt: next.payment_deadline_at } });
      return;
    }
    if (row.payment_deadline_at) {
      res.json({ success: true, data: { id: row.id, paymentDeadlineAt: row.payment_deadline_at } });
      return;
    }
    const updated = await db.query(
      `UPDATE bookings
       SET payment_deadline_at = now() + make_interval(mins => $2::integer)
       WHERE id=$1
         AND status='PENDING_PAYMENT'
         AND COALESCE(hold_expires_at, created_at + interval '10 minutes') > now()
       RETURNING id, payment_deadline_at`,
      [id.data, minutes],
    );
    const next = updated.rows[0] as { id: string; payment_deadline_at: Date | string } | undefined;
    if (!next) {
      res.status(409).json({ success: false, message: 'This reservation time ran out. Choose the time again.', code: 'HOLD_EXPIRED' });
      return;
    }
    await recordStatus(db, {
      bookingId: next.id,
      fromStatus: 'PENDING_PAYMENT',
      toStatus: 'PAYMENT_PENDING',
      reason: 'CHECKOUT_STARTED',
      actorId: auth.subject,
    });
    log('info', 'booking.payment_window.opened', { service: 'booking', bookingId: next.id });
    res.json({ success: true, data: { id: next.id, paymentDeadlineAt: next.payment_deadline_at } });
  }

  async function bookingHistory(req: Request, res: Response) {
    const auth = readAuthContext(req)!;
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ success: false, message: 'That booking was not found', code: 'VALIDATION_ERROR' });
      return;
    }
    const found = await db.query('SELECT user_id FROM bookings WHERE id=$1', [id.data]);
    const row = found.rows[0] as { user_id: string } | undefined;
    if (!row) {
      res.status(404).json({ success: false, message: 'Booking not found', code: 'BOOKING_NOT_FOUND' });
      return;
    }
    const staff = auth.roles.has('ADMIN') || auth.roles.has('STAFF');
    if (!staff && row.user_id !== auth.subject) {
      res.status(403).json({ success: false, message: 'You can only view your own booking', code: 'BOOKING_FORBIDDEN' });
      return;
    }
    const history = await db.query(
      `SELECT id, booking_id, hold_id, from_status, to_status, reason, actor_id, actor_role, created_at
       FROM booking_status_history WHERE booking_id=$1 ORDER BY created_at`,
      [id.data],
    );
    res.json({ success: true, data: history.rows });
  }

  async function markSession(req: Request, res: Response, action: 'check-in' | 'complete') {
    const auth = readAuthContext(req)!;
    if (!auth.roles.has('ADMIN') && !auth.roles.has('STAFF')) {
      res.status(403).json({ success: false, message: 'Staff only', code: 'BOOKING_FORBIDDEN' });
      return;
    }
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) {
      res.status(400).json({ success: false, message: 'That booking was not found', code: 'VALIDATION_ERROR' });
      return;
    }
    if (action === 'check-in') {
      const updated = await db.query(
        `UPDATE bookings SET inventory_status='RESERVED'
         WHERE id=$1 AND status='CONFIRMED'
         RETURNING id`,
        [id.data],
      );
      if (!updated.rows[0]) {
        res.status(409).json({ success: false, message: 'Only a confirmed booking can be checked in', code: 'BOOKING_NOT_READY' });
        return;
      }
      await recordStatus(db, { bookingId: id.data, fromStatus: 'CONFIRMED', toStatus: 'CONFIRMED', reason: 'CHECKED_IN', actorId: auth.subject, actorRole: 'STAFF' });
      await inventory.session?.(id.data, 'check-in', { subject: auth.subject, roles: 'STAFF' });
      res.json({ success: true, data: { id: id.data, checkedIn: true } });
      return;
    }
    const updated = await db.query(
      `UPDATE bookings SET status='COMPLETED' WHERE id=$1 AND status='CONFIRMED' RETURNING id, user_id`,
      [id.data],
    );
    if (!updated.rows[0]) {
      res.status(409).json({ success: false, message: 'Only a confirmed booking can be completed', code: 'BOOKING_NOT_READY' });
      return;
    }
    await publishBookingNotice(db, eventTypes.bookingCompleted, updated.rows[0] as Record<string, unknown>);
    await recordStatus(db, { bookingId: id.data, fromStatus: 'CONFIRMED', toStatus: 'COMPLETED', reason: 'SESSION_COMPLETED', actorId: auth.subject, actorRole: 'STAFF' });
    await inventory.session?.(id.data, 'complete', { subject: auth.subject, roles: 'STAFF' });
    res.json({ success: true, data: { id: id.data, status: 'COMPLETED' } });
  }

  async function quoteParty(res: Response, input: z.infer<typeof createPartyBookingSchema>) {
    if (!parties) {
      res.status(503).json({ success: false, message: 'Party booking is unavailable', code: 'PARTY_CATALOG_UNAVAILABLE' });
      return;
    }
    let venue;
    let packages;
    let hours;
    let blackouts;
    let rooms;
    try {
      [venue, packages, hours, blackouts, rooms] = await Promise.all([
        parties.venue(input.venueId),
        parties.packages(input.venueId),
        parties.hours(input.venueId),
        parties.blackouts(input.venueId),
        parties.rooms(input.venueId),
      ]);
    } catch {
      res.status(422).json({ success: false, message: 'That venue could not be booked', code: 'VENUE_UNAVAILABLE' });
      return;
    }
    if (!venue.active) {
      res.status(422).json({ success: false, message: 'That venue is not open for booking', code: 'VENUE_INACTIVE' });
      return;
    }
    const pack = packages.find((item) => item.code === input.packageCode && item.active);
    if (!pack) {
      res.status(422).json({ success: false, message: 'That package is not offered at this venue', code: 'PACKAGE_UNAVAILABLE' });
      return;
    }
    if (input.guestCount < pack.minGuests || input.guestCount > pack.maxGuests) {
      res.status(422).json({
        success: false,
        message: `This package is for ${pack.minGuests} to ${pack.maxGuests} guests`,
        code: 'GUEST_COUNT_INVALID',
      });
      return;
    }
    const packageCents = pack.pricePerPersonCents * input.guestCount;
    if (packageCents <= 0) {
      res.status(422).json({ success: false, message: 'This package has no price', code: 'PACKAGE_UNPRICED' });
      return;
    }
    const room = input.partyRoomId ? rooms.find((item) => item.id === input.partyRoomId && item.active) : undefined;
    if (input.partyRoomId && !room) {
      res.status(422).json({ success: false, message: 'That party room is not available', code: 'ROOM_UNAVAILABLE' });
      return;
    }
    if (room && input.guestCount > room.capacity) {
      res.status(422).json({ success: false, message: 'That room is too small for this group', code: 'ROOM_TOO_SMALL' });
      return;
    }
    const start = new Date(input.startAt);
    if (start.getTime() <= Date.now()) {
      res.status(422).json({ success: false, message: 'That time has already passed', code: 'SLOT_PASSED' });
      return;
    }
    const end = new Date(start.getTime() + pack.durationMinutes * 60_000);
    const zone = venue.timezone || 'Asia/Kolkata';
    const local = localParts(start, zone);
    const localEnd = localParts(end, zone);
    if (local.date !== localEnd.date) {
      res.status(422).json({ success: false, message: 'A party must finish on the same day it starts', code: 'OUTSIDE_HOURS' });
      return;
    }
    const day = hours.find((item) => item.dayOfWeek === local.weekday && item.active);
    if (!day || local.minutes < minutesOf(day.opensAt) || localEnd.minutes > minutesOf(day.closesAt)) {
      res.status(422).json({ success: false, message: 'That time is outside venue hours', code: 'OUTSIDE_HOURS' });
      return;
    }
    if (blackouts.some((item) => item.blackoutDate === local.date)) {
      res.status(422).json({ success: false, message: 'The venue is closed on that date', code: 'VENUE_BLACKOUT' });
      return;
    }
    const clock = `${String(Math.floor(local.minutes / 60)).padStart(2, '0')}:${String(local.minutes % 60).padStart(2, '0')}`;
    if (!partyStartClocks.includes(clock as (typeof partyStartClocks)[number])) {
      res.status(422).json({ success: false, message: 'Parties start at 11:00 AM, 3:00 PM, or 7:00 PM', code: 'SLOT_NOT_OFFERED' });
      return;
    }
    let catalogOffers;
    try {
      catalogOffers = await parties.venueAddons(input.venueId);
    } catch {
      res.status(422).json({ success: false, message: 'That venue could not be booked', code: 'VENUE_UNAVAILABLE' });
      return;
    }
    const offersInput: AddonOfferInput[] = catalogOffers.map((offer) => ({
      id: offer.id,
      name: offer.name,
      pricingModel: offer.pricingModel,
      unitPriceCents: offer.unitPriceCents,
      minQty: offer.minQty,
      maxQty: offer.maxQty,
      cutoffHours: offer.cutoffHours,
      active: offer.active,
      stockQty: offer.stockQty,
      currency: offer.currency,
      sizes: (offer.sizes ?? []).map((size) => ({
        id: size.id,
        name: size.name,
        priceCents: size.priceCents,
        active: size.active,
        stockQty: size.stockQty ?? null,
      })),
      toppings: (offer.toppings ?? []).map((topping) => ({
        id: topping.id,
        name: topping.name,
        priceCents: topping.priceCents,
        maxQty: topping.maxQty,
        active: topping.active,
        stockQty: topping.stockQty ?? null,
      })),
    }));
    const reserved = await reservedAddonQuantities((sql, values) => db.query(sql, [...values]), input.venueId, zone, local.date);
    const reservedSizes = await reservedChoiceQuantities((sql, values) => db.query(sql, [...values]), input.venueId, zone, local.date, 'line_key');
    const reservedToppings = await reservedChoiceQuantities((sql, values) => db.query(sql, [...values]), input.venueId, zone, local.date, 'topping_key');
    const priced = quoteAddons({
      guestCount: input.guestCount,
      startAt: start,
      now: new Date(),
      selections: input.addons ?? [],
      offers: offersInput,
      reserved,
      reservedSizes,
      reservedToppings,
    });
    if (!priced.ok) {
      res.status(priced.status).json({ success: false, message: priced.message, code: priced.code });
      return;
    }
    const amountCents = packageCents + priced.lines.reduce((sum, line) => sum + line.lineTotalCents, 0);
    return {
      start,
      end,
      durationMinutes: pack.durationMinutes,
      packageCents,
      amountCents,
      currency: pack.currency,
      venueId: input.venueId,
      packageCode: input.packageCode,
      guestCount: input.guestCount,
      partyRoomId: input.partyRoomId ?? null,
      zone,
      serviceDate: local.date,
      selections: input.addons ?? [],
      offersInput,
      lines: priced.lines,
      offers: priced.offers,
    };
  }
}

function partyLines(packageCode: string, packageCents: number, lines: Array<{ addonId: string; lineTotalCents: number }>): PriceLine[] {
  return [
    { kind: 'PACKAGE', id: packageCode, amountCents: packageCents },
    ...lines.map((line): PriceLine => ({ kind: 'ADDON', id: line.addonId, amountCents: line.lineTotalCents })),
  ];
}

class SlotTaken extends Error {}
class HoldExpired extends Error {}
class HoldMissing extends Error {}
class AddonRejected extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

async function slotBusy(
  query: (sql: string, values: readonly unknown[]) => Promise<{ rows: unknown[] }>,
  venueId: string,
  startIso: string,
  endIso: string,
  roomId: string | null,
  ignoreHoldId?: string,
  ignoreBookingId?: string,
) {
  const booking = await query(
    `SELECT id FROM bookings
     WHERE venue_id=$1
       AND ${activeHoldSql}
       AND ($5::uuid IS NULL OR id <> $5)
       AND start_at < $3
       AND start_at + (duration_minutes * interval '1 minute') > $2
       AND (($4::uuid IS NULL AND party_room_id IS NULL) OR party_room_id=$4)
     LIMIT 1`,
    [venueId, startIso, endIso, roomId, ignoreBookingId ?? null],
  );
  if (booking.rows[0]) return true;
  const moving = await query(
    `SELECT h.id FROM booking_reschedule_holds h
     JOIN bookings b ON b.id=h.booking_id
     WHERE b.venue_id=$1
       AND h.status='OPEN' AND h.expires_at > now()
       AND ($5::uuid IS NULL OR b.id <> $5)
       AND h.start_at < $3
       AND h.start_at + (b.duration_minutes * interval '1 minute') > $2
       AND (($4::uuid IS NULL AND b.party_room_id IS NULL) OR b.party_room_id=$4)
     LIMIT 1`,
    [venueId, startIso, endIso, roomId, ignoreBookingId ?? null],
  );
  if (moving.rows[0]) return true;
  const hold = await query(
    `SELECT id FROM party_holds
     WHERE venue_id=$1
       AND booking_id IS NULL
       AND expires_at > now()
       AND ($5::uuid IS NULL OR id <> $5::uuid)
       AND start_at < $3
       AND start_at + (duration_minutes * interval '1 minute') > $2
       AND (($4::uuid IS NULL AND party_room_id IS NULL) OR party_room_id=$4)
     LIMIT 1`,
    [venueId, startIso, endIso, roomId, ignoreHoldId ?? null],
  );
  return Boolean(hold.rows[0]);
}

async function graceMinutes(parties?: PartyCatalog) {
  if (!parties) return 10;
  try {
    return (await parties.rules()).paymentGraceMinutes;
  } catch {
    return 10;
  }
}

async function recordStatus(db: Postgres, input: {
  bookingId?: string;
  holdId?: string;
  fromStatus?: string;
  toStatus: string;
  reason?: string;
  actorId?: string;
  actorRole?: string;
}) {
  await db.query(
    `INSERT INTO booking_status_history(booking_id, hold_id, from_status, to_status, reason, actor_id, actor_role)
     VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [input.bookingId ?? null, input.holdId ?? null, input.fromStatus ?? null, input.toStatus, input.reason ?? null, input.actorId ?? null, input.actorRole ?? null],
  );
}

type SqlQuery = (sql: string, values: readonly unknown[]) => Promise<{ rows: unknown[] }>;

export async function reservedAddonQuantities(query: SqlQuery, venueId: string, timeZone: string, serviceDate: string, exceptBookingId?: string) {
  const result = await query(
    `SELECT addon_id, COALESCE(SUM(quantity), 0)::int AS quantity
     FROM (
       SELECT a.addon_id, a.quantity
       FROM party_hold_addons a
       JOIN party_holds h ON h.id = a.hold_id
       WHERE h.venue_id=$1 AND h.booking_id IS NULL AND h.expires_at > now()
         AND (h.start_at AT TIME ZONE $2)::date = $3::date
       UNION ALL
       SELECT a.addon_id, a.quantity
       FROM booking_addons a
       JOIN bookings b ON b.id = a.booking_id
       WHERE b.venue_id=$1
         AND ($4::uuid IS NULL OR b.id <> $4)
         AND b.status NOT IN ('CANCELLED', 'PAYMENT_FAILED', 'EXPIRED')
         AND (
           b.status <> 'PENDING_PAYMENT'
           OR COALESCE(GREATEST(b.hold_expires_at, b.payment_deadline_at), b.created_at + interval '10 minutes') > now()
         )
         AND (b.start_at AT TIME ZONE $2)::date = $3::date
     ) used
     GROUP BY addon_id`,
    [venueId, timeZone, serviceDate, exceptBookingId ?? null],
  );
  const reserved = new Map<string, number>();
  for (const row of result.rows as Array<{ addon_id: string; quantity: number }>) {
    reserved.set(String(row.addon_id), Number(row.quantity));
  }
  return reserved;
}

async function insertHoldAddons(query: SqlQuery, holdId: string, lines: QuotedAddonLine[]) {
  for (const line of lines) {
    await query(
      `INSERT INTO party_hold_addons(
         hold_id, addon_id, line_key, name, pricing_model, unit_price_cents, quantity, guest_count, line_total_cents, currency
       ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [holdId, line.addonId, line.lineKey, line.name, line.pricingModel, line.unitPriceCents, line.quantity, line.guestCount, line.lineTotalCents, line.currency],
    );
    for (const topping of line.toppings) {
      await query(
        `INSERT INTO party_hold_toppings(hold_id, line_key, topping_key, quantity) VALUES($1,$2,$3,$4)`,
        [holdId, line.lineKey, topping.key, topping.quantity],
      );
    }
  }
}

export async function reservedChoiceQuantities(
  query: SqlQuery,
  venueId: string,
  timeZone: string,
  serviceDate: string,
  column: 'line_key' | 'topping_key',
  exceptBookingId?: string,
) {
  const holdTable = column === 'line_key' ? 'party_hold_addons' : 'party_hold_toppings';
  const bookingTable = column === 'line_key' ? 'booking_addons' : 'booking_toppings';
  const result = await query(
    `SELECT ${column} AS key, COALESCE(SUM(quantity), 0)::int AS quantity
     FROM (
       SELECT a.${column}, a.quantity
       FROM ${holdTable} a
       JOIN party_holds h ON h.id = a.hold_id
       WHERE h.venue_id=$1 AND h.booking_id IS NULL AND h.expires_at > now()
         AND (h.start_at AT TIME ZONE $2)::date = $3::date
       UNION ALL
       SELECT a.${column}, a.quantity
       FROM ${bookingTable} a
       JOIN bookings b ON b.id = a.booking_id
       WHERE b.venue_id=$1
         AND ($4::uuid IS NULL OR b.id <> $4)
         AND b.status NOT IN ('CANCELLED', 'PAYMENT_FAILED', 'EXPIRED')
         AND (
           b.status <> 'PENDING_PAYMENT'
           OR COALESCE(GREATEST(b.hold_expires_at, b.payment_deadline_at), b.created_at + interval '10 minutes') > now()
         )
         AND (b.start_at AT TIME ZONE $2)::date = $3::date
     ) used
     GROUP BY ${column}`,
    [venueId, timeZone, serviceDate, exceptBookingId ?? null],
  );
  const reserved = new Map<string, number>();
  for (const row of result.rows as Array<{ key: string; quantity: number }>) {
    reserved.set(String(row.key), Number(row.quantity));
  }
  return reserved;
}

async function attachBillNumbers(db: Postgres, rows: Array<Record<string, unknown>>) {
  if (rows.length === 0) return rows;
  const bills = (await db.query<{ booking_id: string; document_number: string }>(
    `SELECT DISTINCT ON (booking_id) booking_id, document_number
     FROM booking_documents
     WHERE booking_id = ANY($1::uuid[]) AND kind = 'BILL'
     ORDER BY booking_id, issued_at DESC, sequence_no DESC`,
    [rows.map((row) => String(row.id))],
  )).rows;
  const byBooking = new Map(bills.map((row) => [row.booking_id, row.document_number]));
  return rows.map((row) => ({
    ...row,
    billNumber: byBooking.get(String(row.id)) ?? null,
  }));
}

async function attachLatestCancellation(db: Postgres, rows: Array<Record<string, unknown>>) {
  if (rows.length === 0) return rows;
  const latest = (await db.query<{
    booking_id: string;
    id: string;
    status: string;
    reason_code: string;
    refund_cents: number;
    currency: string;
  }>(
    `SELECT DISTINCT ON (booking_id)
       booking_id, id, status, reason_code, refund_cents, currency
     FROM booking_cancellations
     WHERE booking_id = ANY($1::uuid[])
     ORDER BY booking_id, created_at DESC`,
    [rows.map((row) => String(row.id))],
  )).rows;
  const byBooking = new Map(latest.map((row) => [row.booking_id, row]));
  return rows.map((row) => {
    const cancellation = byBooking.get(String(row.id));
    if (!cancellation) return row;
    return {
      ...row,
      cancellationId: cancellation.id,
      cancellationStatus: cancellation.status,
      cancellationReason: cancellationReasonLabel(cancellation.reason_code),
      cancellationRefundCents: Number(cancellation.refund_cents),
      cancellationCurrency: String(cancellation.currency).trim(),
    };
  });
}

async function attachAddonLines(db: Postgres, rows: Array<Record<string, unknown>>) {
  if (rows.length === 0) return rows;
  const ids = rows.map((row) => String(row.id));
  const lines = (await db.query(
    `SELECT booking_id, addon_id AS "addonId", line_key AS "lineKey", name, pricing_model AS "pricingModel",
            unit_price_cents AS "unitPriceCents", quantity, guest_count AS "guestCount",
            line_total_cents AS "lineTotalCents", currency
     FROM booking_addons WHERE booking_id = ANY($1::uuid[])`,
    [ids],
  )).rows as Array<Record<string, unknown> & { booking_id: string; lineKey?: string }>;
  const toppings = (await db.query(
    `SELECT booking_id, line_key AS "lineKey", topping_key AS "key", quantity
     FROM booking_toppings WHERE booking_id = ANY($1::uuid[])`,
    [ids],
  )).rows as Array<{ booking_id: string; lineKey: string; key: string; quantity: number }>;
  return rows.map((row) => ({
    ...row,
    addons: lines.filter((line) => line.booking_id === row.id).map(({ booking_id: lineBooking, ...line }) => ({
      ...line,
      toppings: toppings
        .filter((topping) => topping.booking_id === lineBooking && topping.lineKey === line.lineKey)
        .map(({ key, quantity }) => ({ key, quantity: Number(quantity) })),
    })),
  }));
}

async function loyaltyPrice(
  req: Request,
  res: Response,
  loyalty: LoyaltyClient | undefined,
  quoted: { packageCents: number; amountCents: number; packageCode: string; venueId: string; lines: QuotedAddonLine[] },
  redeemPoints: number,
  couponCents: number,
  userId?: string | null,
) {
  if (redeemPoints <= 0) return { cashCents: quoted.amountCents, discountCents: 0, points: 0 };
  const user = readAuthContext(req);
  const ownerId = userId ?? user?.subject ?? null;
  if (!ownerId) {
    res.status(401).json({ success: false, message: 'Sign in to use reward points', code: 'UNAUTHORIZED' });
    return null;
  }
  if (!loyalty) {
    res.status(503).json({ success: false, message: 'Rewards are unavailable right now', code: 'LOYALTY_UNAVAILABLE' });
    return null;
  }
  try {
    return await loyalty.preview({
      userId: ownerId,
      packageCents: quoted.packageCents,
      addonCents: Math.max(0, quoted.amountCents - quoted.packageCents),
      packageCode: quoted.packageCode,
      addonIds: [...new Set(quoted.lines.map((line) => line.addonId))],
      venueId: quoted.venueId,
      bookingKind: 'PARTY',
      redeemPoints,
      couponCents,
    });
  } catch (error) {
    const status = error instanceof LoyaltyError ? error.status : 503;
    res.status(status).json({
      success: false,
      message: error instanceof Error ? error.message : 'Rewards are unavailable right now',
      code: error instanceof LoyaltyError ? error.code : 'LOYALTY_UNAVAILABLE',
    });
    return null;
  }
}

async function publishConfirmed(db: Postgres, row: Record<string, unknown>, customerEmail?: string) {
  const addons = await db.query(
    `SELECT COALESCE(SUM(line_total_cents), 0)::int AS cents FROM booking_addons WHERE booking_id=$1`,
    [row.id],
  );
  const addonCents = Number((addons.rows[0] as { cents?: number } | undefined)?.cents ?? 0);
  const cash = Number(row.amount_cents);
  const discount = Number(row.loyalty_discount_cents ?? 0);
  const offerDiscount = Number(row.promotion_discount_cents ?? 0) + Number(row.coupon_discount_cents ?? 0);
  const event = bookingConfirmedEventSchema.parse({
    eventId: randomUUID(),
    eventType: eventTypes.bookingConfirmed,
    version: 1,
    occurredAt: new Date().toISOString(),
    correlationId: String(row.id),
    producer: 'booking',
    payload: {
      bookingId: String(row.id),
      userId: String(row.user_id),
      amountCents: cash,
      packageCents: Number(row.package_cents ?? 0) > 0
        ? Number(row.package_cents)
        : Math.max(0, preTaxCash(row, cash) + discount + offerDiscount - addonCents),
      addonCents,
      currency: String(row.currency ?? 'INR').trim(),
      venueId: row.venue_id ? String(row.venue_id) : null,
      packageCode: row.package_code ? String(row.package_code) : null,
      loyaltyDiscountCents: discount,
      offerDiscountCents: Number(row.promotion_discount_cents ?? 0) + Number(row.coupon_discount_cents ?? 0),
      loyaltyRedemptionId: row.loyalty_redemption_id ? String(row.loyalty_redemption_id) : null,
      ...(customerEmail ? { customerEmail } : {}),
      ...(row.start_at ? { startAt: new Date(String(row.start_at)).toISOString() } : {}),
      ...(Number(row.duration_minutes) > 0 && Number(row.duration_minutes) <= 480 ? { durationMinutes: Number(row.duration_minutes) } : {}),
      ...(row.guest_count != null ? { guestCount: Number(row.guest_count) } : {}),
    },
  });
  await db.query('INSERT INTO outbox(event_id,topic,payload) VALUES($1,$2,$3)', [event.eventId, event.eventType, event]);
}

function preTaxCash(row: Record<string, unknown>, cash: number): number {
  const snapshot = snapshotFromRow(row);
  if (!snapshot) return cash;
  return snapshot.mode === 'INCLUSIVE' ? snapshot.payablePaise : snapshot.taxablePaise;
}

async function publishBookingNotice(db: Postgres, eventType: string, row: Record<string, unknown>) {
  const bookingId = String(row.id);
  const userId = String(row.user_id);
  const base = {
    eventId: randomUUID(),
    eventType,
    version: 1 as const,
    occurredAt: new Date().toISOString(),
    correlationId: bookingId,
    producer: 'booking',
  };
  const event = eventType === eventTypes.bookingCompleted
    ? bookingCompletedEventSchema.parse({ ...base, payload: { bookingId, userId } })
    : eventType === eventTypes.bookingCancelled
      ? bookingCancelledEventSchema.parse({
        ...base,
        payload: { bookingId, userId, ...(row.loyalty_redemption_id ? { loyaltyRedemptionId: String(row.loyalty_redemption_id) } : {}) },
      })
      : eventEnvelopeSchema.parse({
        ...base,
        payload: { bookingId, userId, ...(row.loyalty_redemption_id ? { loyaltyRedemptionId: String(row.loyalty_redemption_id) } : {}) },
      });
  await db.query('INSERT INTO outbox(event_id,topic,payload) VALUES($1,$2,$3)', [event.eventId, event.eventType, event]);
}

async function holdMinutes(parties?: PartyCatalog) {
  if (!parties) return 10;
  try {
    return (await parties.rules()).holdMinutes;
  } catch {
    return 10;
  }
}

type OccupancyRow = { status?: string; start_at: Date | string; duration_minutes: number };

function occupancyFrom(row: OccupancyRow): AvailabilityOccupancy {
  return {
    status: row.status ?? 'HOLD',
    startAt: row.start_at instanceof Date ? row.start_at : new Date(row.start_at),
    durationMinutes: Number(row.duration_minutes),
  };
}

function addUtcDays(day: string, count: number): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (date ?? 1) + count)).toISOString().slice(0, 10);
}

function zonedStart(day: string, clock: string, timeZone: string) {
  const [year, month, date] = day.split('-').map(Number);
  const [hour, minute] = clock.split(':').map(Number);
  const guess = Date.UTC(year ?? 0, (month ?? 1) - 1, date ?? 1, hour ?? 0, minute ?? 0);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(guess));
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? 0);
  const asUtc = Date.UTC(read('year'), read('month') - 1, read('day'), read('hour'), read('minute'), read('second'));
  return new Date(guess - (asUtc - guess)).toISOString();
}

function minutesOf(clock: string) {
  const [hour, minute] = clock.split(':').map(Number);
  return (hour ?? 0) * 60 + (minute ?? 0);
}

function localParts(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(date);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return {
    date: `${read('year')}-${read('month')}-${read('day')}`,
    minutes: Number(read('hour')) * 60 + Number(read('minute')),
    weekday: weekdays.indexOf(read('weekday')),
  };
}

function canManageBooking(
  roles: { has(role: 'ADMIN' | 'STAFF'): boolean },
  subject: string,
  ownerId: string,
) {
  return roles.has('ADMIN') || roles.has('STAFF') || subject === ownerId;
}

class BookingDenied extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

function sendBookingDenied(res: Response, error: unknown): boolean {
  if (!(error instanceof BookingDenied)) return false;
  res.status(error.status).json({ success: false, message: error.message, code: error.code });
  return true;
}

async function assertBookableCustomer(userId: string) {
  const user = await getIdentityUser(userId);
  if (!user) throw new BookingDenied(404, 'CUSTOMER_NOT_FOUND', 'That customer was not found');
  if (!user.active) throw new BookingDenied(409, 'CUSTOMER_INACTIVE', 'This customer account is inactive');
  if (!user.roles.includes('CUSTOMER') || user.roles.includes('STAFF') || user.roles.includes('ADMIN')) {
    throw new BookingDenied(409, 'STAFF_PHONE', 'Walk-in booking cannot use a staff account');
  }
  return user;
}

async function resolveOfferUserId(req: Request, requestedUserId?: string): Promise<string | null> {
  const auth = readAuthContext(req);
  const staff = Boolean(auth && (auth.roles.has('ADMIN') || auth.roles.has('STAFF')));
  if (staff && requestedUserId) {
    const customer = await assertBookableCustomer(requestedUserId);
    return customer.id;
  }
  return auth?.subject ?? null;
}

async function staffVenueScope(auth: { subject: string; roles: { has(role: string): boolean } }) {
  if (auth.roles.has('ADMIN')) return { admin: true, venueIds: [] as string[] };
  if (!auth.roles.has('STAFF')) return { admin: false, venueIds: [] as string[] };
  const { env } = await import('../config/env');
  try {
    const response = await fetch(`${env.STAFF_SERVICE_URL}/v1/internal/venue-scope/${auth.subject}`, {
      headers: { 'x-internal-token': env.INTERNAL_SERVICE_TOKEN },
    });
    const body = await response.json() as { data?: { admin?: boolean; venueIds?: string[] } };
    return { admin: Boolean(body.data?.admin), venueIds: body.data?.venueIds ?? [] };
  } catch {
    return { admin: false, venueIds: [] as string[] };
  }
}

async function scopeStaffBookings(
  auth: { subject: string; roles: { has(role: string): boolean } },
  rows: Array<Record<string, unknown>>,
) {
  if (!auth.roles.has('STAFF') || auth.roles.has('ADMIN')) return rows;
  const scope = await staffVenueScope(auth);
  if (scope.admin) return rows;
  return rows.filter((row) => {
    const venueId = row.venue_id ? String(row.venue_id) : '';
    return !venueId || scope.venueIds.includes(venueId);
  });
}

async function staffCanSeeBooking(
  auth: { subject: string; roles: { has(role: string): boolean } },
  row: Record<string, unknown>,
) {
  if (auth.roles.has('ADMIN') || !auth.roles.has('STAFF')) return true;
  const scoped = await scopeStaffBookings(auth, [row]);
  return scoped.length === 1;
}

async function assertStaffVenue(
  auth: { subject: string; roles: { has(role: string): boolean } },
  venueId: string | null,
) {
  if (auth.roles.has('ADMIN') || !auth.roles.has('STAFF')) return;
  const scope = await staffVenueScope(auth);
  if (scope.admin) return;
  if (venueId) {
    if (!scope.venueIds.includes(venueId)) {
      throw new BookingDenied(403, 'VENUE_SCOPE_DENIED', 'This venue is outside your assignment');
    }
    return;
  }
  if (scope.venueIds.length === 0) {
    throw new BookingDenied(403, 'VENUE_SCOPE_DENIED', 'This venue is outside your assignment');
  }
}

function editableStatus(status: string) {
  return status === 'PENDING_PAYMENT' || status === 'PAYMENT_FAILED';
}

