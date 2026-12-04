import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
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

function publicPayment(row: PaymentRow) {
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
  };
}

async function writePaymentEvent(client: PoolClient, row: PaymentRow, status: 'COMPLETED' | 'FAILED') {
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
      ...(row.customer_email ? { customerEmail: row.customer_email } : {}),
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

export async function republishCompletedPayment(db: Postgres, row: PaymentRow): Promise<void> {
  await db.transaction(async (client) => {
    await writePaymentEvent(client, row, 'COMPLETED');
  });
}

export async function finalizePayment(
  db: Postgres,
  paymentId: string,
  status: 'COMPLETED' | 'FAILED',
  providerReference: string,
) {
  return db.transaction(async (client) => {
    const locked = await client.query<PaymentRow>('SELECT * FROM payments WHERE id=$1 FOR UPDATE', [paymentId]);
    const row = locked.rows[0];
    if (!row) return null;
    if (row.status === 'COMPLETED' || row.status === 'FAILED') return row;
    const updated = await client.query<PaymentRow>(
      `UPDATE payments SET status=$2, provider_reference=$3 WHERE id=$1 RETURNING *`,
      [paymentId, status, providerReference],
    );
    const next = updated.rows[0]!;
    await writePaymentEvent(client, next, status);
    return next;
  });
}

export async function expirePendingPayments(db: Postgres, holdSeconds: number): Promise<number> {
  const stale = await db.query<PaymentRow>(
    `SELECT * FROM payments
     WHERE status='PENDING' AND provider='SIMULATED' AND created_at < now() - make_interval(secs => $1::integer)
     ORDER BY created_at
     LIMIT 50`,
    [holdSeconds],
  );
  for (const row of stale.rows) {
    await finalizePayment(db, row.id, 'FAILED', `hold_timeout:${row.booking_id}`);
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
    'SELECT * FROM payments WHERE booking_id=$1 ORDER BY created_at DESC LIMIT 1',
    [bookingId],
  );
  return found.rows[0];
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

async function loadOrCreatePayment(
  db: Postgres,
  bookingId: string,
  auth: AuthContext,
  options: PaymentRouteOptions,
): Promise<PaymentRow | undefined> {
  const booking = await options.lookupPayableBooking?.(bookingId, auth);
  if (booking?.holdExpiresAt && Date.parse(booking.holdExpiresAt) <= Date.now()) {
    throw new HoldExpiredError();
  }
  if (booking?.status === 'EXPIRED' || booking?.status === 'CANCELLED') {
    throw new SlotLostError();
  }
  const existing = await paymentForBooking(db, bookingId);
  if (existing) return existing;
  if (!booking) return undefined;
  if (booking.status !== 'PENDING_PAYMENT' && booking.status !== 'PAYMENT_FAILED') return undefined;
  const staff = auth.roles.has('ADMIN') || auth.roles.has('STAFF');
  if (!staff && booking.userId !== auth.subject) return undefined;
  await ensurePendingPayment(db, {
    bookingId: booking.id,
    userId: booking.userId,
    amountCents: booking.amountCents,
    currency: booking.currency,
    ...(booking.customerEmail ? { customerEmail: booking.customerEmail } : {}),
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
    if (body.event === 'payment.captured' && options.lookupPayableBooking && row.user_id) {
      const booking = await options.lookupPayableBooking(row.booking_id, {
        subject: row.user_id,
        roles: new Set(['ADMIN']),
      });
      const expired = booking?.status === 'EXPIRED'
        || (booking?.holdExpiresAt ? Date.parse(booking.holdExpiresAt) <= Date.now() : false);
      if (expired) {
        await recordRefund(db, row, Number(row.amount_cents), 'LATE_CAPTURE');
        return res.status(200).json({ success: true, data: { received: true, refund: 'REFUND_PENDING' } });
      }
    }
    if (body.event === 'payment.captured') {
      await finalizePayment(db, row.id, 'COMPLETED', paymentRef);
    } else if (body.event === 'payment.failed') {
      await finalizePayment(db, row.id, 'FAILED', paymentRef);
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
      if (error instanceof HoldExpiredError) {
        return res.status(409).json({ success: false, message: error.message, code: 'HOLD_EXPIRED' });
      }
      if (error instanceof SlotLostError) {
        return res.status(409).json({ success: false, message: error.message, code: 'SLOT_LOST' });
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
      await republishCompletedPayment(db, payment);
      return res.json({
        success: true,
        data: checkoutPayload(payment, options, {
          orderId: payment.razorpay_order_id || payment.provider_reference || payment.id,
          provider: payment.provider,
          alreadyPaid: true,
        }),
      });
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
      const captured = await options.gateway.findCapturedPayment?.(payment.razorpay_order_id);
      if (captured) {
        await finalizePayment(db, payment.id, 'COMPLETED', captured.paymentId);
        return res.json({
          success: true,
          data: checkoutPayload(payment, options, {
            orderId: payment.razorpay_order_id,
            provider: payment.provider,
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
    );
    if (!finalized) {
      return res.status(404).json({ success: false, message: 'Payment not found', code: 'PAYMENT_NOT_FOUND' });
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
    let payment;
    try {
      payment = await loadOrCreatePayment(db, String(req.params.bookingId), auth, options);
    } catch (error) {
      if (error instanceof HoldExpiredError) {
        return res.status(409).json({ success: false, message: error.message, code: 'HOLD_EXPIRED' });
      }
      if (error instanceof SlotLostError) {
        const existing = await paymentForBooking(db, String(req.params.bookingId));
        if (existing) {
          await recordRefund(db, existing, Number(existing.amount_cents), 'SLOT_LOST');
        }
        return res.status(409).json({ success: false, message: error.message, code: 'SLOT_LOST' });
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
    if (!payment.razorpay_order_id || payment.razorpay_order_id !== input.orderId) {
      return res.status(409).json({ success: false, message: 'Checkout order does not match this booking', code: 'ORDER_MISMATCH' });
    }
    if (!signaturesMatch(`${input.orderId}|${input.paymentId}`, input.signature, secret)) {
      return res.status(401).json({ success: false, message: 'Invalid checkout signature', code: 'INVALID_CHECKOUT_SIGNATURE' });
    }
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
    const finalized = await finalizePayment(db, payment.id, 'COMPLETED', input.paymentId);
    if (!finalized) {
      return res.status(404).json({ success: false, message: 'Payment not found', code: 'PAYMENT_NOT_FOUND' });
    }
    return res.json({ success: true, data: publicPayment(finalized) });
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
    return res.json({ success: true, data: publicPayment(row) });
  });

  router.get('/payments/:id', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const row = (await db.query<PaymentRow>('SELECT * FROM payments WHERE id=$1', [req.params.id])).rows[0];
    if (!row) return res.status(404).json({ success: false, message: 'Payment not found' });
    return res.json({ success: true, data: publicPayment(row) });
  });
  router.get('/payments/:id/events', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const rows = await db.query('SELECT * FROM payment_events WHERE payment_id=$1 ORDER BY created_at', [req.params.id]);
    return res.json({ success: true, data: rows.rows });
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
    const created = await recordRefund(db, payment, amountCents, reason);
    return res.status(201).json({ success: true, data: created });
  });
  return router;
}

async function recordRefund(db: Postgres, payment: PaymentRow, amountCents: number, reason: string) {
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
        cashPaidCents: Number(payment.amount_cents),
        currency: String(payment.currency).trim(),
        reason,
      },
    });
    await client.query('INSERT INTO outbox(event_id,topic,payload) VALUES($1,$2,$3)', [event.eventId, event.eventType, event]);
    return created.rows[0];
  });
}
