import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bootstrapAdmin, identityRoutes } from '../src/application/context';
import { Postgres } from '../src/adapters/postgres';
import { parseEnv } from '../src/config/env';
import { createHttpApp } from '../src/http/app';

const servers: Server[] = [];
const env = parseEnv({
  NODE_ENV: 'test',
  JWT_SECRET: 'identity-test-secret-with-32-characters',
});

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) =>
    new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()))));
});

function redisMock() {
  const store = new Map<string, string>();
  return {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => { store.set(key, value); }),
    del: vi.fn(async (key: string) => { store.delete(key); }),
    incr: vi.fn(async (key: string) => {
      const next = Number(store.get(key) ?? '0') + 1;
      store.set(key, String(next));
      return next;
    }),
    expire: vi.fn(async () => undefined),
  };
}

async function serve(query: ReturnType<typeof vi.fn>, redis = redisMock()): Promise<string> {
  const db = { query } as unknown as Postgres;
  const app = createHttpApp({
    dbReady: async () => true,
    dependencyReady: () => true,
    routes: identityRoutes(db, env, redis),
  });
  const server = createServer(app).listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function userRow(passwordHash: string) {
  return {
    id: '10000000-0000-4000-8000-000000000001',
    email: 'player@example.com',
    display_name: 'Test Player',
    phone: null,
    staff_code: null,
    account_status: 'REGISTERED',
    mobile_verified: false,
    password_hash: passwordHash,
    roles: ['CUSTOMER'],
    active: true,
    group_id: '30000000-0000-4000-8000-000000000001',
    group_name: 'CUSTOMER',
    created_at: new Date('2026-01-01T00:00:00.000Z'),
  };
}

describe('identity authentication', () => {
  it('registers a user with a bcrypt hash and never returns the hash', async () => {
    let insertedHash = '';
    const query = vi.fn(async (_sql: string, values: unknown[]) => {
      insertedHash = String(values[2]);
      return { rows: [userRow(insertedHash)], rowCount: 1 };
    });
    const origin = await serve(query);

    const response = await fetch(`${origin}/v1/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'player@example.com',
        password: 'ArcadePass123!',
        displayName: 'Test Player',
      }),
    });
    const body = await response.json() as { data: Record<string, unknown> };

    expect(response.status).toBe(201);
    expect(insertedHash).not.toBe('ArcadePass123!');
    expect(await bcrypt.compare('ArcadePass123!', insertedHash)).toBe(true);
    expect(body.data).not.toHaveProperty('password_hash');
  });

  it('returns a conflict when the email already exists', async () => {
    const origin = await serve(vi.fn(async () => ({ rows: [], rowCount: 0 })));
    const response = await fetch(`${origin}/v1/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'player@example.com',
        password: 'ArcadePass123!',
        displayName: 'Test Player',
      }),
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'EMAIL_ALREADY_REGISTERED' });
  });

  it('issues a scoped JWT for valid credentials', async () => {
    const passwordHash = await bcrypt.hash('ArcadePass123!', 4);
    const origin = await serve(vi.fn(async () => ({
      rows: [userRow(passwordHash)],
      rowCount: 1,
    })));
    const response = await fetch(`${origin}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'player@example.com', password: 'ArcadePass123!' }),
    });
    const body = await response.json() as { data: { token: string } };
    const claims = jwt.verify(body.data.token, env.JWT_SECRET, {
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    });

    expect(response.status).toBe(200);
    expect(claims).toMatchObject({
      sub: '10000000-0000-4000-8000-000000000001',
      roles: ['CUSTOMER'],
    });
  });

  it('sends a visible OTP for a new mobile number', async () => {
    const origin = await serve(vi.fn(async () => ({ rows: [], rowCount: 0 })));
    const response = await fetch(`${origin}/v1/auth/otp/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phone: '9876543210', displayName: 'New Player' }),
    });
    const body = await response.json() as { data: { sent: boolean; isNewUser: boolean; otp?: string } };
    expect(response.status).toBe(200);
    expect(body.data.sent).toBe(true);
    expect(body.data.isNewUser).toBe(true);
  });

  it('issues a JWT for a Staff ID and password', async () => {
    const passwordHash = await bcrypt.hash('ArcadePass123!', 4);
    const origin = await serve(vi.fn(async () => ({
      rows: [{ ...userRow(passwordHash), staff_code: 'EMP-001', roles: ['STAFF'] }],
      rowCount: 1,
    })));
    const response = await fetch(`${origin}/v1/auth/staff-login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ staffId: 'emp-001', password: 'ArcadePass123!' }),
    });
    const body = await response.json() as { data: { token: string; user: { staffCode: string | null } } };
    expect(response.status).toBe(200);
    expect(body.data.user.staffCode).toBe('EMP-001');
    expect(jwt.verify(body.data.token, env.JWT_SECRET, {
      issuer: env.JWT_ISSUER,
      audience: env.JWT_AUDIENCE,
    })).toMatchObject({ roles: ['STAFF'] });
  });

  it('lets staff search customers while typing a mobile number', async () => {
    const origin = await serve(vi.fn(async () => ({
      rows: [{ ...userRow('hash'), phone: '9876543210', mobile_verified: true }],
      rowCount: 1,
    })));
    const response = await fetch(`${origin}/v1/customers/search?q=98765`, {
      headers: { 'x-auth-subject': '10000000-0000-4000-8000-000000000099', 'x-auth-roles': 'STAFF' },
    });
    const body = await response.json() as { data: Array<{ phone: string }> };
    expect(response.status).toBe(200);
    expect(body.data[0]?.phone).toBe('9876543210');
  });

  it('lets staff look up a customer by mobile number', async () => {
    const origin = await serve(vi.fn(async () => ({
      rows: [{ ...userRow('hash'), phone: '9876543210', mobile_verified: true }],
      rowCount: 1,
    })));
    const response = await fetch(`${origin}/v1/customers/lookup?phone=9876543210`, {
      headers: { 'x-auth-subject': '10000000-0000-4000-8000-000000000099', 'x-auth-roles': 'STAFF' },
    });
    const body = await response.json() as { data: { phone: string; accountStatus: string } };
    expect(response.status).toBe(200);
    expect(body.data.phone).toBe('9876543210');
    expect(body.data.accountStatus).toBe('REGISTERED');
  });

  it('creates a guest customer for walk-in booking', async () => {
    const origin = await serve(vi.fn(async (sql: string) => {
      if (sql.includes('WHERE u.phone=$1')) return { rows: [], rowCount: 0 };
      return {
        rows: [{
          ...userRow('hash'),
          email: null,
          phone: '9876543210',
          display_name: 'Walk In',
          account_status: 'GUEST',
          mobile_verified: false,
        }],
        rowCount: 1,
      };
    }));
    const response = await fetch(`${origin}/v1/customers/guest`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-auth-subject': '10000000-0000-4000-8000-000000000099',
        'x-auth-roles': 'STAFF',
      },
      body: JSON.stringify({ phone: '9876543210', displayName: 'Walk In' }),
    });
    const body = await response.json() as { data: { accountStatus: string; mobileVerified: boolean } };
    expect(response.status).toBe(201);
    expect(body.data.accountStatus).toBe('GUEST');
    expect(body.data.mobileVerified).toBe(false);
  });

  it('upgrades a guest account when the same mobile verifies OTP', async () => {
    const redis = redisMock();
    await redis.set('otp:code:9876543210', JSON.stringify({ otp: '123456', displayName: 'Walk In' }));
    const guest = {
      ...userRow('hash'),
      email: null,
      phone: '9876543210',
      display_name: 'Walk In',
      account_status: 'GUEST',
      mobile_verified: false,
    };
    let upgraded = false;
    const origin = await serve(vi.fn(async (sql: string) => {
      if (sql.includes('UPDATE users SET account_status')) {
        upgraded = true;
        return { rows: [], rowCount: 1 };
      }
      return {
        rows: [upgraded ? { ...guest, account_status: 'REGISTERED', mobile_verified: true } : guest],
        rowCount: 1,
      };
    }), redis);
    const response = await fetch(`${origin}/v1/auth/otp/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phone: '9876543210', otp: '123456' }),
    });
    const body = await response.json() as { data: { user: { id: string; accountStatus: string; mobileVerified: boolean } } };
    expect(response.status).toBe(200);
    expect(body.data.user.id).toBe(guest.id);
    expect(body.data.user.accountStatus).toBe('REGISTERED');
    expect(body.data.user.mobileVerified).toBe(true);
  });

  it('returns the existing customer when guest create repeats the same mobile', async () => {
    const origin = await serve(vi.fn(async () => ({
      rows: [{
        ...userRow('hash'),
        email: null,
        phone: '9876543210',
        display_name: 'Walk In',
        account_status: 'GUEST',
        mobile_verified: false,
      }],
      rowCount: 1,
    })));
    const response = await fetch(`${origin}/v1/customers/guest`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-auth-subject': '10000000-0000-4000-8000-000000000099',
        'x-auth-roles': 'STAFF',
      },
      body: JSON.stringify({ phone: '9876543210', displayName: 'Walk In' }),
    });
    const body = await response.json() as { data: { id: string; accountStatus: string } };
    expect(response.status).toBe(200);
    expect(body.data.id).toBe('10000000-0000-4000-8000-000000000001');
    expect(body.data.accountStatus).toBe('GUEST');
  });
});

