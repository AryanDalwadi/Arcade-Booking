import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  bookingCreatedEventSchema,
  eventTypes,
  inventoryRejectedEventSchema,
  inventoryReleasedEventSchema,
  inventoryReservedEventSchema,
  paymentCompletedEventSchema,
  paymentFailedEventSchema,
} from '@arcade/contracts';
import { requireAnyRole } from '@arcade/service-auth';
import { Postgres } from '../adapters/postgres';

type ReservationRow = {
  booking_id: string;
  machine_id: string;
  start_at: Date | string;
  duration_minutes: number;
  status: string;
};

export async function handleEvent(db: Postgres, event: unknown, holdSeconds = 600): Promise<void> {
  const eventType = (event as { eventType?: string })?.eventType;
  if (eventType === eventTypes.paymentCompleted) {
    const parsed = paymentCompletedEventSchema.parse(event);
    await db.query(
      `UPDATE reservations SET committed=true, hold_expires_at=NULL
       WHERE booking_id=$1 AND status='RESERVED'`,
      [parsed.payload.bookingId],
    );
    return;
  }
  if (eventType === eventTypes.paymentFailed) {
    const parsed = paymentFailedEventSchema.parse(event);
    await releaseReservation(db, parsed.payload.bookingId, 'Payment failed or unpaid hold expired');
    return;
  }
  const parsed = bookingCreatedEventSchema.parse(event);
  await db.transaction(async (client) => {
    if ((await client.query('SELECT 1 FROM processed_events WHERE event_id=$1', [parsed.eventId])).rowCount) return;
    const p = parsed.payload;
    // Redis holds reduce contention, but this transaction-scoped database
    // lock is the correctness boundary for overlapping requests.
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
      [p.machineId],
    );
    const rejected = await slotIsReserved(client, p.machineId, p.startAt, p.durationMinutes);
    await client.query(
      `INSERT INTO reservations(booking_id,machine_id,start_at,end_at,duration_minutes,status,committed,hold_expires_at)
       VALUES($1,$2,$3,$3::timestamptz + make_interval(mins => $4::integer),$4::integer,$5,false,
              CASE WHEN $5='RESERVED' THEN now() + make_interval(secs => $6::integer) ELSE NULL END)
       ON CONFLICT(booking_id) DO NOTHING`,
      [p.id,p.machineId,p.startAt,p.durationMinutes,rejected ? 'REJECTED' : 'RESERVED', holdSeconds],
    );
    const eventData = {
      eventId: randomUUID(),
      eventType: rejected ? eventTypes.inventoryRejected : eventTypes.inventoryReserved,
      version: 1,
      occurredAt: new Date().toISOString(),
      correlationId: parsed.correlationId,
      producer: 'inventory',
      payload: {
        bookingId: p.id,
        userId: p.userId,
        ...(p.customerEmail ? { customerEmail: p.customerEmail } : {}),
        machineId: p.machineId,
        startAt: p.startAt,
        durationMinutes: p.durationMinutes,
        amountCents: p.amountCents,
        currency: p.currency,
        ...(rejected ? { reason: 'Machine is already reserved for this time range' } : {}),
      },
    };
    const resultEvent = rejected
      ? inventoryRejectedEventSchema.parse(eventData)
      : inventoryReservedEventSchema.parse(eventData);
    await client.query(
      'INSERT INTO outbox(event_id,topic,payload) VALUES($1,$2,$3)',
      [resultEvent.eventId, resultEvent.eventType, resultEvent],
    );
    await client.query('INSERT INTO processed_events(event_id) VALUES($1)', [parsed.eventId]);
  });
}

export async function releaseReservation(db: Postgres, bookingId: string, reason: string, includeCommitted = false): Promise<boolean> {
  return db.transaction(async (client) => {
    const updated = await client.query<ReservationRow>(
      `UPDATE reservations
       SET status='RELEASED', committed=false, hold_expires_at=NULL
       WHERE booking_id=$1 AND status='RESERVED'
         ${includeCommitted ? '' : 'AND NOT (committed=true AND hold_expires_at IS NULL)'}
       RETURNING booking_id, machine_id, start_at, duration_minutes, status`,
      [bookingId],
    );
    const row = updated.rows[0];
    if (!row) return false;
    const released = inventoryReleasedEventSchema.parse({
      eventId: randomUUID(),
      eventType: eventTypes.inventoryReleased,
      version: 1,
      occurredAt: new Date().toISOString(),
      correlationId: row.booking_id,
      producer: 'inventory',
      payload: {
        bookingId: row.booking_id,
        machineId: row.machine_id,
        startAt: new Date(row.start_at).toISOString(),
        durationMinutes: row.duration_minutes,
        reason,
      },
    });
    await client.query('INSERT INTO outbox(event_id,topic,payload) VALUES($1,$2,$3)', [
      released.eventId,
      released.eventType,
      released,
    ]);
    return true;
  });
}

