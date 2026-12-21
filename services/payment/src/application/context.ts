import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import {
  confirmRazorpayPaymentSchema,
  createPaymentOrderSchema,
  eventTypes,
  inventoryReservedEventSchema,
  paymentCompletedEventSchema,
  paymentFailedEventSchema,
  paymentRefundedEventSchema,
  simulatePaymentSchema,
  type PaymentStatus,
} from '@arcade/contracts';
import { readAuthContext, requireAnyRole, requireAuth, type AuthContext } from '@arcade/service-auth';
import type { PayableBooking } from '../adapters/booking';
import { Postgres } from '../adapters/postgres';
import type { OrderGateway } from '../adapters/razorpay';
import type { RequestWithRawBody } from '../http/app';
import { feeRatesFromBooking, gatewayFeeEstimate } from '../domain/gatewayFee';

type PaymentRow = {
  id: string;
  booking_id: string;
  user_id: string | null;
  customer_email: string | null;
  amount_cents: number;
  currency: string;
  idempotency_key: string;
  status: PaymentStatus;
  provider: 'SIMULATED' | 'RAZORPAY';
  provider_reference: string;
  razorpay_order_id: string | null;
  razorpay_payment_id?: string | null;
  purpose?: string | null;
  reschedule_start_at?: Date | string | null;
  created_at?: Date | string | null;
  gateway_fee_cents?: number | null;
  gateway_tax_cents?: number | null;
  gateway_fee_source?: string | null;
};

export type PaymentRouteOptions = {
  gateway: OrderGateway;
  webhookSecret?: string;
  keySecret?: string;
  publicKeyId: string;
  allowSimulate?: boolean;
  bookingServiceUrl?: string;
  lookupPayableBooking?: (bookingId: string, auth: AuthContext) => Promise<PayableBooking | null>;
};

/** Learning adapter only. It never contacts or charges a real provider. */
export class SimulatedPaymentProvider {
  charge(outcome: 'SUCCEED' | 'FAIL') { return { succeeded: outcome === 'SUCCEED', reference: 'sim_' + randomUUID() }; }
}

function publicPayment(row: PaymentRow, staff = false) {
  return {
    id: row.id,
    bookingId: row.booking_id,
    userId: row.user_id ?? undefined,
    customerEmail: row.customer_email ?? undefined,
    amountCents: row.amount_cents,
    currency: row.currency,
    idempotencyKey: row.idempotency_key,
    status: row.status,
    provider: row.provider,
    providerReference: row.provider_reference || null,
    razorpayPaymentId: row.razorpay_payment_id ?? null,
    purpose: row.purpose ?? 'BOOKING',
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
    ...(staff && row.gateway_fee_source === 'ESTIMATE' ? {
      gatewayFeeCents: row.gateway_fee_cents ?? null,
      gatewayTaxCents: row.gateway_tax_cents ?? null,
      gatewayFeeSource: 'ESTIMATE',
    } : {}),
  };
}

type MailVisit = {
  startAt?: string;
  durationMinutes?: number;
  packageCode?: string;
  guestCount?: number;
  bookingNumber?: string;
};

async function loadMailVisit(options: PaymentRouteOptions, bookingId: string): Promise<MailVisit | undefined> {
  if (!options.bookingServiceUrl) return undefined;
  try {
    const response = await fetch(`${options.bookingServiceUrl.replace(/\/$/, '')}/v1/bookings/${bookingId}`, {
      headers: { 'x-auth-subject': bookingId, 'x-auth-roles': 'ADMIN' },
      signal: AbortSignal.timeout(3_000),
    });
    if (!response.ok) return undefined;
    const body = await response.json() as { data?: Record<string, unknown> };
    const row = body.data;
    if (!row) return undefined;
    const start = row.startAt ?? row.start_at;
    const startAt = start ? new Date(String(start)).toISOString() : '';
    const duration = Number(row.durationMinutes ?? row.duration_minutes);
    const pack = row.packageCode ?? row.package_code;
    const guests = row.guestCount ?? row.guest_count;
    const bookingNumber = row.bookingNumber ?? row.booking_number;
    return {
      ...(startAt && !Number.isNaN(Date.parse(startAt)) ? { startAt } : {}),
      ...(Number.isInteger(duration) && duration > 0 && duration <= 480 ? { durationMinutes: duration } : {}),
      ...(typeof pack === 'string' && pack ? { packageCode: pack } : {}),
      ...(guests != null && Number.isInteger(Number(guests)) ? { guestCount: Number(guests) } : {}),
      ...(typeof bookingNumber === 'string' && bookingNumber.length >= 6 ? { bookingNumber } : {}),
    };
  } catch {
    return undefined;
  }
}

