import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { readAuthContext, requireAnyRole, requireAuth } from '@arcade/service-auth';
import type { Postgres } from '../adapters/postgres';

const editWindowMs = 30 * 24 * 60 * 60 * 1000;

const reviewBody = z.object({
  rating: z.number().int().min(1).max(5),
  body: z.string().trim().max(1000).optional(),
});

type ReviewRow = {
  id: string;
  booking_id: string;
  user_id: string;
  rating: number;
  body: string | null;
  status: 'PENDING' | 'APPROVED' | 'HIDDEN' | 'REJECTED';
  venue_id: string | null;
  machine_id: string | null;
  package_code: string | null;
  display_name: string;
  created_at: Date | string;
  updated_at: Date | string;
  moderated_at: Date | string | null;
  moderated_by: string | null;
  moderation_note: string | null;
};

type BookingRow = {
  id: string;
  user_id: string;
  status: string;
  venue_id: string | null;
  machine_id: string | null;
  package_code: string | null;
};

const reviewColumns = `id, booking_id, user_id, rating, body, status, venue_id, machine_id, package_code, display_name, created_at, updated_at, moderated_at, moderated_by, moderation_note`;

export function registerReviewRoutes(router: Router, deps: { db: Postgres; identityUrl?: string }): void {
  router.get('/reviews/summary', async (req, res) => {
    const target = readTarget(req, res);
    if (!target) return;
    const summary = await deps.db.query<{ count: number; average: string | number | null }>(
      `SELECT COUNT(*)::int AS count,
              CASE WHEN COUNT(*) = 0 THEN NULL ELSE ROUND(AVG(rating)::numeric, 1) END AS average
       FROM booking_reviews
       WHERE status = 'APPROVED' AND ${target.sql}`,
      target.params,
    );
    const row = summary.rows[0];
    const count = Number(row?.count ?? 0);
    res.json({
      success: true,
      data: { count, average: count === 0 || row?.average == null ? null : Number(row.average) },
    });
  });

  router.get('/reviews/mine', requireAuth, async (req, res) => {
    const auth = readAuthContext(req)!;
    const rows = await deps.db.query<Pick<ReviewRow, 'booking_id' | 'status' | 'rating' | 'created_at'>>(
      `SELECT booking_id, status, rating, created_at FROM booking_reviews WHERE user_id = $1 ORDER BY created_at DESC`,
      [auth.subject],
    );
    res.json({
      success: true,
      data: rows.rows.map((row) => ({
        bookingId: row.booking_id,
        status: row.status,
        rating: Number(row.rating),
        createdAt: new Date(row.created_at).toISOString(),
      })),
    });
  });

  router.get('/reviews', async (req, res) => {
    const target = readTarget(req, res);
    if (!target) return;
    const rows = await deps.db.query<ReviewRow>(
      `SELECT id, rating, body, display_name, created_at, venue_id, machine_id, package_code
       FROM booking_reviews
       WHERE status = 'APPROVED' AND ${target.sql}
       ORDER BY created_at DESC
       LIMIT 50`,
      target.params,
    );
    res.json({
      success: true,
      data: rows.rows.map((row) => ({
        id: row.id,
        rating: Number(row.rating),
        body: row.body,
        displayName: row.display_name,
        createdAt: new Date(row.created_at).toISOString(),
        venueId: row.venue_id,
        machineId: row.machine_id,
        packageCode: row.package_code,
      })),
    });
  });

  router.get('/admin/reviews', requireAuth, requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : null;
    const venueId = typeof req.query.venueId === 'string' && req.query.venueId ? req.query.venueId : null;
    const packageCode = typeof req.query.packageCode === 'string' && req.query.packageCode ? req.query.packageCode : null;
    const machineId = typeof req.query.machineId === 'string' && req.query.machineId ? req.query.machineId : null;
    const rows = await deps.db.query<ReviewRow>(
      `SELECT ${reviewColumns}
       FROM booking_reviews
       WHERE ($1::text IS NULL OR status = $1)
         AND ($2::uuid IS NULL OR venue_id = $2)
         AND ($3::text IS NULL OR package_code = $3)
         AND ($4::uuid IS NULL OR machine_id = $4)
       ORDER BY CASE WHEN status = 'PENDING' THEN 0 ELSE 1 END, created_at DESC
       LIMIT 100`,
      [status, venueId, packageCode, machineId],
    );
    res.json({ success: true, data: rows.rows.map(presentReview) });
  });

  router.post('/admin/reviews/:id/moderate', requireAuth, requireAnyRole('ADMIN', 'STAFF'), async (req, res) => {
    const auth = readAuthContext(req)!;
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) {
      res.status(404).json({ success: false, message: 'That review was not found', code: 'REVIEW_NOT_FOUND' });
      return;
    }
    const input = z.object({
      action: z.enum(['APPROVE', 'HIDE', 'REJECT']),
      note: z.string().trim().max(500).optional(),
    }).parse(req.body);
    if (input.action === 'REJECT' && !input.note) {
      res.status(400).json({ success: false, message: 'A rejection needs a note', code: 'VALIDATION_ERROR' });
      return;
    }
    const status = input.action === 'APPROVE' ? 'APPROVED' : input.action === 'HIDE' ? 'HIDDEN' : 'REJECTED';
    const updated = await deps.db.query<ReviewRow>(
      `UPDATE booking_reviews
       SET status = $2, moderation_note = $3, moderated_at = now(), moderated_by = $4, updated_at = now()
       WHERE id = $1
       RETURNING ${reviewColumns}`,
      [id.data, status, input.note ?? null, auth.subject],
    );
    const row = updated.rows[0];
    if (!row) {
      res.status(404).json({ success: false, message: 'That review was not found', code: 'REVIEW_NOT_FOUND' });
      return;
    }
    res.json({ success: true, data: presentReview(row) });
  });

  router.get('/bookings/:id/review', requireAuth, async (req, res) => {
    const booking = await ownedBooking(deps.db, req, res);
    if (!booking) return;
    const row = await reviewForBooking(deps.db, booking.id);
    if (!row) {
      res.status(404).json({ success: false, message: 'That review was not found', code: 'REVIEW_NOT_FOUND' });
      return;
    }
    res.json({ success: true, data: presentReview(row) });
  });

  router.post('/bookings/:id/review', requireAuth, async (req, res) => {
    const booking = await ownedBooking(deps.db, req, res);
    if (!booking) return;
    if (booking.status !== 'COMPLETED') {
      res.status(409).json({ success: false, message: 'Only a completed visit can be reviewed', code: 'REVIEW_NOT_ELIGIBLE' });
      return;
    }
    const existing = await reviewForBooking(deps.db, booking.id);
    if (existing) {
      res.status(409).json({ success: false, message: 'This visit already has a review', code: 'REVIEW_EXISTS' });
      return;
    }
    const input = reviewBody.parse(req.body);
    const name = await loadDisplayName(deps.identityUrl, booking.user_id);
    if (!name) {
      res.status(409).json({ success: false, message: 'Customer name is not available', code: 'REVIEW_NAME_MISSING' });
      return;
    }
    const inserted = await deps.db.query<ReviewRow>(
      `INSERT INTO booking_reviews(booking_id, user_id, rating, body, status, venue_id, machine_id, package_code, display_name)
       VALUES ($1, $2, $3, $4, 'PENDING', $5, $6, $7, $8)
       RETURNING ${reviewColumns}`,
      [booking.id, booking.user_id, input.rating, blankToNull(input.body), booking.venue_id, booking.machine_id, booking.package_code, name],
    );
    res.status(201).json({ success: true, data: presentReview(inserted.rows[0]!) });
  });

  router.patch('/bookings/:id/review', requireAuth, async (req, res) => {
    const booking = await ownedBooking(deps.db, req, res);
    if (!booking) return;
    const row = await reviewForBooking(deps.db, booking.id);
    if (!row) {
      res.status(404).json({ success: false, message: 'That review was not found', code: 'REVIEW_NOT_FOUND' });
      return;
    }
    if (!withinEditWindow(row.created_at)) {
      res.status(409).json({ success: false, message: 'This review can no longer be changed', code: 'REVIEW_LOCKED' });
      return;
    }
    const input = reviewBody.parse(req.body);
    const updated = await deps.db.query<ReviewRow>(
      `UPDATE booking_reviews
       SET rating = $2, body = $3, status = 'PENDING', moderation_note = NULL, moderated_at = NULL, moderated_by = NULL, updated_at = now()
       WHERE id = $1
       RETURNING ${reviewColumns}`,
      [row.id, input.rating, blankToNull(input.body)],
    );
    res.json({ success: true, data: presentReview(updated.rows[0]!) });
  });

  router.delete('/bookings/:id/review', requireAuth, async (req, res) => {
    const booking = await ownedBooking(deps.db, req, res);
    if (!booking) return;
    const row = await reviewForBooking(deps.db, booking.id);
    if (!row) {
      res.status(404).json({ success: false, message: 'That review was not found', code: 'REVIEW_NOT_FOUND' });
      return;
    }
    if (!withinEditWindow(row.created_at)) {
      res.status(409).json({ success: false, message: 'This review can no longer be changed', code: 'REVIEW_LOCKED' });
      return;
    }
    await deps.db.query(`DELETE FROM booking_reviews WHERE id = $1`, [row.id]);
    res.status(204).end();
  });
}