export async function expireUnpaidHolds(db: Postgres): Promise<number> {
  const stale = await db.query<ReservationRow>(
    `SELECT booking_id, machine_id, start_at, duration_minutes, status
     FROM reservations
     WHERE status='RESERVED' AND hold_expires_at IS NOT NULL AND hold_expires_at < now()
     ORDER BY hold_expires_at
     LIMIT 50`,
  );
  for (const row of stale.rows) {
    await releaseReservation(db, row.booking_id, 'Unpaid reservation hold expired');
  }
  return stale.rows.length;
}

function readHold(body: unknown) {
  const row = body && typeof body === 'object' ? body as Record<string, unknown> : {};
  const holdId = String(row.holdId ?? '');
  const machineId = String(row.machineId ?? '');
  const startAt = String(row.startAt ?? '');
  const durationMinutes = Number(row.durationMinutes);
  const holdExpiresAt = String(row.holdExpiresAt ?? '');
  const excludeBookingId = String(row.excludeBookingId ?? '');
  if (!holdId || !machineId || !startAt || !holdExpiresAt || !Number.isInteger(durationMinutes) || durationMinutes <= 0) {
    throw new Error('Invalid reschedule hold');
  }
  return { holdId, machineId, startAt, durationMinutes, holdExpiresAt, excludeBookingId: excludeBookingId || undefined };
}

export async function slotIsReserved(
  db: Pick<Postgres, 'query'>,
  machineId: string,
  startAt: string,
  durationMinutes: number,
  excludeBookingId?: string | string[],
): Promise<boolean> {
  const excluded = (Array.isArray(excludeBookingId) ? excludeBookingId : excludeBookingId ? [excludeBookingId] : [])
    .filter((id) => id.length > 0);
  const conflict = await db.query(
    `SELECT 1 FROM reservations WHERE machine_id=$1 AND status='RESERVED'
     AND (cardinality($4::uuid[]) = 0 OR booking_id <> ALL($4::uuid[]))
     AND start_at < $2::timestamptz + (($3::int + buffer_minutes) || ' minutes')::interval
     AND end_at + (buffer_minutes || ' minutes')::interval > $2::timestamptz`,
    [machineId, startAt, durationMinutes, excluded],
  );
  return Boolean(conflict.rowCount);
}