describe('identity authorization', () => {
  it('denies CUSTOMER access to the user directory', async () => {
    const query = vi.fn();
    const origin = await serve(query);
    const response = await fetch(`${origin}/v1/users`, {
      headers: {
        'x-auth-subject': '10000000-0000-4000-8000-000000000001',
        'x-auth-roles': 'CUSTOMER',
      },
    });
    expect(response.status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });

  it('allows STAFF to read users but not mutate groups', async () => {
    const query = vi.fn(async () => ({ rows: [], rowCount: 0 }));
    const origin = await serve(query);
    const headers = {
      'content-type': 'application/json',
      'x-auth-subject': '10000000-0000-4000-8000-000000000001',
      'x-auth-roles': 'STAFF',
    };
    expect((await fetch(`${origin}/v1/users`, { headers })).status).toBe(200);
    expect((await fetch(`${origin}/v1/user-groups`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Tournament Team' }),
    })).status).toBe(403);
  });

  it('allows ADMIN to create custom groups but not reserved system groups', async () => {
    const query = vi.fn(async () => ({
      rows: [{
        id: '20000000-0000-4000-8000-000000000001',
        name: 'Tournament Team',
        system_admin: false,
        active: true,
        members: [],
      }],
      rowCount: 1,
    }));
    const origin = await serve(query);
    const headers = {
      'content-type': 'application/json',
      'x-auth-subject': '10000000-0000-4000-8000-000000000001',
      'x-auth-roles': 'ADMIN',
    };
    expect((await fetch(`${origin}/v1/user-groups`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Tournament Team' }),
    })).status).toBe(201);
    expect((await fetch(`${origin}/v1/user-groups`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'ADMIN' }),
    })).status).toBe(409);
  });

  it('bootstraps only an existing email into ADMIN', async () => {
    const query = vi.fn(async (_sql: string, values: unknown[]) => {
      void _sql;
      return { rows: [{ found: true }], rowCount: 1, values };
    });
    const found = await bootstrapAdmin({ query } as unknown as Postgres, 'Admin@Example.com');
    expect(found).toBe(true);
    expect(query.mock.calls[0]?.[1]).toEqual(['admin@example.com']);
  });

  it('refuses to remove the last administrator', async () => {
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes('SELECT name FROM user_groups')) {
          return { rows: [{ name: 'ADMIN' }], rowCount: 1 };
        }
        if (sql.includes('SELECT 1 FROM user_group_members')) {
          return { rows: [{}], rowCount: 1 };
        }
        if (sql.includes('SELECT count(*)')) {
          return { rows: [{ count: '1' }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      }),
    };
    const db = {
      query: vi.fn(),
      transaction: async (work: (value: typeof client) => Promise<unknown>) => work(client),
    } as unknown as Postgres;
    const app = createHttpApp({
      dbReady: async () => true,
      dependencyReady: () => true,
      routes: identityRoutes(db, env, redisMock()),
    });
    const server = createServer(app).listen(0);
    servers.push(server);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const response = await fetch(
      `${origin}/v1/user-groups/20000000-0000-4000-8000-000000000001/users/10000000-0000-4000-8000-000000000001`,
      {
        method: 'DELETE',
        headers: {
          'x-auth-subject': '10000000-0000-4000-8000-000000000001',
          'x-auth-roles': 'ADMIN',
        },
      },
    );
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'LAST_ADMIN_REQUIRED' });
  });

  it('allows renaming a system role group', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT name, system_admin, active FROM user_groups')) {
        return { rows: [{ name: 'CUSTOMER', system_admin: false, active: true }], rowCount: 1 };
      }
      if (sql.includes('SELECT id FROM user_groups WHERE upper(name)')) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes('UPDATE user_groups')) {
        return {
          rows: [{
            id: '20000000-0000-4000-8000-000000000001',
            name: 'Players',
            system_admin: false,
            active: true,
            members: [],
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM user_group_members WHERE group_id')) {
        return { rows: [{ members: [] }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const origin = await serve(query);
    const response = await fetch(`${origin}/v1/user-groups/20000000-0000-4000-8000-000000000001`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        'x-auth-subject': '10000000-0000-4000-8000-000000000001',
        'x-auth-roles': 'ADMIN',
      },
      body: JSON.stringify({ name: 'Players', active: true }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { name: 'Players' } });
  });

  it('allows updating flags on a reserved system group without changing its name', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT name, system_admin, active FROM user_groups')) {
        return { rows: [{ name: 'ADMIN', system_admin: true, active: true }], rowCount: 1 };
      }
      if (sql.includes('UPDATE user_groups')) {
        return {
          rows: [{
            id: '20000000-0000-4000-8000-000000000001',
            name: 'ADMIN',
            system_admin: false,
            active: false,
            members: [],
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM user_group_members WHERE group_id')) {
        return { rows: [{ members: [] }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const origin = await serve(query);
    const response = await fetch(`${origin}/v1/user-groups/20000000-0000-4000-8000-000000000001`, {
      method: 'PATCH',
      headers: {
        'content-type': 'application/json',
        'x-auth-subject': '10000000-0000-4000-8000-000000000001',
        'x-auth-roles': 'ADMIN',
      },
      body: JSON.stringify({ name: 'ADMIN', systemAdmin: false, active: false }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { name: 'ADMIN', systemAdmin: false, active: false },
    });
  });

  it('blocks deleting a user group that still has members', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('SELECT name FROM user_groups')) {
        return { rows: [{ name: 'Tournament Team' }], rowCount: 1 };
      }
      if (sql.includes('SELECT count(*)')) {
        return { rows: [{ count: '2' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const origin = await serve(query);
    const response = await fetch(`${origin}/v1/user-groups/20000000-0000-4000-8000-000000000001`, {
      method: 'DELETE',
      headers: {
        'x-auth-subject': '10000000-0000-4000-8000-000000000001',
        'x-auth-roles': 'ADMIN',
      },
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: 'GROUP_HAS_MEMBERS' });
  });
});
