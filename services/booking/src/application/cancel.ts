import { randomUUID } from 'node:crypto';
import type { Request, Response, Router } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import {
  bookingCancellationAcceptedEventSchema,
  bookingCancellationRejectedEventSchema,
  bookingCancellationRequestedEventSchema,
  bookingCancelledEventSchema,
  eventTypes,
} from '@arcade/contracts';
import { readAuthContext, requireAnyRole, requireAuth } from '@arcade/service-auth';
import type { Postgres } from '../adapters/postgres';
import type { PartyCatalog } from '../adapters/catalog';
import type { SlotAvailability } from '../adapters/inventory';
import type { LoyaltyClient } from '../adapters/loyalty';
import {
  cancellationKind,
  cancellationMessage,
  cancellationReasonCodes,
  cancellationReasonLabel,
  insideCancellationWindow,
  visitHasPassed,
  overrideAllowed,
  quoteCancellation,
  releasesRedeemedOffer,
} from '../domain/cancel';
import { issueDocument } from './documents';
import type { DocumentSources } from './receiptSnapshot';
import { releaseOfferUses } from './offers';

type Deps = {
  db: Postgres;
  inventory: SlotAvailability;
  parties?: PartyCatalog;
  loyalty?: LoyaltyClient;
  paymentServiceUrl?: string;
  documentSources?: DocumentSources;
};

type BookingRow = {
  id: string;
  user_id: string;
  machine_id: string | null;
  status: string;
  payment_status: string;
  start_at: Date | string;
  duration_minutes: number;
  package_code: string | null;
  guest_count: number | null;
  currency: string;
  loyalty_redemption_id: string | null;
  booking_number?: string | null;
};

type RequestRow = {
  id: string;
  booking_id: string;
  status: string;
  reason_code: string;
  note: string | null;
  requested_by: string;
  decided_by: string | null;
  cutoff_hours: number;
  mode: string;
  fee_percent: number;
  fee_cents: number;
  refund_cents: number;
  currency: string;
  refund_id: string | null;
  decision_note: string | null;
  created_at: Date | string;
  decided_at: Date | string | null;
};

type Policy = {
  cutoffHours: number;
  mode: 'AUTO' | 'APPROVAL';
  feePercent: number;
};

type Cash = {
  captured: number;
  pending: number;
  currency: string;
  email?: string;
};

class CancelError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

const submitSchema = z.object({
  reasonCode: z.enum(cancellationReasonCodes),
  note: z.string().trim().max(500).optional(),
  refundCents: z.number().int().min(0).optional(),
});

const decideSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  note: z.string().trim().max(500).optional(),
  refundCents: z.number().int().min(0).optional(),
});

export function registerCancellationRoutes(router: Router, deps: Deps) {
  router.post('/bookings/:id/cancel', requireAuth, async (req, res) => {
    try {
      const view = await submitCancellation(deps, req);
      res.status(view.created ? 201 : 200).json({ success: true, data: view.data });
    } catch (error) {
      sendCancelError(res, error);
    }
  });

  router.get('/bookings/:id/cancellations', requireAuth, async (req, res) => {
    try {
      const booking = await loadBooking(deps, req);
      const rows = await deps.db.query<RequestRow>(
        `SELECT * FROM booking_cancellations WHERE booking_id=$1 ORDER BY created_at`,
        [booking.id],
      );
      res.json({ success: true, data: rows.rows.map(present) });
    } catch (error) {
      sendCancelError(res, error);
    }
  });

  router.post('/bookings/:id/cancellations/:requestId/decide', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    try {
      const view = await decideCancellation(deps, req);
      res.json({ success: true, data: view });
    } catch (error) {
      sendCancelError(res, error);
    }
  });
}

