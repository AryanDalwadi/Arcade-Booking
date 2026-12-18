import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { Router } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QuoteProvider } from '../src/adapters/catalog';
import type { Postgres } from '../src/adapters/postgres';
import { registerRescheduleRoutes } from '../src/application/reschedule';
import { createHttpApp } from '../src/http/app';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) =>
    new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()))));
});

const bookingId = '49711c11-175b-48d2-868c-60a6934e8af4';
const startAt = '2026-12-18T09:30:00.000Z';

async function serve(query: Postgres['query']): Promise<string> {
  const router = Router();
  registerRescheduleRoutes(router, {
    db: { query } as Postgres,
    quotes: { quote: vi.fn() } as unknown as QuoteProvider,
    inventory: { available: vi.fn(async () => true) },
  });
  const app = createHttpApp({
    dbReady: async () => true,
    dependencyReady: () => true,
    routes: router,
  });
  const server = createServer(app).listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function settle(origin: string) {
  return fetch(`${origin}/v1/bookings/${bookingId}/reschedule/settle`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-auth-subject': '10000000-0000-4000-8000-000000000001',
      'x-auth-roles': 'ADMIN',
    },
    body: JSON.stringify({ startAt, status: 'COMPLETED' }),
  });
}

describe('reschedule settlement replay', () => {
  it('accepts a second report after the visit has already moved', async () => {
    const origin = await serve(vi.fn(async (sql: string) => {
      if (sql.includes("status='COMPLETED'")) return { rows: [{ id: 'hold-done' }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    }));
    const response = await settle(origin);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, data: { moved: true, alreadyApplied: true } });
  });

  it('still refuses a payment that arrived after the hold ran out', async () => {
    const origin = await serve(vi.fn(async () => ({ rows: [], rowCount: 0 })));
    const response = await settle(origin);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'HOLD_EXPIRED' });
  });
});