export function inventoryRoutes(db: Postgres): Router {
  const router = Router();
  router.post('/reschedule-holds', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    let input;
    try {
      input = readHold(req.body);
    } catch {
      return res.status(400).json({ success: false, message: 'Choose a machine and a time', code: 'VALIDATION_ERROR' });
    }
    const taken = await slotIsReserved(db, input.machineId, input.startAt, input.durationMinutes, input.excludeBookingId);
    if (taken) {
      return res.status(409).json({ success: false, message: 'This machine is already booked for that time', code: 'BOOKING_SLOT_UNAVAILABLE' });
    }
    await db.query(
      `INSERT INTO reservations(booking_id,machine_id,start_at,end_at,duration_minutes,status,committed,hold_expires_at)
       VALUES($1,$2,$3,$3::timestamptz + make_interval(mins => $4::integer),$4,'RESERVED',false,$5)
       ON CONFLICT (booking_id) DO UPDATE
         SET machine_id=$2, start_at=$3, end_at=$3::timestamptz + make_interval(mins => $4::integer),
             duration_minutes=$4, status='RESERVED', committed=false, hold_expires_at=$5`,
      [input.holdId, input.machineId, input.startAt, input.durationMinutes, input.holdExpiresAt],
    );
    return res.status(201).json({ success: true, data: { holdId: input.holdId } });
  });
  router.post('/reschedule-holds/:holdId/commit', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const holdId = String(req.params.holdId);
    const bookingId = String(req.body?.bookingId ?? '');
    const hold = (await db.query<{ machine_id: string; start_at: Date; duration_minutes: number }>(
      `SELECT machine_id, start_at, duration_minutes FROM reservations WHERE booking_id=$1 AND status='RESERVED'`,
      [holdId],
    )).rows[0];
    if (!hold || !bookingId) {
      return res.status(404).json({ success: false, message: 'That hold was not found', code: 'HOLD_MISSING' });
    }
    const taken = await slotIsReserved(db, hold.machine_id, new Date(hold.start_at).toISOString(), hold.duration_minutes, [bookingId, holdId]);
    if (taken) {
      return res.status(409).json({ success: false, message: 'This machine is already booked for that time', code: 'BOOKING_SLOT_UNAVAILABLE' });
    }
    await db.query(
      `UPDATE reservations
       SET machine_id=$2, start_at=$3, end_at=$3::timestamptz + make_interval(mins => $4::integer), duration_minutes=$4,
           status='RESERVED', committed=true, hold_expires_at=NULL
       WHERE booking_id=$1`,
      [bookingId, hold.machine_id, hold.start_at, hold.duration_minutes],
    );
    await db.query(`UPDATE reservations SET status='RELEASED', hold_expires_at=NULL WHERE booking_id=$1`, [holdId]);
    return res.json({ success: true, data: { bookingId } });
  });
  router.post('/reservations/:bookingId/release', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const bookingId = z.uuid().safeParse(req.params.bookingId);
    if (!bookingId.success) {
      return res.status(400).json({ success: false, message: 'That booking was not found', code: 'VALIDATION_ERROR' });
    }
    const released = await releaseReservation(db, bookingId.data, 'Booking cancelled', true);
    return res.json({ success: true, data: { released } });
  });
  router.post('/reschedule-holds/:holdId/release', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    await db.query(
      `UPDATE reservations SET status='RELEASED', committed=false, hold_expires_at=NULL WHERE booking_id=$1 AND status='RESERVED'`,
      [req.params.holdId],
    );
    return res.json({ success: true, data: { released: true } });
  });
  router.get('/availability', async (req, res) => {
    const machineId = String(req.query.machineId ?? '');
    const startAt = String(req.query.startAt ?? '');
    const durationMinutes = Number(req.query.durationMinutes);
    if (!machineId || !startAt || !Number.isInteger(durationMinutes) || durationMinutes <= 0) {
      return res.status(400).json({ success: false, message: 'machineId, startAt, and durationMinutes are required', code: 'VALIDATION_ERROR' });
    }
    const exclude = String(req.query.excludeBookingId ?? '');
    const available = !(await slotIsReserved(db, machineId, startAt, durationMinutes, exclude || undefined));
    return res.json({
      success: true,
      data: { machineId, startAt, durationMinutes, available },
    });
  });
  router.get('/machines/:machineId/calendar', async (req, res) => {
    const date = String(req.query.date ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, message: 'date must be YYYY-MM-DD', code: 'VALIDATION_ERROR' });
    }
    const rows = await db.query(
      `SELECT booking_id, unit_id, start_at, end_at, buffer_minutes, checked_in_at, completed_at
       FROM reservations
       WHERE machine_id=$1 AND status='RESERVED'
         AND start_at < $2::date + interval '1 day'
         AND end_at > $2::date
       ORDER BY start_at`,
      [req.params.machineId, date],
    );
    return res.json({ success: true, data: { machineId: req.params.machineId, date, busy: rows.rows } });
  });
  router.post('/reservations/:bookingId/check-in', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const updated = await db.query(
      `UPDATE reservations SET checked_in_at=COALESCE(checked_in_at, now())
       WHERE booking_id=$1 AND status='RESERVED'
       RETURNING booking_id, checked_in_at`,
      [req.params.bookingId],
    );
    if (!updated.rows[0]) return res.status(404).json({ success: false, message: 'Reservation not found', code: 'RESERVATION_NOT_FOUND' });
    return res.json({ success: true, data: updated.rows[0] });
  });
  router.post('/reservations/:bookingId/complete', requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const updated = await db.query(
      `UPDATE reservations SET completed_at=COALESCE(completed_at, now())
       WHERE booking_id=$1 AND status='RESERVED'
       RETURNING booking_id, completed_at`,
      [req.params.bookingId],
    );
    if (!updated.rows[0]) return res.status(404).json({ success: false, message: 'Reservation not found', code: 'RESERVATION_NOT_FOUND' });
    return res.json({ success: true, data: updated.rows[0] });
  });
  router.get('/reservations', requireAnyRole('ADMIN', 'STAFF'), async (_req, res) => {
    const table = 'reservations';
    res.json({ success: true, data: (await db.query(`SELECT * FROM ${table} ORDER BY created_at DESC LIMIT 100`)).rows });
  });
  return router;
}