async function writePaymentEvent(client: PoolClient, row: PaymentRow, status: 'COMPLETED' | 'FAILED', visit?: MailVisit) {
  const eventData = {
    eventId: randomUUID(),
    eventType: status === 'COMPLETED' ? eventTypes.paymentCompleted : eventTypes.paymentFailed,
    version: 1,
    occurredAt: new Date().toISOString(),
    correlationId: row.booking_id,
    producer: 'payment',
    payload: {
      id: row.id,
      bookingId: row.booking_id,
      amountCents: Number(row.amount_cents),
      currency: row.currency.trim(),
      status,
      purpose: row.purpose === 'RESCHEDULE' ? 'RESCHEDULE' as const : 'BOOKING' as const,
      ...(row.customer_email ? { customerEmail: row.customer_email } : {}),
      ...(visit?.startAt ? { startAt: visit.startAt } : {}),
      ...(visit?.durationMinutes ? { durationMinutes: visit.durationMinutes } : {}),
      ...(visit?.packageCode ? { packageCode: visit.packageCode } : {}),
      ...(visit?.guestCount != null ? { guestCount: visit.guestCount } : {}),
      ...(visit?.bookingNumber ? { bookingNumber: visit.bookingNumber } : {}),
    },
  };
  const event = status === 'COMPLETED'
    ? paymentCompletedEventSchema.parse(eventData)
    : paymentFailedEventSchema.parse(eventData);
  await client.query('INSERT INTO outbox(event_id,topic,payload) VALUES($1,$2,$3) ON CONFLICT (event_id) DO NOTHING', [
    event.eventId,
    event.eventType,
    event,
  ]);
  await client.query(
    `INSERT INTO payment_events(payment_id, from_status, to_status, provider_payment_id, amount_cents, reason)
     VALUES($1,'PENDING',$2,$3,$4,$5)`,
    [row.id, status, row.provider_reference, Number(row.amount_cents), status === 'COMPLETED' ? 'CAPTURED' : 'FAILED'],
  );
}

export async function republishCompletedPayment(db: Postgres, row: PaymentRow, visit?: MailVisit): Promise<void> {
  await db.transaction(async (client) => {
    await writePaymentEvent(client, row, 'COMPLETED', visit);
  });
}

export async function finalizePayment(
  db: Postgres,
  paymentId: string,
  status: 'COMPLETED' | 'FAILED',
  providerReference: string,
  visit?: MailVisit,
) {
  return db.transaction(async (client) => {
    const locked = await client.query<PaymentRow>('SELECT * FROM payments WHERE id=$1 FOR UPDATE', [paymentId]);
    const row = locked.rows[0];
    if (!row) return null;
    if (row.status === 'COMPLETED' || row.status === status) return row;
    const updated = await client.query<PaymentRow>(
      `UPDATE payments SET status=$2, provider_reference=$3 WHERE id=$1 RETURNING *`,
      [paymentId, status, providerReference],
    );
    const next = updated.rows[0]!;
    await writePaymentEvent(client, next, status, visit);
    return next;
  });
}

export async function expirePendingPayments(db: Postgres, holdSeconds: number, options?: PaymentRouteOptions): Promise<number> {
  const stale = await db.query<PaymentRow>(
    `SELECT * FROM payments
     WHERE status='PENDING' AND provider='SIMULATED' AND created_at < now() - make_interval(secs => $1::integer)
     ORDER BY created_at
     LIMIT 50`,
    [holdSeconds],
  );
  for (const row of stale.rows) {
    const visit = options ? await loadMailVisit(options, row.booking_id) : undefined;
    const finalized = await finalizePayment(db, row.id, 'FAILED', `hold_timeout:${row.booking_id}`, visit);
    if (options && finalized?.purpose === 'RESCHEDULE' && finalized.reschedule_start_at) {
      await settleBooking(db, options, finalized, 'FAILED').catch(() => undefined);
    }
  }
  return stale.rows.length;
}

export async function ensurePendingPayment(
  db: Postgres,
  input: { bookingId: string; userId: string; customerEmail?: string; amountCents: number; currency: string },
): Promise<void> {
  await db.query(
    `INSERT INTO payments(booking_id,user_id,customer_email,amount_cents,currency,idempotency_key,status,provider,provider_reference)
     VALUES($1,$2,$3,$4,$5,$6,'PENDING','SIMULATED','pending')
     ON CONFLICT (idempotency_key) DO NOTHING`,
    [
      input.bookingId,
      input.userId,
      input.customerEmail ?? null,
      input.amountCents,
      input.currency,
      `booking:${input.bookingId}`,
    ],
  );
}

export async function handleInventoryReserved(db: Postgres, event: unknown): Promise<void> {
  const parsed = inventoryReservedEventSchema.parse(event);
  const p = parsed.payload;
  if (!p.userId) return;
  await ensurePendingPayment(db, {
    bookingId: p.bookingId,
    userId: p.userId,
    amountCents: p.amountCents,
    currency: p.currency,
    ...(p.customerEmail ? { customerEmail: p.customerEmail } : {}),
  });
}

