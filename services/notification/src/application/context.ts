import { Router } from 'express';
import { z } from 'zod';
import {
  bookingCancellationNoticeSchema,
  bookingCreatedEventSchema,
  bookingRescheduledEventSchema,
  eventEnvelopeSchema,
  eventTypes,
  inventoryRejectedEventSchema,
  loyaltyEarnedEventSchema,
  loyaltyExpiringEventSchema,
  loyaltyTierChangedEventSchema,
  paymentCompletedEventSchema,
  paymentFailedEventSchema,
} from '@arcade/contracts';
import { requireAnyRole } from '@arcade/service-auth';
import type { Mailer, MailMessage } from '../adapters/mail';
import { Postgres } from '../adapters/postgres';
import { cancellationAcceptedLetter, cancellationRejectedLetter, cancellationRequestedLetter, confirmedLetter, earnedLetter, failedLetter, receivedLetter, rescheduledLetter, tierLetter } from './letters';

function templateFor(event: unknown): MailMessage | null {
  const envelope = eventEnvelopeSchema.safeParse(event);
  if (!envelope.success) return null;
  const type = envelope.data.eventType;
  if (type === eventTypes.bookingCreated) {
    const parsed = bookingCreatedEventSchema.parse(event);
    const email = parsed.payload.customerEmail;
    if (!email) return null;
    const letter = receivedLetter(parsed.payload);
    return { to: email, ...letter };
  }
  if (type === eventTypes.bookingRescheduled) {
    const parsed = bookingRescheduledEventSchema.parse(event);
    const email = parsed.payload.customerEmail;
    if (!email) return null;
    const letter = rescheduledLetter(parsed.payload);
    return { to: email, ...letter };
  }
  if (type === eventTypes.paymentCompleted) {
    const parsed = paymentCompletedEventSchema.parse(event);
    const email = parsed.payload.customerEmail;
    if (!email) return null;
    const letter = confirmedLetter(parsed.payload);
    return { to: email, ...letter };
  }
  if (type === eventTypes.paymentFailed) {
    const parsed = paymentFailedEventSchema.parse(event);
    const email = parsed.payload.customerEmail;
    if (!email) return null;
    const letter = failedLetter(parsed.payload);
    return { to: email, ...letter };
  }
  if (type === eventTypes.loyaltyEarned) {
    const parsed = loyaltyEarnedEventSchema.parse(event);
    if (!parsed.payload.customerEmail) return null;
    const letter = earnedLetter(parsed.payload);
    return { to: parsed.payload.customerEmail, ...letter };
  }
  if (type === eventTypes.loyaltyExpiring) {
    const parsed = loyaltyExpiringEventSchema.parse(event);
    if (!parsed.payload.customerEmail) return null;
    return {
      to: parsed.payload.customerEmail,
      subject: 'Arcade reward points expired',
      text: `${parsed.payload.points} reward points expired on ${parsed.payload.expiresAt}.`,
    };
  }
  if (type === eventTypes.loyaltyTierChanged) {
    const parsed = loyaltyTierChangedEventSchema.parse(event);
    if (!parsed.payload.customerEmail) return null;
    const letter = tierLetter(parsed.payload);
    return { to: parsed.payload.customerEmail, ...letter };
  }
  if (
    type === eventTypes.bookingCancellationRequested
    || type === eventTypes.bookingCancellationAccepted
    || type === eventTypes.bookingCancellationRejected
  ) {
    const notice = bookingCancellationNoticeSchema.parse((event as { payload?: unknown }).payload);
    if (!notice.customerEmail) return null;
    const letter = type === eventTypes.bookingCancellationRequested
      ? cancellationRequestedLetter(notice)
      : type === eventTypes.bookingCancellationAccepted
        ? cancellationAcceptedLetter(notice)
        : cancellationRejectedLetter(notice);
    return { to: notice.customerEmail, ...letter };
  }
  if (type === eventTypes.inventoryRejected) {
    const parsed = inventoryRejectedEventSchema.parse(event);
    const email = parsed.payload.customerEmail;
    if (!email) return null;
    return {
      to: email,
      subject: 'Arcade slot unavailable',
      text: `Booking ${parsed.payload.bookingId} could not be reserved. ${parsed.payload.reason ?? 'The machine is already booked for that time.'}`,
    };
  }
  return null;
}

