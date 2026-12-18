import { createHmac, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Postgres } from '../src/adapters/postgres';
import { expirePendingPayments, finalizePayment, handleInventoryReserved, paymentRoutes } from '../src/application/context';
import { createHttpApp } from '../src/http/app';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) =>
    new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()))));
});

const pending = {
  id: '20000000-0000-4000-8000-000000000001',
  booking_id: '30000000-0000-4000-8000-000000000001',
  user_id: '10000000-0000-4000-8000-000000000001',
  customer_email: 'player@example.com',
  amount_cents: 6000,
  currency: 'INR',
  idempotency_key: 'booking:30000000-0000-4000-8000-000000000001',
  status: 'PENDING' as const,
  provider: 'RAZORPAY' as const,
  provider_reference: 'pending',
  razorpay_order_id: 'order_test123',
};

function sign(body: string, secret = 'whsec_test'): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

async function serve(db: Postgres, extra: { bookingServiceUrl?: string } = {}): Promise<string> {
  const app = createHttpApp({
    dbReady: async () => true,
    dependencyReady: () => true,
    routes: paymentRoutes(db, {
      gateway: { createOrder: async () => ({ orderId: 'order_new', keyId: 'rzp_test_key', provider: 'RAZORPAY' }) },
      publicKeyId: 'rzp_test_key',
      webhookSecret: 'whsec_test',
      keySecret: 'key_secret_test',
      ...extra,
    }),
  });
  const server = createServer(app).listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('Razorpay webhook and pending payments', () => {
  it('rejects an invalid webhook signature', async () => {
    const origin = await serve({ query: vi.fn() } as unknown as Postgres);
    const body = JSON.stringify({ event: 'payment.captured' });
    const response = await fetch(`${origin}/v1/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': 'deadbeef' },
      body,
    });
    expect(response.status).toBe(401);
  });

  it('finalizes a pending payment once and ignores a duplicate capture', async () => {
    const state = { ...pending };
    const outbox: unknown[] = [];
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FOR UPDATE')) return { rows: [{ ...state }], rowCount: 1 };
        if (sql.includes('UPDATE payments')) {
          state.status = 'COMPLETED';
          state.provider_reference = 'pay_abc';
          return { rows: [{ ...state }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO outbox')) {
          outbox.push(sql);
          return { rows: [], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    };
    const db = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('razorpay_order_id')) return { rows: [{ ...state }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
      transaction: async (work: (value: typeof client) => Promise<unknown>) => work(client),
    } as unknown as Postgres;
    const origin = await serve(db);
    const payload = JSON.stringify({
      event: 'payment.captured',
      payload: { payment: { entity: { id: 'pay_abc', order_id: pending.razorpay_order_id } } },
    });
    const headers = { 'content-type': 'application/json', 'x-razorpay-signature': sign(payload) };
    expect((await fetch(`${origin}/v1/webhooks/razorpay`, { method: 'POST', headers, body: payload })).status).toBe(200);
    expect((await fetch(`${origin}/v1/webhooks/razorpay`, { method: 'POST', headers, body: payload })).status).toBe(200);
    expect(outbox).toHaveLength(1);
  });

  it('creates a pending row from inventory reserved without charging', async () => {
    const query = vi.fn(async () => ({ rows: [], rowCount: 0 }));
    await handleInventoryReserved({ query } as unknown as Postgres, {
      eventId: randomUUID(),
      eventType: 'arcade.inventory.reserved.v1',
      version: 1,
      occurredAt: new Date().toISOString(),
      correlationId: randomUUID(),
      producer: 'inventory',
      payload: {
        bookingId: pending.booking_id,
        userId: pending.user_id,
        customerEmail: pending.customer_email,
        machineId: randomUUID(),
        startAt: new Date().toISOString(),
        durationMinutes: 60,
        amountCents: 6000,
        currency: 'INR',
      },
    });
    expect(String(query.mock.calls[0]?.[0])).toContain('PENDING');
    expect(query.mock.calls[0]?.[1]).toEqual(expect.arrayContaining([pending.booking_id, pending.user_id]));
  });

  it('does not emit a second outbox row when finalize sees a completed payment', async () => {
    const completed = { ...pending, status: 'COMPLETED' as const };
    const outbox = vi.fn();
    const db = {
      transaction: async (work: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => work({
        query: vi.fn(async (sql: string) => {
          if (sql.includes('INSERT INTO outbox')) { outbox(); return { rows: [], rowCount: 1 }; }
          return { rows: [completed], rowCount: 1 };
        }),
      }),
    } as unknown as Postgres;
    const row = await finalizePayment(db, completed.id, 'COMPLETED', 'pay_dup');
    expect(row?.status).toBe('COMPLETED');
    expect(outbox).not.toHaveBeenCalled();
  });

  it('expires stale pending payments as failed', async () => {
    const state = { ...pending };
    const db = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("status='PENDING'")) return { rows: [{ ...state }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
      transaction: async (work: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => work({
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FOR UPDATE')) return { rows: [{ ...state }], rowCount: 1 };
          if (sql.includes('UPDATE payments')) {
            state.status = 'FAILED';
            return { rows: [{ ...state }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }),
      }),
    } as unknown as Postgres;
    expect(await expirePendingPayments(db, 600)).toBe(1);
    expect(state.status).toBe('FAILED');
  });

  it('confirms a checkout payment with a valid Razorpay signature', async () => {
    const state = { ...pending };
    const db = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM payments')) return { rows: [{ ...state }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
      transaction: async (work: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => work({
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FOR UPDATE')) return { rows: [{ ...state }], rowCount: 1 };
          if (sql.includes('UPDATE payments')) {
            state.status = 'COMPLETED';
            state.provider_reference = 'pay_checkout';
            return { rows: [{ ...state }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }),
      }),
    } as unknown as Postgres;
    const origin = await serve(db);
    const signature = sign(`${pending.razorpay_order_id}|pay_checkout`, 'key_secret_test');
    const response = await fetch(`${origin}/v1/orders/${pending.booking_id}/confirm`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-auth-subject': pending.user_id!,
        'x-auth-roles': 'CUSTOMER',
      },
      body: JSON.stringify({
        orderId: pending.razorpay_order_id,
        paymentId: 'pay_checkout',
        signature,
      }),
    });
    expect(response.status).toBe(200);
    expect(state.status).toBe('COMPLETED');
  });

  it('tells the booking service a captured payment is paid even after the reservation timer', async () => {
    const state = { ...pending };
    const db = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FROM payments')) return { rows: [{ ...state }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      }),
      transaction: async (work: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => work({
        query: vi.fn(async (sql: string) => {
          if (sql.includes('FOR UPDATE')) return { rows: [{ ...state }], rowCount: 1 };
          if (sql.includes('UPDATE payments')) {
            state.status = 'COMPLETED';
            return { rows: [{ ...state }], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }),
      }),
    } as unknown as Postgres;
    const settled: Array<{ url: string; body: string }> = [];
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/payment-settled')) {
        settled.push({ url, body: String(init?.body ?? '') });
        return Promise.resolve(new Response(JSON.stringify({ success: true }), { status: 200 }));
      }
      return realFetch(input, init);
    });
    try {
      const origin = await serve(db, { bookingServiceUrl: 'http://booking.test' });
      const signature = sign(`${pending.razorpay_order_id}|pay_late`, 'key_secret_test');
      const response = await fetch(`${origin}/v1/orders/${pending.booking_id}/confirm`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-auth-subject': pending.user_id!,
          'x-auth-roles': 'CUSTOMER',
        },
        body: JSON.stringify({
          orderId: pending.razorpay_order_id,
          paymentId: 'pay_late',
          signature,
        }),
      });
      expect(response.status).toBe(200);
      expect(settled).toEqual([
        expect.objectContaining({
          url: `http://booking.test/v1/bookings/${pending.booking_id}/payment-settled`,
          body: expect.stringContaining('"status":"COMPLETED"'),
        }),
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('does not refund a reschedule difference when the visit already moved', async () => {
    const refunds: string[] = [];
    const settled = await confirmReschedule(200, { success: true, data: { moved: true, alreadyApplied: true } }, refunds);
    expect(settled.status).toBe(200);
    expect(refunds).toEqual([]);
  });

  it('refunds a reschedule difference only when the visit was not moved', async () => {
    const refunds: string[] = [];
    const settled = await confirmReschedule(409, { success: false, code: 'HOLD_EXPIRED' }, refunds);
    expect(settled.status).toBe(200);
    expect(refunds).toEqual(['refund']);
  });
});

async function confirmReschedule(settleStatus: number, settleBody: unknown, refunds: string[]) {
  const reschedule = {
    ...pending,
    id: '20000000-0000-4000-8000-000000000002',
    purpose: 'RESCHEDULE',
    reschedule_start_at: '2026-12-18T09:30:00.000Z',
    amount_cents: 147420,
    status: 'PENDING' as const,
  };
  const original = { ...pending, status: 'COMPLETED' as const };
  const db = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('razorpay_order_id')) return { rows: [{ ...reschedule }], rowCount: 1 };
      if (sql.includes("purpose='BOOKING'")) return { rows: [original], rowCount: 1 };
      if (sql.includes('FROM refunds')) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 0 };
    }),
    transaction: async (work: (client: { query: ReturnType<typeof vi.fn> }) => Promise<unknown>) => work({
      query: vi.fn(async (sql: string) => {
        if (sql.includes('FOR UPDATE')) return { rows: [{ ...reschedule }], rowCount: 1 };
        if (sql.includes('UPDATE payments')) {
          reschedule.status = 'COMPLETED';
          return { rows: [{ ...reschedule }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO refunds')) {
          refunds.push('refund');
          return { rows: [{ id: '40000000-0000-4000-8000-000000000099' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 1 };
      }),
    }),
  } as unknown as Postgres;
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/reschedule/settle')) {
      return Promise.resolve(new Response(JSON.stringify(settleBody), { status: settleStatus }));
    }
    if (url.includes('/v1/bookings/')) {
      return Promise.resolve(new Response(JSON.stringify({ success: true, data: {} }), { status: 200 }));
    }
    return realFetch(input, init);
  });
  try {
    const origin = await serve(db, { bookingServiceUrl: 'http://booking.test' });
    const signature = sign(`${pending.razorpay_order_id}|pay_move`, 'key_secret_test');
    return await fetch(`${origin}/v1/orders/${pending.booking_id}/confirm`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-auth-subject': pending.user_id!,
        'x-auth-roles': 'CUSTOMER',
      },
      body: JSON.stringify({
        orderId: pending.razorpay_order_id,
        paymentId: 'pay_move',
        signature,
      }),
    });
  } finally {
    vi.unstubAllGlobals();
  }
}