async function submitCancellation(deps: Deps, req: Request) {
  const auth = actor(req);
  const booking = await loadBooking(deps, req, auth);
  const body = submitSchema.parse(req.body ?? {});
  const staff = isStaff(auth);
  if (booking.status === 'CANCELLED') {
    return { created: false, data: await replay(deps, booking) };
  }
  if (booking.status === 'COMPLETED') throw new CancelError(409, 'BOOKING_COMPLETED', 'A completed visit cannot be cancelled');
  if (booking.status === 'EXPIRED') throw new CancelError(409, 'BOOKING_EXPIRED', 'This booking has already expired');
  const open = await findOpen(deps.db, booking.id);
  if (open) return { created: false, data: present(open) };
  const latest = await findLatest(deps.db, booking.id);
  if (latest?.status === 'REJECTED' && !staff) {
    throw new CancelError(409, 'CANCELLATION_REJECTED', 'This cancellation request was rejected');
  }
  if (visitHasPassed(new Date(booking.start_at).toISOString(), new Date())) {
    throw new CancelError(409, 'VISIT_PASSED', 'This booking time has already passed');
  }
  const kind = cancellationKind(booking.status);
  if (kind === 'closed') throw new CancelError(409, 'BOOKING_NOT_CANCELLABLE', 'This booking cannot be cancelled');
  const paid = kind === 'paid';
  const policy = await loadPolicy(deps.parties);
  const cash = paid ? await loadCash(deps, booking) : emptyCash(booking);
  const net = Math.max(0, cash.captured - cash.pending);
  const override = staff && paid ? body.refundCents : undefined;
  const blocked = overrideAllowed(staff, override, net);
  if (blocked) throw new CancelError(400, 'REFUND_OVERRIDE', blocked);
  const inside = insideCancellationWindow(new Date(booking.start_at).toISOString(), new Date(), policy.cutoffHours);
  const quote = quoteCancellation({
    paid,
    capturedCents: cash.captured,
    pendingRefundCents: cash.pending,
    feePercent: policy.feePercent,
    insideWindow: inside,
    staff,
    overrideCents: override,
  });
  if (quote.closed) throw new CancelError(409, 'CANCEL_CLOSED', 'This visit can no longer be cancelled online');
  const email = customerEmail(auth, booking, cash.email);
  const note = body.note?.trim() || null;
  if (paid && !staff && policy.mode === 'APPROVAL') {
    const requested = await insertRequest(deps, booking, {
      reasonCode: body.reasonCode,
      note,
      requestedBy: auth.subject,
      policy,
      feeCents: quote.feeCents,
      refundCents: quote.refundCents,
      currency: cash.currency,
      email,
    });
    return { created: requested.created, data: present(requested.row) };
  }
  const applied = await applyCancellation(deps, booking, {
    requestId: randomUUID(),
    existing: false,
    actorId: auth.subject,
    reasonCode: body.reasonCode,
    note,
    requestedBy: auth.subject,
    policy,
    feeCents: quote.feeCents,
    refundCents: quote.refundCents,
    currency: cash.currency,
    email,
    captured: cash.captured,
    paid,
  });
  return { created: true, data: applied };
}

async function decideCancellation(deps: Deps, req: Request) {
  const auth = actor(req);
  const booking = await loadBooking(deps, req, auth);
  const requestId = z.uuid().safeParse(req.params.requestId);
  if (!requestId.success) throw new CancelError(400, 'VALIDATION_ERROR', 'That cancellation was not found');
  const body = decideSchema.parse(req.body ?? {});
  const current = await findOne(deps.db, booking.id, requestId.data);
  if (!current) throw new CancelError(404, 'CANCELLATION_NOT_FOUND', 'That cancellation was not found');
  if (current.status !== 'REQUESTED') throw new CancelError(409, 'CANCELLATION_DECIDED', 'That cancellation has already been decided');
  const email = await emailFor(deps, auth, booking);
  if (body.decision === 'REJECT') {
    const row = await rejectRequest(deps, booking, current, auth.subject, body.note?.trim() || null, email);
    return present(row);
  }
  if (booking.status !== 'CONFIRMED') {
    throw new CancelError(409, 'BOOKING_NOT_CANCELLABLE', 'This visit can no longer be cancelled');
  }
  const cash = await loadCash(deps, booking);
  const net = Math.max(0, cash.captured - cash.pending);
  const blocked = overrideAllowed(true, body.refundCents, net);
  if (blocked) throw new CancelError(400, 'REFUND_OVERRIDE', blocked);
  const refundCents = body.refundCents != null ? body.refundCents : Math.min(Number(current.refund_cents), net);
  const feeCents = Math.max(0, net - refundCents);
  return applyCancellation(deps, booking, {
    requestId: current.id,
    existing: true,
    actorId: auth.subject,
    reasonCode: current.reason_code,
    note: current.note,
    requestedBy: current.requested_by,
    policy: {
      cutoffHours: Number(current.cutoff_hours),
      mode: current.mode === 'APPROVAL' ? 'APPROVAL' : 'AUTO',
      feePercent: Number(current.fee_percent),
    },
    feeCents,
    refundCents,
    currency: cash.currency,
    email: email ?? customerEmail(auth, booking, cash.email),
    captured: cash.captured,
    paid: true,
    decisionNote: body.note?.trim() || null,
  });
}

