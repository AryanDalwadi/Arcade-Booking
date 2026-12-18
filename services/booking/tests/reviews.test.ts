import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Postgres } from '../src/adapters/postgres';
import { RedisAdapter } from '../src/adapters/redis';
import { bookingRoutes } from '../src/application/context';
import { createHttpApp } from '../src/http/app';

const owner = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const bookingId = '30000000-0000-4000-8000-000000000001';
const venueId = '20000000-0000-4000-8000-000000000001';
const servers: Server[] = [];
const nativeFetch = globalThis.fetch.bind(globalThis);

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(servers.splice(0).map((server) =>
    new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))));
});

type StoredReview = {
  id: string;
  booking_id: string;
  user_id: string;
  rating: number;
  body: string | null;
  status: string;
  venue_id: string | null;
  machine_id: string | null;
  package_code: string | null;
  display_name: string;
  created_at: string;
  updated_at: string;
  moderated_at: string | null;
  moderated_by: string | null;
  moderation_note: string | null;
};

async function origin(status = 'COMPLETED') {
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('/v1/users/')) {
      return Promise.resolve(new Response(JSON.stringify({ success: true, data: { displayName: 'Asha' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }));
    }
    return nativeFetch(input, init);
  });
  const reviews: StoredReview[] = [];
  const db = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('FROM bookings WHERE id')) {
        const ended = status === 'COMPLETED';
        return { rows: [{
          id: bookingId,
          user_id: owner,
          status,
          venue_id: venueId,
          machine_id: null,
          package_code: 'CLASSIC',
          start_at: new Date(Date.now() + (ended ? -2 : 2) * 60 * 60 * 1000).toISOString(),
          duration_minutes: 60,
        }] };
      }
      if (sql.includes('WHERE booking_id = $1')) {
        return { rows: reviews.filter((row) => row.booking_id === params[0]) };
      }
      if (sql.includes('INSERT INTO booking_reviews')) {
        const row: StoredReview = {
          id: randomUUID(),
          booking_id: String(params[0]),
          user_id: String(params[1]),
          rating: Number(params[2]),
          body: params[3] == null ? null : String(params[3]),
          status: 'APPROVED',
          venue_id: params[4] == null ? null : String(params[4]),
          machine_id: params[5] == null ? null : String(params[5]),
          package_code: params[6] == null ? null : String(params[6]),
          display_name: String(params[7]),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          moderated_at: null,
          moderated_by: null,
          moderation_note: null,
        };
        reviews.push(row);
        return { rows: [row] };
      }
      if (sql.includes('SET rating')) {
        const row = reviews.find((item) => item.id === params[0]);
        if (!row) return { rows: [] };
        row.rating = Number(params[1]);
        row.body = params[2] == null ? null : String(params[2]);
        row.status = 'APPROVED';
        row.moderation_note = null;
        row.moderated_at = null;
        row.moderated_by = null;
        return { rows: [row] };
      }
      if (sql.includes('DELETE FROM booking_reviews')) {
        const index = reviews.findIndex((item) => item.id === params[0]);
        if (index >= 0) reviews.splice(index, 1);
        return { rows: [] };
      }
      if (sql.includes('COUNT(*)')) {
        const matched = approved(reviews, sql, params);
        const count = matched.length;
        const average = count === 0 ? null : Math.round((matched.reduce((sum, row) => sum + row.rating, 0) / count) * 10) / 10;
        return { rows: [{ count, average }] };
      }
      if (sql.includes("status = 'APPROVED'")) {
        return { rows: approved(reviews, sql, params) };
      }
      if (sql.includes('WHERE user_id = $1')) {
        return { rows: reviews.filter((row) => row.user_id === params[0]) };
      }
      if (sql.includes('SET status = $2')) {
        const row = reviews.find((item) => item.id === params[0]);
        if (!row) return { rows: [] };
        row.status = String(params[1]);
        row.moderation_note = params[2] == null ? null : String(params[2]);
        row.moderated_by = String(params[3]);
        row.moderated_at = new Date().toISOString();
        return { rows: [row] };
      }
      if (sql.includes('$1::text')) {
        return { rows: reviews.filter((row) => {
          if (params[0] && row.status !== params[0]) return false;
          if (params[1] && row.venue_id !== params[1]) return false;
          if (params[2] && row.package_code !== params[2]) return false;
          if (params[3] && row.machine_id !== params[3]) return false;
          return true;
        }) };
      }
      return { rows: [] };
    }),
  } as unknown as Postgres;
  const app = createHttpApp({
    dbReady: async () => true,
    dependencyReady: () => true,
    routes: bookingRoutes(db, {} as RedisAdapter, { quote: vi.fn() }, { available: vi.fn(async () => true) }, undefined, undefined, undefined, {
      catalogUrl: 'http://catalog.test',
      identityUrl: 'http://identity.test',
      paymentUrl: 'http://payment.test',
    }),
  });
  const server = createServer(app).listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, reviews };
}