function readTarget(req: Request, res: Response): { sql: string; params: unknown[] } | null {
  const venueId = typeof req.query.venueId === 'string' ? req.query.venueId : '';
  const packageCode = typeof req.query.packageCode === 'string' ? req.query.packageCode : '';
  const machineId = typeof req.query.machineId === 'string' ? req.query.machineId : '';
  const chosen = [venueId, packageCode, machineId].filter((value) => value.length > 0);
  if (chosen.length !== 1) {
    res.status(400).json({ success: false, message: 'Choose a venue, a package, or a machine', code: 'VALIDATION_ERROR' });
    return null;
  }
  if (venueId) {
    if (!z.uuid().safeParse(venueId).success) {
      res.status(400).json({ success: false, message: 'Choose a venue, a package, or a machine', code: 'VALIDATION_ERROR' });
      return null;
    }
    return { sql: 'venue_id = $1', params: [venueId] };
  }
  if (machineId) {
    if (!z.uuid().safeParse(machineId).success) {
      res.status(400).json({ success: false, message: 'Choose a venue, a package, or a machine', code: 'VALIDATION_ERROR' });
      return null;
    }
    return { sql: 'machine_id = $1', params: [machineId] };
  }
  return { sql: 'package_code = $1', params: [packageCode] };
}

