import { type AddressInfo } from 'node:net';
import { createServer, type Server } from 'node:http';
import jwt from 'jsonwebtoken';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import type { RateLimitStore } from './rate-limit.js';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) =>
    new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))));
});

function config(overrides: NodeJS.ProcessEnv = {}) {
  return loadConfig({
    NODE_ENV: 'test',
    JWT_SECRET: 'a-test-secret-with-32-characters',
    ...overrides,
  });
}

async function serve(overrides: NodeJS.ProcessEnv = {}) {
  const server = createApp(config(overrides)).listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const port = (server.address() as AddressInfo).port;
  return `http://127.0.0.1:${port}`;
}

async function serveUpstream(
  handler: Parameters<typeof createServer>[0],
): Promise<string> {
  const server = createServer(handler).listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('API gateway', () => {
  it('reports health and returns a correlation ID', async () => {
    const origin = await serve();
    const response = await fetch(`${origin}/health`, { headers: { 'x-correlation-id': 'test-request' } });
    expect(response.status).toBe(200);
    expect(response.headers.get('x-correlation-id')).toBe('test-request');
    expect(await response.json()).toMatchObject({ status: 'ok', service: 'api-gateway' });
  });

  it('lets guests read published reviews', async () => {
    const upstream = await serveUpstream((request, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ path: request.url }));
    });
    const origin = await serve({ BOOKING_SERVICE_URL: upstream });
    const summary = await fetch(`${origin}/api/booking/reviews/summary?venueId=20000000-0000-4000-8000-000000000001`);
    expect(summary.status).toBe(200);
    expect(await summary.json()).toEqual({ path: '/v1/reviews/summary?venueId=20000000-0000-4000-8000-000000000001' });
    const mine = await fetch(`${origin}/api/booking/reviews/mine`);
    expect(mine.status).toBe(401);
  });

  it('lets guests use the AI chat routes and still verifies a supplied token', async () => {
    const upstream = await serveUpstream((request, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({
        path: request.url,
        subject: request.headers['x-auth-subject'] ?? null,
        session: request.headers['x-ai-session'] ?? null,
      }));
    });
    const secret = 'a-test-secret-with-32-characters';
    const origin = await serve({ AI_SERVICE_URL: upstream, JWT_SECRET: secret });
    const guest = await fetch(`${origin}/api/ai/suggestions`, { headers: { 'x-ai-session': 'guest-session-token' } });
    expect(guest.status).toBe(200);
    expect(await guest.json()).toEqual({ path: '/v1/suggestions', subject: null, session: 'guest-session-token' });

    const invalid = await fetch(`${origin}/api/ai/chat`, {
      method: 'POST',
      headers: { authorization: 'Bearer not-a-token' },
    });
    expect(invalid.status).toBe(401);

    const token = jwt.sign({ sub: 'customer-1', roles: ['CUSTOMER'] }, secret);
    const signedIn = await fetch(`${origin}/api/ai/conversations`, {
      headers: { authorization: `Bearer ${token}`, 'x-ai-session': 'guest-session-token' },
    });
    expect(signedIn.status).toBe(200);
    expect(await signedIn.json()).toEqual({
      path: '/v1/conversations',
      subject: 'customer-1',
      session: 'guest-session-token',
    });
  });

  it('protects service routes', async () => {
    const origin = await serve();
    const response = await fetch(`${origin}/api/booking/bookings`);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('proxies public identity routes to the service v1 API', async () => {
    const upstream = await serveUpstream((request, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ path: request.url }));
    });
    const origin = await serve({ IDENTITY_SERVICE_URL: upstream });
    const response = await fetch(`${origin}/api/identity/auth/login`, { method: 'POST' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ path: '/v1/auth/login' });
  });

  it('proxies guest catalog reads without a token', async () => {
    const upstream = await serveUpstream((request, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ path: request.url, subject: request.headers['x-auth-subject'] ?? null }));
    });
    const origin = await serve({ CATALOG_SERVICE_URL: upstream });
    const response = await fetch(`${origin}/api/catalog/venues`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ path: '/v1/venues', subject: null });
  });

  it('forwards verified identity claims to protected services', async () => {
    const upstream = await serveUpstream((request, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({
        subject: request.headers['x-auth-subject'],
        roles: request.headers['x-auth-roles'],
      }));
    });
    const secret = 'a-test-secret-with-32-characters';
    const token = jwt.sign({ sub: 'user-123', roles: ['CUSTOMER'] }, secret);
    const origin = await serve({ CATALOG_SERVICE_URL: upstream, JWT_SECRET: secret });
    const response = await fetch(`${origin}/api/catalog/machines`, {
      headers: {
        authorization: `Bearer ${token}`,
        'x-auth-subject': 'attacker',
        'x-auth-roles': 'ADMIN',
      },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ subject: 'user-123', roles: 'CUSTOMER' });
  });

  it('blocks customer mutations and allows staff catalog mutations', async () => {
    const upstream = await serveUpstream((_request, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ success: true }));
    });
    const secret = 'a-test-secret-with-32-characters';
    const origin = await serve({ CATALOG_SERVICE_URL: upstream, JWT_SECRET: secret });
    const customer = jwt.sign({ sub: 'customer-1', roles: ['CUSTOMER'] }, secret);
    const staff = jwt.sign({ sub: 'staff-1', roles: ['STAFF'] }, secret);

    expect((await fetch(`${origin}/api/catalog/machines`, {
      method: 'POST',
      headers: { authorization: `Bearer ${customer}` },
    })).status).toBe(403);
    expect((await fetch(`${origin}/api/catalog/machines`, {
      method: 'POST',
      headers: { authorization: `Bearer ${staff}` },
    })).status).toBe(200);
  });

  it('keeps analytics utilization on staff routes only', async () => {
    const upstream = await serveUpstream((_request, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ success: true, data: { venueMinutes: 0 } }));
    });
    const secret = 'a-test-secret-with-32-characters';
    const origin = await serve({ ANALYTICS_SERVICE_URL: upstream, JWT_SECRET: secret });
    const customer = jwt.sign({ sub: 'customer-1', roles: ['CUSTOMER'] }, secret);
    const staff = jwt.sign({ sub: 'staff-1', roles: ['STAFF'] }, secret);
    expect((await fetch(`${origin}/api/analytics/utilization`, {
      headers: { authorization: `Bearer ${customer}` },
    })).status).toBe(403);
    expect((await fetch(`${origin}/api/analytics/utilization`, {
      headers: { authorization: `Bearer ${staff}` },
    })).status).toBe(200);
  });

  it('lets customers create payment orders and accepts the Razorpay webhook without a JWT', async () => {
    const upstream = await serveUpstream((_request, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ success: true }));
    });
    const secret = 'a-test-secret-with-32-characters';
    const origin = await serve({ PAYMENT_SERVICE_URL: upstream, JWT_SECRET: secret });
    const customer = jwt.sign({ sub: 'customer-1', roles: ['CUSTOMER'], email: 'player@example.com' }, secret);
    expect((await fetch(`${origin}/api/payment/orders`, {
      method: 'POST',
      headers: { authorization: `Bearer ${customer}`, 'content-type': 'application/json' },
      body: JSON.stringify({ bookingId: '30000000-0000-4000-8000-000000000001' }),
    })).status).toBe(200);
    expect((await fetch(`${origin}/api/payment/orders/30000000-0000-4000-8000-000000000001/confirm`, {
      method: 'POST',
      headers: { authorization: `Bearer ${customer}`, 'content-type': 'application/json' },
      body: JSON.stringify({ orderId: 'order_test', paymentId: 'pay_test', signature: 'sig_test' }),
    })).status).toBe(200);
    expect((await fetch(`${origin}/api/payment/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })).status).toBe(200);
    expect((await fetch(`${origin}/api/payment/payments/20000000-0000-4000-8000-000000000001`, {
      headers: { authorization: `Bearer ${customer}` },
    })).status).toBe(403);
  });

  it('forwards a verified email claim', async () => {
    const upstream = await serveUpstream((request, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ email: request.headers['x-auth-email'] }));
    });
    const secret = 'a-test-secret-with-32-characters';
    const token = jwt.sign({ sub: 'user-123', roles: ['CUSTOMER'], email: 'player@example.com' }, secret);
    const origin = await serve({ BOOKING_SERVICE_URL: upstream, JWT_SECRET: secret });
    const response = await fetch(`${origin}/api/booking/bookings`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(await response.json()).toEqual({ email: 'player@example.com' });
  });

  it('blocks customers and internal staff routes at the gateway', async () => {
    const upstream = await serveUpstream((_request, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ success: true, data: [] }));
    });
    const secret = 'a-test-secret-with-32-characters';
    const origin = await serve({ STAFF_SERVICE_URL: upstream, JWT_SECRET: secret });
    const customer = jwt.sign({ sub: 'customer-1', roles: ['CUSTOMER'] }, secret);
    const staff = jwt.sign({ sub: 'staff-1', roles: ['STAFF'] }, secret);

    expect((await fetch(`${origin}/api/staff/dashboard`, {
      headers: { authorization: `Bearer ${customer}` },
    })).status).toBe(403);
    expect((await fetch(`${origin}/api/staff/internal/venue-scope/staff-1`, {
      headers: { authorization: `Bearer ${staff}` },
    })).status).toBe(404);
    expect((await fetch(`${origin}/api/staff/me`, {
      headers: { authorization: `Bearer ${staff}` },
    })).status).toBe(200);
  });

  it('reserves identity group mutations for administrators', async () => {
    const secret = 'a-test-secret-with-32-characters';
    const origin = await serve({ JWT_SECRET: secret });
    const staff = jwt.sign({ sub: 'staff-1', roles: ['STAFF'] }, secret);
    const response = await fetch(`${origin}/api/identity/user-groups`, {
      method: 'POST',
      headers: { authorization: `Bearer ${staff}` },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'ROLE_REQUIRED' });
  });

  it('reserves customer lookup and staff party claim for staff', async () => {
    const secret = 'a-test-secret-with-32-characters';
    const origin = await serve({ JWT_SECRET: secret });
    const customer = jwt.sign({ sub: 'customer-1', roles: ['CUSTOMER'] }, secret);
    expect((await fetch(`${origin}/api/identity/customers/lookup?phone=9876543210`, {
      headers: { authorization: `Bearer ${customer}` },
    })).status).toBe(403);
    expect((await fetch(`${origin}/api/identity/customers/search?q=987`, {
      headers: { authorization: `Bearer ${customer}` },
    })).status).toBe(403);
    expect((await fetch(`${origin}/api/booking/party-holds/30000000-0000-4000-8000-000000000001/staff-claim`, {
      method: 'POST',
      headers: { authorization: `Bearer ${customer}`, 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'a'.repeat(24), userId: '10000000-0000-4000-8000-000000000001' }),
    })).status).toBe(403);
  });

  it('reserves identity user mutations for administrators', async () => {
    const secret = 'a-test-secret-with-32-characters';
    const origin = await serve({ JWT_SECRET: secret });
    const staff = jwt.sign({ sub: 'staff-1', roles: ['STAFF'] }, secret);
    const response = await fetch(`${origin}/api/identity/users`, {
      method: 'POST',
      headers: { authorization: `Bearer ${staff}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'new@example.com',
        password: 'ArcadePass123!',
        displayName: 'New User',
      }),
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'ROLE_REQUIRED' });
  });

  it('keeps live healthy while readiness drains', async () => {
    const server = createApp(config(), undefined, () => false).listen(0);
    servers.push(server);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect((await fetch(`${origin}/health/live`)).status).toBe(200);
    const ready = await fetch(`${origin}/health`);
    expect(ready.status).toBe(503);
    expect(await ready.json()).toMatchObject({ status: 'draining', service: 'api-gateway' });
  });

  it('limits repeated requests by client', async () => {
    const origin = await serve({ RATE_LIMIT_MAX: '1' });
    expect((await fetch(`${origin}/api/booking/bookings`)).status).toBe(401);
    expect((await fetch(`${origin}/api/booking/bookings`)).status).toBe(429);
  });

  it('fails open when the rate-limit store is unavailable', async () => {
    const store: RateLimitStore = {
      increment: async () => {
        throw new Error('Redis down');
      },
    };
    const server = createApp(config({ RATE_LIMIT_MAX: '1' }), store).listen(0);
    servers.push(server);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    expect((await fetch(`${origin}/api/booking/bookings`)).status).toBe(401);
    expect((await fetch(`${origin}/api/booking/bookings`)).status).toBe(401);
  });
});