function approved(reviews: StoredReview[], sql: string, params: unknown[]) {
  return reviews.filter((row) => row.status === 'APPROVED' && (
    sql.includes('venue_id = $1') ? row.venue_id === params[0]
      : sql.includes('machine_id = $1') ? row.machine_id === params[0]
        : row.package_code === params[0]
  ));
}

function customer(subject = owner) {
  return { 'content-type': 'application/json', 'x-auth-subject': subject, 'x-auth-roles': 'CUSTOMER' };
}

describe('booking reviews', () => {
  it('rejects a review before the visit has finished and hides another customer', async () => {
    const { base } = await origin('CONFIRMED');
    const early = await fetch(`${base}/v1/bookings/${bookingId}/review`, {
      method: 'POST',
      headers: customer(),
      body: JSON.stringify({ rating: 5, body: 'Great' }),
    });
    expect(early.status).toBe(409);
    expect(await early.json()).toMatchObject({ code: 'REVIEW_NOT_ELIGIBLE' });

    const { base: ready } = await origin('COMPLETED');
    const stranger = await fetch(`${ready}/v1/bookings/${bookingId}/review`, {
      method: 'POST',
      headers: customer(other),
      body: JSON.stringify({ rating: 4 }),
    });
    expect(stranger.status).toBe(404);
    expect(await stranger.json()).toMatchObject({ code: 'REVIEW_NOT_FOUND' });
  });

  it('keeps one review per booking and leaves an edit on the website', async () => {
    const { base } = await origin();
    const created = await fetch(`${base}/v1/bookings/${bookingId}/review`, {
      method: 'POST',
      headers: customer(),
      body: JSON.stringify({ rating: 5, body: 'Loved the party' }),
    });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ data: { status: 'APPROVED', displayName: 'Asha', rating: 5 } });

    const duplicate = await fetch(`${base}/v1/bookings/${bookingId}/review`, {
      method: 'POST',
      headers: customer(),
      body: JSON.stringify({ rating: 4 }),
    });
    expect(duplicate.status).toBe(409);
    expect(await duplicate.json()).toMatchObject({ code: 'REVIEW_EXISTS' });

    const edited = await fetch(`${base}/v1/bookings/${bookingId}/review`, {
      method: 'PATCH',
      headers: customer(),
      body: JSON.stringify({ rating: 4, body: 'Updated' }),
    });
    expect(edited.status).toBe(200);
    expect(await edited.json()).toMatchObject({ data: { status: 'APPROVED', rating: 4, body: 'Updated', moderationNote: null } });
  });

  it('drops a hidden review from the public average', async () => {
    const { base, reviews } = await origin();
    await fetch(`${base}/v1/bookings/${bookingId}/review`, {
      method: 'POST',
      headers: customer(),
      body: JSON.stringify({ rating: 5, body: 'Loved the party' }),
    });
    const reviewId = reviews[0]?.id ?? '';
    const approved = await fetch(`${base}/v1/admin/reviews/${reviewId}/moderate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-auth-subject': other, 'x-auth-roles': 'STAFF' },
      body: JSON.stringify({ action: 'APPROVE' }),
    });
    expect(approved.status).toBe(200);

    const live = await fetch(`${base}/v1/reviews/summary?venueId=${venueId}`);
    expect(await live.json()).toMatchObject({ data: { count: 1, average: 5 } });

    const hidden = await fetch(`${base}/v1/admin/reviews/${reviewId}/moderate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-auth-subject': other, 'x-auth-roles': 'STAFF' },
      body: JSON.stringify({ action: 'HIDE', note: 'Not appropriate' }),
    });
    expect(hidden.status).toBe(200);
    const after = await fetch(`${base}/v1/reviews/summary?venueId=${venueId}`);
    expect(await after.json()).toMatchObject({ data: { count: 0, average: null } });
  });

  it('locks an edit after 30 days', async () => {
    const { base, reviews } = await origin();
    await fetch(`${base}/v1/bookings/${bookingId}/review`, {
      method: 'POST',
      headers: customer(),
      body: JSON.stringify({ rating: 5 }),
    });
    reviews[0]!.created_at = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
    const edited = await fetch(`${base}/v1/bookings/${bookingId}/review`, {
      method: 'PATCH',
      headers: customer(),
      body: JSON.stringify({ rating: 1, body: 'Too late' }),
    });
    expect(edited.status).toBe(409);
    expect(await edited.json()).toMatchObject({ code: 'REVIEW_LOCKED' });
  });
});