async function paymentForBooking(db: Postgres, bookingId: string): Promise<PaymentRow | undefined> {
  const found = await db.query<PaymentRow>(
    `SELECT * FROM payments WHERE booking_id=$1 AND purpose='BOOKING' ORDER BY created_at DESC LIMIT 1`,
    [bookingId],
  );
  return found.rows[0];
}

async function paymentForOrder(db: Postgres, bookingId: string, orderId: string): Promise<PaymentRow | undefined> {
  const found = await db.query<PaymentRow>(
    'SELECT * FROM payments WHERE booking_id=$1 AND razorpay_order_id=$2',
    [bookingId, orderId],
  );
  return found.rows[0] ?? paymentForBooking(db, bookingId);
}

async function recordGatewayEstimate(db: Postgres, options: PaymentRouteOptions, payment: PaymentRow): Promise<void> {
  if (!options.bookingServiceUrl || payment.gateway_fee_source) return;
  const response = await fetch(`${options.bookingServiceUrl.replace(/\/$/, '')}/v1/bookings/${payment.booking_id}`, {
    headers: { 'x-auth-subject': payment.booking_id, 'x-auth-roles': 'ADMIN' },
    signal: AbortSignal.timeout(3_000),
  }).catch(() => null);
  if (!response?.ok) return;
  const body = await response.json().catch(() => null) as { data?: unknown } | null;
  const rates = feeRatesFromBooking(body?.data);
  if (!rates) return;
  const estimate = gatewayFeeEstimate(Number(payment.amount_cents), rates.feeBps, rates.taxBps);
  await db.query(
    `UPDATE payments
     SET gateway_fee_cents=$2, gateway_tax_cents=$3, gateway_fee_source='ESTIMATE'
     WHERE id=$1 AND gateway_fee_source IS NULL`,
    [payment.id, estimate.feePaise, estimate.taxPaise],
  );
}