async function applyCancellation(deps: Deps, booking: BookingRow, input: {
  requestId: string;
  existing: boolean;
  actorId: string;
  reasonCode: string;
  note: string | null;
  requestedBy: string;
  policy: Policy;
  feeCents: number;
  refundCents: number;
  currency: string;
  email?: string;
  captured: number;
  paid: boolean;
  decisionNote?: string | null;
}) {
  const saved = await deps.db.transaction(async (client) => {
    const locked = await client.query<BookingRow>(`SELECT ${bookingColumns} FROM bookings WHERE id=$1 FOR UPDATE`, [booking.id]);
    const current = locked.rows[0];
    if (!current) throw new CancelError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
    if (current.status === 'CANCELLED' || current.status === 'COMPLETED') {
      throw new CancelError(409, 'BOOKING_NOT_CANCELLABLE', 'This booking cannot be cancelled');
    }
    const row = input.existing
      ? await updateApplied(client, input)
      : await insertApplied(client, booking.id, input);
    const cancelled = await client.query(
      `UPDATE bookings SET status='CANCELLED' WHERE id=$1 AND status=$2 RETURNING id`,
      [booking.id, current.status],
    );
    if (!cancelled.rowCount) throw new CancelError(409, 'BOOKING_NOT_CANCELLABLE', 'This booking cannot be cancelled');
    if (!input.paid) {
      await releaseOfferUses(sqlOf(client), { bookingId: booking.id, fromStatus: 'RESERVED' });
    } else if (releasesRedeemedOffer(input.captured, input.refundCents)) {
      await releaseOfferUses(sqlOf(client), { bookingId: booking.id, fromStatus: 'REDEEMED' });
    }
    await publishCancelled(client, current);
    if (input.refundCents <= 0) {
      await publishNotice(client, 'accepted', current, input.reasonCode, input.note, input.email, input.refundCents, input.currency);
    }
    return { row, booking: current };
  });
  await releaseMachine(deps, booking.id);
  if (!input.paid && booking.loyalty_redemption_id && deps.loyalty) {
    await deps.loyalty.release(booking.loyalty_redemption_id).catch(() => undefined);
  }
  const finished = await finishRefund(deps, saved.row, input.refundCents, input.captured);
  if (input.refundCents > 0) {
    await deps.db.transaction(async (client) => {
      await publishNotice(
        client,
        'accepted',
        saved.booking,
        input.reasonCode,
        input.note,
        input.email,
        input.refundCents,
        input.currency,
        finished.creditNoteNumber,
      );
    });
  }
  return finished;
}