async function ownedBooking(db: Postgres, req: Request, res: Response): Promise<BookingRow | null> {
  const auth = readAuthContext(req)!;
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) {
    res.status(404).json({ success: false, message: 'That booking was not found', code: 'REVIEW_NOT_FOUND' });
    return null;
  }
  const booking = (await db.query<BookingRow>(
    `SELECT id, user_id, status, venue_id, machine_id, package_code FROM bookings WHERE id = $1`,
    [id.data],
  )).rows[0];
  if (!booking || booking.user_id !== auth.subject) {
    res.status(404).json({ success: false, message: 'That booking was not found', code: 'REVIEW_NOT_FOUND' });
    return null;
  }
  return booking;
}

async function reviewForBooking(db: Postgres, bookingId: string): Promise<ReviewRow | undefined> {
  return (await db.query<ReviewRow>(
    `SELECT ${reviewColumns} FROM booking_reviews WHERE booking_id = $1`,
    [bookingId],
  )).rows[0];
}

async function loadDisplayName(identityUrl: string | undefined, userId: string): Promise<string | null> {
  if (!identityUrl) return null;
  try {
    const response = await fetch(`${identityUrl.replace(/\/$/, '')}/v1/users/${userId}`, {
      headers: { 'x-auth-subject': userId, 'x-auth-roles': 'ADMIN' },
    });
    if (!response.ok) return null;
    const body = await response.json() as { data?: { displayName?: string } };
    const name = body.data?.displayName?.trim() ?? '';
    return name || null;
  } catch {
    return null;
  }
}

function blankToNull(value: string | undefined): string | null {
  const text = value?.trim() ?? '';
  return text || null;
}

function withinEditWindow(createdAt: Date | string): boolean {
  return Date.now() - new Date(createdAt).getTime() <= editWindowMs;
}

function presentReview(row: ReviewRow) {
  return {
    id: row.id,
    bookingId: row.booking_id,
    rating: Number(row.rating),
    body: row.body,
    status: row.status,
    venueId: row.venue_id,
    machineId: row.machine_id,
    packageCode: row.package_code,
    displayName: row.display_name,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
    moderationNote: row.moderation_note,
  };
}