async function settleBooking(
  db: Postgres,
  options: PaymentRouteOptions,
  payment: PaymentRow,
  status: 'COMPLETED' | 'FAILED',
): Promise<void> {
  if (status === 'COMPLETED') await recordGatewayEstimate(db, options, payment).catch(() => undefined);
  if (!options.bookingServiceUrl) return;
  if (payment.purpose === 'RESCHEDULE' && payment.reschedule_start_at) {
    const response = await fetch(`${options.bookingServiceUrl.replace(/\/$/, '')}/v1/bookings/${payment.booking_id}/reschedule/settle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-auth-subject': payment.user_id ?? 'payment', 'x-auth-roles': 'ADMIN' },
      body: JSON.stringify({ startAt: new Date(payment.reschedule_start_at).toISOString(), status }),
    }).catch(() => null);
    if (status === 'COMPLETED' && response && !response.ok) {
      const failure = await response.json().catch(() => null) as { code?: string } | null;
      const notApplied = failure?.code === 'HOLD_EXPIRED' || failure?.code === 'RESCHEDULE_CHANGED' || failure?.code === 'SLOT_UNAVAILABLE';
      if (!notApplied) return;
      const original = await paymentForBooking(db, payment.booking_id);
      if (original) await recordRefund(db, original, Number(payment.amount_cents), `RESCHEDULE_UNAPPLIED:${payment.id}`).catch(() => undefined);
    }
    return;
  }
  await fetch(`${options.bookingServiceUrl.replace(/\/$/, '')}/v1/bookings/${payment.booking_id}/payment-settled`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-auth-subject': payment.user_id ?? payment.booking_id,
      'x-auth-roles': 'ADMIN',
    },
    body: JSON.stringify({
      status,
      ...(payment.customer_email ? { customerEmail: payment.customer_email } : {}),
    }),
  }).catch(() => undefined);
}

async function completeIfCaptured(
  db: Postgres,
  options: PaymentRouteOptions,
  payment: PaymentRow,
): Promise<PaymentRow | null> {
  if (!payment.razorpay_order_id || !options.gateway.findCapturedPayment) return null;
  const captured = await options.gateway.findCapturedPayment(payment.razorpay_order_id);
  if (!captured?.paymentId) return null;
  if (captured.amountCents !== undefined && captured.amountCents !== Number(payment.amount_cents)) return null;
  const visit = await loadMailVisit(options, payment.booking_id);
  const finalized = await finalizePayment(db, payment.id, 'COMPLETED', captured.paymentId, visit);
  if (finalized?.status !== 'COMPLETED') return null;
  await settleBooking(db, options, finalized, 'COMPLETED');
  return finalized;
}

export async function reconcileCapturedPayments(db: Postgres, options: PaymentRouteOptions): Promise<number> {
  const found = await db.query<PaymentRow>(
    `SELECT * FROM payments
     WHERE razorpay_order_id IS NOT NULL
       AND status IN ('PENDING', 'COMPLETED')
       AND created_at > now() - interval '3 days'
     ORDER BY created_at DESC
     LIMIT 20`,
  );
  let settled = 0;
  for (const row of found.rows) {
    try {
      let current = row;
      if (current.status === 'PENDING') {
        const finalized = await completeIfCaptured(db, options, current);
        if (!finalized) continue;
        current = finalized;
        settled += 1;
        continue;
      }
      if (!options.lookupPayableBooking || !current.user_id) {
        await settleBooking(db, options, current, 'COMPLETED');
        continue;
      }
      const booking = await options.lookupPayableBooking(current.booking_id, {
        subject: current.user_id,
        roles: new Set(['ADMIN']),
      }).catch(() => null);
      if (booking && (booking.status === 'CONFIRMED' || booking.status === 'COMPLETED')) continue;
      if (booking?.paymentStatus === 'COMPLETED') continue;
      await settleBooking(db, options, current, 'COMPLETED');
      settled += 1;
    } catch {
      // The next pass retries a provider or booking hiccup.
    }
  }
  return settled;
}

class HoldExpiredError extends Error {
  constructor() {
    super('This reservation time ran out. Choose the time again.');
  }
}

class SlotLostError extends Error {
  constructor() {
    super('This time was already taken.');
  }
}

function checkoutEmail(auth: AuthContext, booking?: { userId?: string; customerEmail?: string }): string | undefined {
  if (booking?.customerEmail) return booking.customerEmail;
  const staff = auth.roles.has('ADMIN') || auth.roles.has('STAFF');
  if (staff && booking?.userId && booking.userId !== auth.subject) return undefined;
  return auth.email;
}

async function rememberCustomerEmail(db: Postgres, payment: PaymentRow, email?: string): Promise<PaymentRow> {
  if (!email || payment.customer_email) return payment;
  await db.query(
    `UPDATE payments SET customer_email=$2 WHERE id=$1 AND customer_email IS NULL`,
    [payment.id, email],
  );
  return { ...payment, customer_email: email };
}

async function loadOrCreatePayment(
  db: Postgres,
  bookingId: string,
  auth: AuthContext,
  options: PaymentRouteOptions,
): Promise<PaymentRow | undefined> {
  const existing = await paymentForBooking(db, bookingId);
  if (existing?.status === 'COMPLETED') return existing;
  const booking = await options.lookupPayableBooking?.(bookingId, auth);
  if (booking?.holdExpiresAt && Date.parse(booking.holdExpiresAt) <= Date.now()) {
    throw new HoldExpiredError();
  }
  if (booking?.status === 'EXPIRED' || booking?.status === 'CANCELLED') {
    throw new SlotLostError();
  }
  const email = checkoutEmail(auth, booking ?? undefined);
  if (existing) return rememberCustomerEmail(db, existing, email);
  if (!booking) return undefined;
  if (booking.status !== 'PENDING_PAYMENT' && booking.status !== 'PAYMENT_FAILED') return undefined;
  const staff = auth.roles.has('ADMIN') || auth.roles.has('STAFF');
  if (!staff && booking.userId !== auth.subject) return undefined;
  await ensurePendingPayment(db, {
    bookingId: booking.id,
    userId: booking.userId,
    amountCents: booking.amountCents,
    currency: booking.currency,
    ...(email ? { customerEmail: email } : {}),
  });
  return paymentForBooking(db, bookingId);
}

function signaturesMatch(payload: string, signature: string, secret: string): boolean {
  const expected = createHmac('sha256', secret).update(payload).digest('hex');
  const received = Buffer.from(signature);
  const computed = Buffer.from(expected);
  return received.length === computed.length && timingSafeEqual(received, computed);
}

async function openPaymentGrace(options: PaymentRouteOptions, bookingId: string, auth: AuthContext) {
  if (!options.bookingServiceUrl) return;
  await fetch(`${options.bookingServiceUrl.replace(/\/$/, '')}/v1/bookings/${bookingId}/payment-window`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-auth-subject': auth.subject,
      'x-auth-roles': [...auth.roles].join(','),
    },
    body: '{}',
  }).catch(() => undefined);
}

function checkoutPayload(payment: PaymentRow, options: PaymentRouteOptions, extra: { orderId: string; provider: PaymentRow['provider']; alreadyPaid?: boolean }) {
  return {
    bookingId: payment.booking_id,
    orderId: extra.orderId,
    keyId: options.publicKeyId,
    amountCents: payment.amount_cents,
    currency: payment.currency,
    provider: extra.provider,
    ...(extra.alreadyPaid ? { alreadyPaid: true } : {}),
  };
}

export function paymentRoutes(db: Postgres, options: PaymentRouteOptions): Router {
  const router = Router();

  router.post('/webhooks/razorpay', async (req, res) => {
    const secret = options.webhookSecret;
    if (!secret) {
      return res.status(503).json({ success: false, message: 'Razorpay webhook secret is not configured', code: 'WEBHOOK_UNAVAILABLE' });
    }
    const payload = (req as RequestWithRawBody).rawBody ?? JSON.stringify(req.body ?? {});
    const signature = String(req.header('x-razorpay-signature') ?? '');
    if (!signature || !signaturesMatch(payload, signature, secret)) {
      return res.status(401).json({ success: false, message: 'Invalid webhook signature', code: 'INVALID_WEBHOOK_SIGNATURE' });
    }
    const body = req.body as {
      id?: string;
      event?: string;
      payload?: { payment?: { entity?: { id?: string; order_id?: string; amount?: number } } };
    };
    const orderId = body.payload?.payment?.entity?.order_id;
    const paymentRef = body.payload?.payment?.entity?.id ?? `rzp_${randomUUID()}`;
    const eventId = body.id || `${orderId ?? 'none'}:${body.event ?? 'unknown'}:${paymentRef}`;
    await db.query(
      `INSERT INTO webhook_events(provider, event_id, event_type, payload, signature_valid, processing_status)
       VALUES('RAZORPAY',$1,$2,$3::jsonb,true,'RECEIVED')
       ON CONFLICT (event_id) DO NOTHING`,
      [eventId, body.event ?? 'unknown', payload],
    );
    if (!orderId) {
      return res.status(202).json({ success: true, data: { ignored: true } });
    }
    const existing = await db.query<PaymentRow>('SELECT * FROM payments WHERE razorpay_order_id=$1', [orderId]);
    const row = existing.rows[0];
    if (!row) {
      return res.status(202).json({ success: true, data: { ignored: true } });
    }
    const visit = await loadMailVisit(options, row.booking_id);
    if (body.event === 'payment.captured') {
      const finalized = await finalizePayment(db, row.id, 'COMPLETED', paymentRef, visit);
      if (finalized?.status === 'COMPLETED') await settleBooking(db, options, finalized, 'COMPLETED');
    } else if (body.event === 'payment.failed') {
      const finalized = await finalizePayment(db, row.id, 'FAILED', paymentRef, visit);
      if (finalized?.status === 'FAILED') await settleBooking(db, options, finalized, 'FAILED');
    }
    return res.status(200).json({ success: true, data: { received: true } });
  });

  router.post('/orders', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    const input = createPaymentOrderSchema.parse(req.body);
    let payment;
    try {
      payment = await loadOrCreatePayment(db, input.bookingId, auth, options);
    } catch (error) {
      if (error instanceof HoldExpiredError || error instanceof SlotLostError) {
        const existing = await paymentForBooking(db, input.bookingId);
        const paid = existing ? await completeIfCaptured(db, options, existing) : null;
        if (paid) {
          return res.json({
            success: true,
            data: checkoutPayload(paid, options, {
              orderId: paid.razorpay_order_id || existing?.razorpay_order_id || paid.id,
              provider: paid.provider,
              alreadyPaid: true,
            }),
          });
        }
        const code = error instanceof HoldExpiredError ? 'HOLD_EXPIRED' : 'SLOT_LOST';
        return res.status(409).json({ success: false, message: error.message, code });
      }
      throw error;
    }
    if (!payment) {
      return res.status(404).json({ success: false, message: 'No payable booking was found', code: 'PAYMENT_NOT_FOUND' });
    }
    const staff = auth.roles.has('ADMIN') || auth.roles.has('STAFF');
    if (!staff && payment.user_id !== auth.subject) {
      return res.status(403).json({ success: false, message: 'You can only pay for your own booking', code: 'PAYMENT_FORBIDDEN' });
    }
    if (payment.status === 'COMPLETED') {
      await republishCompletedPayment(db, payment, await loadMailVisit(options, payment.booking_id));
      await settleBooking(db, options, payment, 'COMPLETED');
      return res.json({
        success: true,
        data: checkoutPayload(payment, options, {
          orderId: payment.razorpay_order_id || payment.provider_reference || payment.id,
          provider: payment.provider,
          alreadyPaid: true,
        }),
      });
    }
    if (payment.status === 'FAILED' && payment.purpose !== 'RESCHEDULE') {
      const reopened = await db.query<PaymentRow>(
        `UPDATE payments
         SET status='PENDING', razorpay_order_id=NULL, provider_reference='pending'
         WHERE id=$1 AND status='FAILED'
         RETURNING *`,
        [payment.id],
      );
      if (reopened.rows[0]) payment = reopened.rows[0];
    }
    if (payment.status !== 'PENDING') {
      return res.status(409).json({
        success: false,
        message: `This payment is already ${payment.status.toLowerCase()}`,
        code: 'PAYMENT_NOT_PENDING',
        data: publicPayment(payment),
      });
    }
    if (payment.razorpay_order_id) {
      const paid = await completeIfCaptured(db, options, payment);
      if (paid) {
        return res.json({
          success: true,
          data: checkoutPayload(paid, options, {
            orderId: paid.razorpay_order_id || payment.razorpay_order_id,
            provider: paid.provider,
            alreadyPaid: true,
          }),
        });
      }
      return res.json({
        success: true,
        data: checkoutPayload(payment, options, {
          orderId: payment.razorpay_order_id,
          provider: payment.provider,
        }),
      });
    }
    try {
      const session = await options.gateway.createOrder({
        amountCents: payment.amount_cents,
        currency: payment.currency,
        receipt: payment.booking_id,
        notes: { bookingId: payment.booking_id },
      });
      await db.query(
        `UPDATE payments SET razorpay_order_id=$2, provider=$3 WHERE id=$1 AND razorpay_order_id IS NULL`,
        [payment.id, session.orderId, session.provider],
      );
      await openPaymentGrace(options, payment.booking_id, auth);
      return res.status(201).json({
        success: true,
        data: checkoutPayload(payment, options, {
          orderId: session.orderId,
          provider: session.provider,
        }),
      });
    } catch (error) {
      return res.status(502).json({
        success: false,
        message: error instanceof Error ? error.message : 'Payment provider unavailable',
        code: 'PROVIDER_UNAVAILABLE',
      });
    }
  });

  router.post('/orders/:bookingId/simulate', requireAuth, async (req, res) => {
    if (options.allowSimulate === false) {
      return res.status(404).json({ success: false, message: 'Not found', code: 'NOT_FOUND' });
    }
    const auth = readAuthContext(req)!;
    const input = simulatePaymentSchema.parse(req.body ?? {});
    const payment = await loadOrCreatePayment(db, String(req.params.bookingId), auth, options);
    if (!payment) {
      return res.status(404).json({ success: false, message: 'No payable booking was found', code: 'PAYMENT_NOT_FOUND' });
    }
    const staff = auth.roles.has('ADMIN') || auth.roles.has('STAFF');
    if (!staff && payment.user_id !== auth.subject) {
      return res.status(403).json({ success: false, message: 'You can only pay for your own booking', code: 'PAYMENT_FORBIDDEN' });
    }
    const provider = new SimulatedPaymentProvider();
    const outcome = provider.charge(input.outcome);
    const finalized = await finalizePayment(
      db,
      payment.id,
      outcome.succeeded ? 'COMPLETED' : 'FAILED',
      outcome.reference,
      await loadMailVisit(options, payment.booking_id),
    );
    if (!finalized) {
      return res.status(404).json({ success: false, message: 'Payment not found', code: 'PAYMENT_NOT_FOUND' });
    }
    if (finalized.status === 'COMPLETED' || finalized.status === 'FAILED') {
      await settleBooking(db, options, finalized, finalized.status);
    }
    return res.json({ success: true, data: publicPayment(finalized) });
  });

  router.post('/orders/:bookingId/confirm', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    const input = confirmRazorpayPaymentSchema.parse(req.body ?? {});
    const secret = options.keySecret;
    if (!secret) {
      return res.status(503).json({ success: false, message: 'Razorpay key secret is not configured', code: 'CONFIRM_UNAVAILABLE' });
    }
    const payment = await paymentForOrder(db, String(req.params.bookingId), input.orderId);
    if (!payment) {
      return res.status(404).json({ success: false, message: 'No payable booking was found', code: 'PAYMENT_NOT_FOUND' });
    }
    const staff = auth.roles.has('ADMIN') || auth.roles.has('STAFF');
    if (!staff && payment.user_id !== auth.subject) {
      return res.status(403).json({ success: false, message: 'You can only pay for your own booking', code: 'PAYMENT_FORBIDDEN' });
    }
    if (!payment.razorpay_order_id || payment.razorpay_order_id !== input.orderId) {
      return res.status(409).json({ success: false, message: 'Checkout order does not match this booking', code: 'ORDER_MISMATCH' });
    }
    if (!signaturesMatch(`${input.orderId}|${input.paymentId}`, input.signature, secret)) {
      return res.status(401).json({ success: false, message: 'Invalid checkout signature', code: 'INVALID_CHECKOUT_SIGNATURE' });
    }
    await rememberCustomerEmail(db, payment, checkoutEmail(auth, { userId: payment.user_id ?? undefined }));
    if (options.gateway.findCapturedPayment) {
      const captured = await options.gateway.findCapturedPayment(input.orderId);
      if (!captured || captured.paymentId !== input.paymentId) {
        return res.status(409).json({ success: false, message: 'Captured payment does not match this checkout', code: 'PAYMENT_NOT_CAPTURED' });
      }
      if (captured.amountCents !== undefined && captured.amountCents !== Number(payment.amount_cents)) {
        return res.status(409).json({ success: false, message: 'Captured amount does not match the booking', code: 'AMOUNT_MISMATCH' });
      }
    }
    await db.query(
      `UPDATE payments SET razorpay_payment_id=$2, amount_verified_at=now() WHERE id=$1 AND razorpay_payment_id IS NULL`,
      [payment.id, input.paymentId],
    );
    const finalized = await finalizePayment(db, payment.id, 'COMPLETED', input.paymentId, await loadMailVisit(options, payment.booking_id));
    if (!finalized || finalized.status !== 'COMPLETED') {
      return res.status(404).json({ success: false, message: 'Payment not found', code: 'PAYMENT_NOT_FOUND' });
    }
    await settleBooking(db, options, finalized, 'COMPLETED');
    return res.json({ success: true, data: publicPayment(finalized) });
  });

  router.get('/payments/by-booking/:bookingId/list', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    const rows = await db.query<PaymentRow>(
      'SELECT * FROM payments WHERE booking_id=$1 ORDER BY created_at',
      [req.params.bookingId],
    );
    const staff = auth.roles.has('ADMIN') || auth.roles.has('STAFF');
    const visible = rows.rows.filter((row) => staff || row.user_id === auth.subject);
    if (!staff && rows.rows.length > 0 && visible.length === 0) {
      return res.status(403).json({ success: false, message: 'Payment not found', code: 'PAYMENT_FORBIDDEN' });
    }
    return res.json({ success: true, data: visible.map((row) => publicPayment(row, staff)) });
  });
  router.get('/refunds/by-booking/:bookingId', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const rows = await db.query(
      `SELECT id, payment_id, amount_cents, currency, status, reason, created_at
       FROM refunds WHERE booking_id=$1 ORDER BY created_at`,
      [req.params.bookingId],
    );
    res.json({
      success: true,
      data: (rows.rows as Array<Record<string, unknown>>).map((row) => ({
        id: String(row.id),
        paymentId: String(row.payment_id),
        amountCents: Number(row.amount_cents),
        currency: String(row.currency).trim(),
        status: String(row.status),
        reason: row.reason ? String(row.reason) : null,
        createdAt: new Date(String(row.created_at)).toISOString(),
      })),
    });
  });
  router.get('/payments/by-booking/:bookingId', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    const found = await db.query<PaymentRow>(
      'SELECT * FROM payments WHERE booking_id=$1 ORDER BY created_at DESC LIMIT 1',
      [req.params.bookingId],
    );
    const row = found.rows[0];
    if (!row) return res.status(404).json({ success: false, message: 'Payment not found' });
    const staff = auth.roles.has('ADMIN') || auth.roles.has('STAFF');
    if (!staff && row.user_id !== auth.subject) {
      return res.status(403).json({ success: false, message: 'Payment not found', code: 'PAYMENT_FORBIDDEN' });
    }
    return res.json({ success: true, data: publicPayment(row, staff) });
  });

  router.get('/payments/:id', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const row = (await db.query<PaymentRow>('SELECT * FROM payments WHERE id=$1', [req.params.id])).rows[0];
    if (!row) return res.status(404).json({ success: false, message: 'Payment not found' });
    return res.json({ success: true, data: publicPayment(row, true) });
  });
  router.get('/payments/:id/events', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const rows = await db.query('SELECT * FROM payment_events WHERE payment_id=$1 ORDER BY created_at', [req.params.id]);
    return res.json({ success: true, data: rows.rows });
  });
  router.post('/reschedule-orders', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const input = z.object({
      bookingId: z.uuid(),
      userId: z.uuid(),
      amountCents: z.number().int().positive(),
      currency: z.string().length(3),
      startAt: z.iso.datetime(),
      customerEmail: z.email().optional(),
    }).parse(req.body);
    const pending = (await db.query<PaymentRow>(
      `SELECT * FROM payments WHERE booking_id=$1 AND purpose='RESCHEDULE' AND status='PENDING' AND reschedule_start_at=$2 AND amount_cents=$3 ORDER BY created_at DESC LIMIT 1`,
      [input.bookingId, input.startAt, input.amountCents],
    )).rows[0];
    const created = pending ?? (await db.query<PaymentRow>(
      `INSERT INTO payments(booking_id,user_id,customer_email,amount_cents,currency,idempotency_key,status,provider,provider_reference,purpose,reschedule_start_at)
       VALUES($1,$2,$3,$4,$5,$6,'PENDING','SIMULATED','pending','RESCHEDULE',$7) RETURNING *`,
      [input.bookingId, input.userId, input.customerEmail ?? null, input.amountCents, input.currency, `reschedule:${input.bookingId}:${randomUUID()}`, input.startAt],
    )).rows[0];
    const payment = created ? await rememberCustomerEmail(db, created, input.customerEmail) : undefined;
    if (!payment) return res.status(500).json({ success: false, message: 'The extra payment could not be created', code: 'PAYMENT_UNAVAILABLE' });
    if (payment.razorpay_order_id) {
      return res.json({ success: true, data: checkoutPayload(payment, options, { orderId: payment.razorpay_order_id, provider: payment.provider }) });
    }
    try {
      const session = await options.gateway.createOrder({
        amountCents: payment.amount_cents,
        currency: payment.currency,
        receipt: payment.booking_id.slice(0, 40),
        notes: { bookingId: payment.booking_id, purpose: 'RESCHEDULE' },
      });
      await db.query(
        `UPDATE payments SET razorpay_order_id=$2, provider=$3 WHERE id=$1 AND razorpay_order_id IS NULL`,
        [payment.id, session.orderId, session.provider],
      );
      return res.status(201).json({ success: true, data: checkoutPayload(payment, options, { orderId: session.orderId, provider: session.provider }) });
    } catch (error) {
      return res.status(502).json({ success: false, message: error instanceof Error ? error.message : 'Payment provider unavailable', code: 'PROVIDER_UNAVAILABLE' });
    }
  });
  router.post('/reschedule-orders/:bookingId/simulate', requireAuth, async (req, res) => {
    if (options.allowSimulate === false) {
      return res.status(404).json({ success: false, message: 'Not found', code: 'NOT_FOUND' });
    }
    const auth = readAuthContext(req)!;
    const payment = (await db.query<PaymentRow>(
      `SELECT * FROM payments WHERE booking_id=$1 AND purpose='RESCHEDULE' AND status='PENDING' ORDER BY created_at DESC LIMIT 1`,
      [req.params.bookingId],
    )).rows[0];
    if (!payment) return res.status(404).json({ success: false, message: 'No extra payment is waiting', code: 'PAYMENT_NOT_FOUND' });
    if (!auth.roles.has('ADMIN') && !auth.roles.has('STAFF') && payment.user_id !== auth.subject) {
      return res.status(403).json({ success: false, message: 'You can only pay for your own booking', code: 'PAYMENT_FORBIDDEN' });
    }
    const outcome = new SimulatedPaymentProvider().charge('SUCCEED');
    const finalized = await finalizePayment(db, payment.id, 'COMPLETED', outcome.reference, await loadMailVisit(options, payment.booking_id));
    if (!finalized) return res.status(404).json({ success: false, message: 'Payment not found', code: 'PAYMENT_NOT_FOUND' });
    await settleBooking(db, options, finalized, 'COMPLETED');
    return res.json({ success: true, data: publicPayment(finalized) });
  });
  router.post('/refunds', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const bookingId = String(req.body?.bookingId ?? '');
    const amountCents = Number(req.body?.amountCents);
    const reason = String(req.body?.reason ?? 'STAFF_REFUND');
    if (!bookingId || !Number.isInteger(amountCents) || amountCents <= 0) {
      return res.status(400).json({ success: false, message: 'bookingId and amountCents are required', code: 'VALIDATION_ERROR' });
    }
    const payment = await paymentForBooking(db, bookingId);
    if (!payment) return res.status(404).json({ success: false, message: 'Payment not found', code: 'PAYMENT_NOT_FOUND' });
    const suppliedPaid = Number(req.body?.cashPaidCents);
    const cashPaidCents = Number.isInteger(suppliedPaid) && suppliedPaid >= amountCents ? suppliedPaid : undefined;
    const created = await recordRefund(db, payment, amountCents, reason, cashPaidCents);
    return res.status(201).json({ success: true, data: created });
  });
  return router;
}

async function recordRefund(db: Postgres, payment: PaymentRow, amountCents: number, reason: string, cashPaidCents?: number) {
  if (reason.startsWith('RESCHEDULE') || reason.startsWith('CANCELLATION')) {
    const existing = await db.query(
      `SELECT * FROM refunds WHERE booking_id=$1 AND reason=$2 LIMIT 1`,
      [payment.booking_id, reason],
    );
    if (existing.rows[0]) return existing.rows[0];
  }
  return db.transaction(async (client) => {
    const created = await client.query(
      `INSERT INTO refunds(payment_id, booking_id, amount_cents, currency, status, reason)
       VALUES($1,$2,$3,$4,'REFUND_PENDING',$5) RETURNING *`,
      [payment.id, payment.booking_id, amountCents, payment.currency, reason],
    );
    const row = created.rows[0] as { id: string };
    const event = paymentRefundedEventSchema.parse({
      eventId: randomUUID(),
      eventType: eventTypes.paymentRefunded,
      version: 1,
      occurredAt: new Date().toISOString(),
      correlationId: payment.booking_id,
      producer: 'payment',
      payload: {
        refundId: row.id,
        paymentId: payment.id,
        bookingId: payment.booking_id,
        amountCents,
        cashPaidCents: cashPaidCents && cashPaidCents >= amountCents ? cashPaidCents : Number(payment.amount_cents),
        currency: String(payment.currency).trim(),
        reason,
      },
    });
    await client.query('INSERT INTO outbox(event_id,topic,payload) VALUES($1,$2,$3)', [event.eventId, event.eventType, event]);
    return created.rows[0];
  });
}
