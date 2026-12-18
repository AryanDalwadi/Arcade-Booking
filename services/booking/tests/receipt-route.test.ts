import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Postgres } from '../src/adapters/postgres';
import { RedisAdapter } from '../src/adapters/redis';
import { bookingRoutes } from '../src/application/context';
import { createHttpApp } from '../src/http/app';

const owner = '10000000-0000-4000-8000-000000000001';
const other = '10000000-0000-4000-8000-000000000002';
const bookingId = '30000000-0000-4000-8000-000000000001';
const number = '2026-27/001/BILL01';
const servers: Server[] = [];

const snapshot = {
  bookingNumber: '2026-27/001',
  bookingId,
  startAt: '2026-12-20T10:00:00.000Z',
  durationMinutes: 90,
  guestCount: 8,
  packageCode: 'CLASSIC',
  machineName: null,
  billTo: { name: 'Asha', email: 'asha@example.com' },
  venue: { name: 'Phoenix', mall: 'Phoenix Mall', address: 'Road', city: 'Ahmedabad', phone: '999' },
  lines: [{ name: 'CLASSIC', quantity: 1, unitCents: 49900, totalCents: 49900 }],
  promotionName: null,
  promotionCents: 0,
  couponCode: null,
  couponCents: 0,
  loyaltyPoints: 0,
  loyaltyCents: 0,
  packageCents: 49900,
  bookingAmountCents: 49900,
  collectedCents: 49900,
  currency: 'INR',
  method: 'SIMULATED',
  reference: 'sim_1',
  purpose: 'BOOKING',
  relatedDocumentNumber: null,
  refundReason: null,
};

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) =>
    new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))));
});

async function origin(): Promise<string> {
  const db = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('FROM bookings')) {
        return { rows: [{ id: bookingId, user_id: owner }] };
      }
      if (sql.includes('FROM booking_documents')) {
        return {
          rows: [{
            id: '50000000-0000-4000-8000-000000000001',
            booking_id: bookingId,
            kind: 'BILL',
            sequence_no: 1,
            document_number: number,
            payment_id: null,
            refund_id: null,
            amount_cents: 49900,
            currency: 'INR',
            issued_at: '2026-12-16T10:00:00.000Z',
            snapshot,
          }],
        };
      }
      return { rows: [] };
    }),
  } as unknown as Postgres;
  const app = createHttpApp({
    dbReady: async () => true,
    dependencyReady: () => true,
    routes: bookingRoutes(db, {} as RedisAdapter, { quote: vi.fn() }, { available: vi.fn(async () => true) }),
  });
  const server = createServer(app).listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function pdfUrl(base: string): string {
  return `${base}/v1/bookings/${bookingId}/documents/${encodeURIComponent(number)}.pdf`;
}

describe('receipt download access', () => {
  it('lets the owner and staff download and hides the receipt from another customer', async () => {
    const base = await origin();
    const ownerResponse = await fetch(pdfUrl(base), { headers: { 'x-auth-subject': owner, 'x-auth-roles': 'CUSTOMER' } });
    expect(ownerResponse.status).toBe(200);
    expect(ownerResponse.headers.get('content-type')).toContain('application/pdf');
    const ownerBody = Buffer.from(await ownerResponse.arrayBuffer());
    expect(ownerBody.subarray(0, 4).toString()).toBe('%PDF');

    const staffResponse = await fetch(pdfUrl(base), { headers: { 'x-auth-subject': other, 'x-auth-roles': 'STAFF' } });
    expect(staffResponse.status).toBe(200);

    const stranger = await fetch(pdfUrl(base), { headers: { 'x-auth-subject': other, 'x-auth-roles': 'CUSTOMER' } });
    expect(stranger.status).toBe(404);
    expect(await stranger.json()).toMatchObject({ code: 'DOCUMENT_NOT_FOUND' });
  });
});