async function insertRequest(deps: Deps, booking: BookingRow, input: {
  reasonCode: string;
  note: string | null;
  requestedBy: string;
  policy: Policy;
  feeCents: number;
  refundCents: number;
  currency: string;
  email?: string;
}): Promise<{ row: RequestRow; created: boolean }> {
  try {
    const row = await deps.db.transaction(async (client) => {
      const locked = await client.query<{ status: string }>(`SELECT status FROM bookings WHERE id=$1 FOR UPDATE`, [booking.id]);
      if (locked.rows[0]?.status !== 'CONFIRMED') throw new CancelError(409, 'BOOKING_NOT_CANCELLABLE', 'This booking cannot be cancelled');
      const id = randomUUID();
      const inserted = await client.query(
        `INSERT INTO booking_cancellations(
           id, booking_id, status, reason_code, note, requested_by, cutoff_hours, mode, fee_percent, fee_cents, refund_cents, currency
         ) VALUES($1,$2,'REQUESTED',$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
        [
          id, booking.id, input.reasonCode, input.note, input.requestedBy, input.policy.cutoffHours, input.policy.mode,
          input.policy.feePercent, input.feeCents, input.refundCents, input.currency,
        ],
      );
      await publishNotice(client, 'requested', booking, input.reasonCode, input.note, input.email, input.refundCents, input.currency);
      return inserted.rows[0] as RequestRow;
    });
    return { row, created: true };
  } catch (error) {
    if (!isUnique(error)) throw error;
    const open = await findOpen(deps.db, booking.id);
    if (open) return { row: open, created: false };
    throw error;
  }
}

async function rejectRequest(deps: Deps, booking: BookingRow, current: RequestRow, actorId: string, note: string | null, email?: string) {
  return deps.db.transaction(async (client) => {
    const updated = await client.query(
      `UPDATE booking_cancellations
       SET status='REJECTED', decided_by=$2, decided_at=now(), decision_note=$3
       WHERE id=$1 AND status='REQUESTED' RETURNING *`,
      [current.id, actorId, note],
    );
    const row = updated.rows[0] as RequestRow | undefined;
    if (!row) throw new CancelError(409, 'CANCELLATION_DECIDED', 'That cancellation has already been decided');
    await publishNotice(client, 'rejected', booking, current.reason_code, note ?? current.note, email, 0, String(current.currency).trim());
    return row;
  });
}

async function replay(deps: Deps, booking: BookingRow) {
  await releaseMachine(deps, booking.id);
  const existing = await findApplied(deps.db, booking.id);
  if (!existing) {
    return {
      id: booking.id,
      bookingId: booking.id,
      status: 'APPLIED',
      reasonCode: 'OTHER',
      reason: 'Other',
      note: null,
      requestedBy: booking.user_id,
      decidedBy: null,
      cutoffHours: 0,
      mode: 'AUTO',
      feePercent: 0,
      feeCents: 0,
      refundCents: 0,
      currency: String(booking.currency).trim() || 'INR',
      refundId: null,
      decisionNote: null,
      createdAt: new Date().toISOString(),
      decidedAt: null,
      message: 'Cancellation accepted.',
    };
  }
  if (Number(existing.refund_cents) > 0 && !existing.refund_id && deps.paymentServiceUrl) {
    const cash = await loadCash(deps, booking).catch(() => null);
    if (cash) await settleRefund(deps, booking.id, existing.id, Number(existing.refund_cents), cash.captured, cash.currency);
    const fresh = await findOne(deps.db, booking.id, existing.id);
    if (fresh) return present(fresh);
  }
  return present(existing);
}

async function finishRefund(deps: Deps, row: RequestRow, refundCents: number, captured: number) {
  const view = present(row);
  if (refundCents <= 0) return { ...view, creditNoteNumber: null as string | null };
  const settled = await settleRefund(deps, row.booking_id, row.id, refundCents, captured, String(row.currency).trim());
  if (!settled) {
    return { ...view, creditNoteNumber: null, message: 'Cancellation accepted. The refund could not be recorded yet.' };
  }
  return { ...view, refundId: settled.refundId, creditNoteNumber: settled.creditNoteNumber, message: cancellationMessage('APPLIED', refundCents) };
}

async function settleRefund(deps: Deps, bookingId: string, requestId: string, refundCents: number, captured: number, currency = 'INR') {
  if (!deps.paymentServiceUrl || refundCents <= 0) return null;
  try {
    const response = await fetch(new URL('/v1/refunds', deps.paymentServiceUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-auth-subject': requestId, 'x-auth-roles': 'ADMIN' },
      body: JSON.stringify({
        bookingId,
        amountCents: refundCents,
        reason: `CANCELLATION:${requestId}`,
        cashPaidCents: Math.max(captured, refundCents),
      }),
      signal: AbortSignal.timeout(3_000),
    });
    const body = await response.json().catch(() => null) as { data?: { id?: string } } | null;
    const refundId = body?.data?.id;
    if (!response.ok || !refundId) return null;
    await deps.db.query(
      `UPDATE booking_cancellations SET refund_id=$2 WHERE id=$1 AND refund_id IS NULL`,
      [requestId, refundId],
    );
    const creditNoteNumber = await issueDocument(deps.db, {
      bookingId,
      kind: 'CREDIT_NOTE',
      refundId,
      amountCents: refundCents,
      currency,
      refundReason: `CANCELLATION:${requestId}`,
    }, deps.documentSources).catch(() => null);
    return { refundId, creditNoteNumber };
  } catch {
    return null;
  }
}

async function releaseMachine(deps: Deps, bookingId: string) {
  if (!deps.inventory.releaseReservation) return;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await deps.inventory.releaseReservation(bookingId);
      return;
    } catch {
      // The booking is already cancelled. A later request tries the machine release again.
    }
  }
}

async function loadPolicy(parties?: PartyCatalog): Promise<Policy> {
  const fallback: Policy = { cutoffHours: 24, mode: 'AUTO', feePercent: 0 };
  if (!parties) return fallback;
  try {
    const rules = await parties.rules();
    return {
      cutoffHours: rules.cancellationCutoffHours ?? 24,
      mode: rules.cancellationMode === 'APPROVAL' ? 'APPROVAL' : 'AUTO',
      feePercent: rules.cancellationFeePercent ?? 0,
    };
  } catch {
    return fallback;
  }
}

async function loadCash(deps: Deps, booking: BookingRow): Promise<Cash> {
  if (!deps.paymentServiceUrl) {
    throw new CancelError(503, 'PAYMENT_UNAVAILABLE', 'Payments could not be checked, so this visit was not cancelled');
  }
  const headers = { 'x-auth-subject': booking.id, 'x-auth-roles': 'ADMIN' };
  const root = deps.paymentServiceUrl;
  let payments: Array<{ status?: string; purpose?: string; amountCents?: number; currency?: string; customerEmail?: string }>;
  let refunds: Array<{ status?: string; amountCents?: number }>;
  try {
    const [paymentResponse, refundResponse] = await Promise.all([
      fetch(new URL(`/v1/payments/by-booking/${booking.id}/list`, root), { headers, signal: AbortSignal.timeout(3_000) }),
      fetch(new URL(`/v1/refunds/by-booking/${booking.id}`, root), { headers, signal: AbortSignal.timeout(3_000) }),
    ]);
    if (!paymentResponse.ok || !refundResponse.ok) throw new Error('payment status');
    const paymentBody = await paymentResponse.json() as { data?: typeof payments };
    const refundBody = await refundResponse.json() as { data?: typeof refunds };
    payments = paymentBody.data ?? [];
    refunds = refundBody.data ?? [];
  } catch {
    throw new CancelError(503, 'PAYMENT_UNAVAILABLE', 'Payments could not be checked, so this visit was not cancelled');
  }
  const capturedRows = payments.filter((row) => row.status === 'COMPLETED' && (row.purpose === 'RESCHEDULE' || row.purpose === 'BOOKING' || !row.purpose));
  const captured = capturedRows.reduce((sum, row) => sum + Number(row.amountCents ?? 0), 0);
  const pending = refunds
    .filter((row) => row.status !== 'REFUND_FAILED')
    .reduce((sum, row) => sum + Number(row.amountCents ?? 0), 0);
  const email = [...capturedRows].reverse().find((row) => row.customerEmail)?.customerEmail;
  const currency = String(capturedRows.find((row) => row.currency)?.currency ?? booking.currency ?? 'INR').trim() || 'INR';
  return { captured, pending, currency, email };
}

function emptyCash(booking: BookingRow): Cash {
  return { captured: 0, pending: 0, currency: String(booking.currency ?? 'INR').trim() || 'INR' };
}

async function emailFor(deps: Deps, auth: NonNullable<ReturnType<typeof readAuthContext>>, booking: BookingRow) {
  if (!deps.paymentServiceUrl) return customerEmail(auth, booking);
  try {
    return (await loadCash(deps, booking)).email ?? customerEmail(auth, booking);
  } catch {
    return customerEmail(auth, booking);
  }
}

function customerEmail(
  auth: NonNullable<ReturnType<typeof readAuthContext>>,
  booking: BookingRow,
  paymentEmail?: string,
) {
  const candidate = paymentEmail || (auth.subject === booking.user_id ? auth.email : undefined);
  return candidate && z.email().safeParse(candidate).success ? candidate : undefined;
}

const bookingColumns = `id, user_id, machine_id, status, payment_status, start_at, duration_minutes,
  package_code, guest_count, currency, loyalty_redemption_id, booking_number`;

async function loadBooking(deps: Deps, req: Request, auth = actor(req)) {
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) throw new CancelError(400, 'VALIDATION_ERROR', 'That booking was not found');
  const found = await deps.db.query<BookingRow>(`SELECT ${bookingColumns} FROM bookings WHERE id=$1`, [id.data]);
  const booking = found.rows[0];
  if (!booking) throw new CancelError(404, 'BOOKING_NOT_FOUND', 'Booking not found');
  if (!isStaff(auth) && auth.subject !== booking.user_id) {
    throw new CancelError(403, 'BOOKING_FORBIDDEN', 'You can only change your own booking');
  }
  return booking;
}

function actor(req: Request) {
  const auth = readAuthContext(req);
  if (!auth) throw new CancelError(401, 'UNAUTHENTICATED', 'Sign in to continue');
  return auth;
}

function isStaff(auth: NonNullable<ReturnType<typeof readAuthContext>>) {
  return auth.roles.has('ADMIN') || auth.roles.has('STAFF');
}

async function findLatest(db: Postgres, bookingId: string) {
  const found = await db.query<RequestRow>(
    `SELECT * FROM booking_cancellations WHERE booking_id=$1 ORDER BY created_at DESC LIMIT 1`,
    [bookingId],
  );
  return found.rows[0] ?? null;
}

async function findOpen(db: Postgres, bookingId: string) {
  const found = await db.query<RequestRow>(
    `SELECT * FROM booking_cancellations WHERE booking_id=$1 AND status='REQUESTED' LIMIT 1`,
    [bookingId],
  );
  return found.rows[0] ?? null;
}

async function findApplied(db: Postgres, bookingId: string) {
  const found = await db.query<RequestRow>(
    `SELECT * FROM booking_cancellations WHERE booking_id=$1 AND status='APPLIED' ORDER BY created_at DESC LIMIT 1`,
    [bookingId],
  );
  return found.rows[0] ?? null;
}

async function findOne(db: Postgres, bookingId: string, requestId: string) {
  const found = await db.query<RequestRow>(
    `SELECT * FROM booking_cancellations WHERE booking_id=$1 AND id=$2`,
    [bookingId, requestId],
  );
  return found.rows[0] ?? null;
}

async function insertApplied(client: PoolClient, bookingId: string, input: {
  requestId: string;
  actorId: string;
  reasonCode: string;
  note: string | null;
  requestedBy: string;
  policy: Policy;
  feeCents: number;
  refundCents: number;
  currency: string;
  decisionNote?: string | null;
}) {
  const inserted = await client.query(
    `INSERT INTO booking_cancellations(
       id, booking_id, status, reason_code, note, requested_by, decided_by, decided_at,
       cutoff_hours, mode, fee_percent, fee_cents, refund_cents, currency, decision_note
     ) VALUES($1,$2,'APPLIED',$3,$4,$5,$6,now(),$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
    [
      input.requestId, bookingId, input.reasonCode, input.note, input.requestedBy, input.actorId,
      input.policy.cutoffHours, input.policy.mode, input.policy.feePercent, input.feeCents,
      input.refundCents, input.currency, input.decisionNote ?? null,
    ],
  );
  return inserted.rows[0] as RequestRow;
}

async function updateApplied(client: PoolClient, input: {
  requestId: string;
  actorId: string;
  feeCents: number;
  refundCents: number;
  decisionNote?: string | null;
}) {
  const updated = await client.query(
    `UPDATE booking_cancellations
     SET status='APPLIED', decided_by=$2, decided_at=now(), fee_cents=$3, refund_cents=$4, decision_note=$5
     WHERE id=$1 AND status='REQUESTED' RETURNING *`,
    [input.requestId, input.actorId, input.feeCents, input.refundCents, input.decisionNote ?? null],
  );
  const row = updated.rows[0] as RequestRow | undefined;
  if (!row) throw new CancelError(409, 'CANCELLATION_DECIDED', 'That cancellation has already been decided');
  return row;
}

async function publishCancelled(client: PoolClient, booking: BookingRow) {
  const event = bookingCancelledEventSchema.parse({
    eventId: randomUUID(),
    eventType: eventTypes.bookingCancelled,
    version: 1,
    occurredAt: new Date().toISOString(),
    correlationId: booking.id,
    producer: 'booking',
    payload: {
      bookingId: booking.id,
      userId: booking.user_id,
      ...(booking.loyalty_redemption_id ? { loyaltyRedemptionId: booking.loyalty_redemption_id } : {}),
    },
  });
  await client.query('INSERT INTO outbox(event_id,topic,payload) VALUES($1,$2,$3)', [event.eventId, event.eventType, event]);
}

async function publishNotice(
  client: PoolClient,
  kind: 'requested' | 'accepted' | 'rejected',
  booking: BookingRow,
  reasonCode: string,
  note: string | null,
  email: string | undefined,
  refundCents: number,
  currency: string,
  creditNoteNumber?: string | null,
) {
  const eventType = kind === 'requested'
    ? eventTypes.bookingCancellationRequested
    : kind === 'accepted'
      ? eventTypes.bookingCancellationAccepted
      : eventTypes.bookingCancellationRejected;
  const schema = kind === 'requested'
    ? bookingCancellationRequestedEventSchema
    : kind === 'accepted'
      ? bookingCancellationAcceptedEventSchema
      : bookingCancellationRejectedEventSchema;
  const start = new Date(booking.start_at).toISOString();
  const duration = Number(booking.duration_minutes);
  const guests = booking.guest_count == null ? undefined : Number(booking.guest_count);
  const money = String(currency || booking.currency || 'INR').trim();
  const event = schema.parse({
    eventId: randomUUID(),
    eventType,
    version: 1,
    occurredAt: new Date().toISOString(),
    correlationId: booking.id,
    producer: 'booking',
    payload: {
      bookingId: booking.id,
      userId: booking.user_id,
      reason: cancellationReasonLabel(reasonCode),
      ...(email ? { customerEmail: email } : {}),
      ...(note ? { note } : {}),
      ...(Number.isFinite(Date.parse(start)) ? { startAt: start } : {}),
      ...(Number.isInteger(duration) && duration > 0 && duration <= 480 ? { durationMinutes: duration } : {}),
      ...(booking.package_code && booking.package_code.length <= 40 ? { packageCode: booking.package_code } : {}),
      ...(guests != null && Number.isInteger(guests) && guests >= 0 ? { guestCount: guests } : {}),
      refundCents,
      ...(money.length === 3 ? { currency: money } : {}),
      ...(booking.booking_number ? { bookingNumber: booking.booking_number } : {}),
      ...(creditNoteNumber ? { creditNoteNumber } : {}),
    },
  });
  await client.query('INSERT INTO outbox(event_id,topic,payload) VALUES($1,$2,$3)', [event.eventId, event.eventType, event]);
}

function present(row: RequestRow) {
  const refundCents = Number(row.refund_cents);
  return {
    id: row.id,
    bookingId: row.booking_id,
    status: row.status,
    reasonCode: row.reason_code,
    reason: cancellationReasonLabel(row.reason_code),
    note: row.note,
    requestedBy: row.requested_by,
    decidedBy: row.decided_by,
    cutoffHours: Number(row.cutoff_hours),
    mode: row.mode,
    feePercent: Number(row.fee_percent),
    feeCents: Number(row.fee_cents),
    refundCents,
    currency: String(row.currency).trim(),
    refundId: row.refund_id,
    decisionNote: row.decision_note,
    createdAt: new Date(row.created_at).toISOString(),
    decidedAt: row.decided_at ? new Date(row.decided_at).toISOString() : null,
    message: cancellationMessage(row.status, refundCents),
  };
}

function sqlOf(client: PoolClient) {
  return {
    query: (text: string, values?: readonly unknown[]) => client.query(text, values ? [...values] : []),
  };
}

function isUnique(error: unknown) {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === '23505');
}

function sendCancelError(res: Response, error: unknown) {
  if (error instanceof CancelError) {
    res.status(error.status).json({ success: false, message: error.message, code: error.code });
    return;
  }
  if (error instanceof z.ZodError) {
    res.status(400).json({ success: false, message: 'Check the cancellation and try again', code: 'VALIDATION_ERROR' });
    return;
  }
  throw error;
}
