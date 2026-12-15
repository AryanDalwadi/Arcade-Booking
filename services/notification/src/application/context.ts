import { Router } from 'express';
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

export function notificationRoutes(db: Postgres): Router {
  const router = Router();
  router.get('/deliveries', requireAnyRole('ADMIN', 'STAFF'), async (_req, res) => {
    res.json({
      success: true,
      data: (await db.query(`SELECT * FROM deliveries ORDER BY created_at DESC LIMIT 100`)).rows,
    });
  });
  return router;
}