export async function handleEvent(db: Postgres, event: unknown, mailer: Mailer): Promise<void> {
  const parsed = eventEnvelopeSchema.parse(event);
  const message = templateFor(event);
  const recipient = message?.to ?? 'unknown';
  const inserted = await db.query(
    `INSERT INTO deliveries(event_id,event_type,channel,recipient,status,payload)
     VALUES($1,$2,'EMAIL',$3,'RECORDED',$4) ON CONFLICT(event_id) DO NOTHING RETURNING event_id`,
    [parsed.eventId, parsed.eventType, recipient, parsed.payload],
  );
  if (!inserted.rowCount) return;
  if (!message) return;
  try {
    await mailer.send(message);
    await db.query(`UPDATE deliveries SET status='SENT' WHERE event_id=$1`, [parsed.eventId]);
  } catch {
    await db.query(`UPDATE deliveries SET status='FAILED' WHERE event_id=$1`, [parsed.eventId]);
  }
}

const optionalText = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().max(200).optional(),
);
const optionalDate = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
);

export const deliveryQuerySchema = z.object({
  email: optionalText,
  status: z.preprocess(
    (value) => (value === '' || value === 'ALL' || value === undefined ? undefined : value),
    z.enum(['SENT', 'FAILED', 'RECORDED']).optional(),
  ),
  from: optionalDate,
  to: optionalDate,
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(15),
}).refine((query) => !query.from || !query.to || query.from <= query.to, {
  message: 'The from date must be on or before the to date.',
  path: ['from'],
});

type DeliveryRow = {
  id: string;
  event_id: string;
  event_type: string;
  channel: string;
  recipient: string;
  status: 'SENT' | 'FAILED' | 'RECORDED';
  payload: unknown;
  created_at: Date | string;
};

export function notificationRoutes(db: Postgres): Router {
  const router = Router();
  router.get('/deliveries', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const query = deliveryQuerySchema.parse(req.query);
    const filters: string[] = [];
    const values: unknown[] = [];
    const add = (clause: string, value: unknown) => {
      values.push(value);
      filters.push(clause.replace('?', `$${values.length}`));
    };
    if (query.email) add(`recipient ILIKE ? ESCAPE '\\'`, `%${query.email.replace(/[\\%_]/g, (char) => `\\${char}`)}%`);
    if (query.status) add('status = ?', query.status);
    if (query.from) add(`created_at >= (?::timestamp AT TIME ZONE 'Asia/Kolkata')`, `${query.from} 00:00:00`);
    if (query.to) add(`created_at < ((?::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`, query.to);
    const where = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';
    const total = Number((await db.query<{ total: string }>(`SELECT count(*)::text AS total FROM deliveries ${where}`, values)).rows[0]?.total ?? 0);
    const pageSize = query.pageSize;
    const page = Math.min(query.page, Math.max(1, Math.ceil(total / pageSize)));
    const rows = await db.query<DeliveryRow>(
      `SELECT id, event_id, event_type, channel, recipient, status, payload, created_at
       FROM deliveries ${where}
       ORDER BY created_at DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, pageSize, (page - 1) * pageSize],
    );
    res.json({
      success: true,
      data: {
        items: rows.rows.map((row) => ({
          id: row.id,
          eventId: row.event_id,
          eventType: row.event_type,
          channel: row.channel,
          recipient: row.recipient,
          status: row.status,
          payload: row.payload,
          createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : new Date(row.created_at).toISOString(),
        })),
        total,
        page,
        pageSize,
      },
    });
  });
  return router;
}
