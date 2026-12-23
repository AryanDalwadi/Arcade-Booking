import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Postgres } from '../src/adapters/postgres';
import { staffRoutes } from '../src/application/routes';
import { createHttpApp } from '../src/http/app';

const servers: Server[] = [];
const adminId = '10000000-0000-4000-8000-000000000001';
const staffUserId = '20000000-0000-4000-8000-000000000002';
const managerUserId = '30000000-0000-4000-8000-000000000003';
const staffProfileId = '40000000-0000-4000-8000-000000000004';
const managerProfileId = '50000000-0000-4000-8000-000000000005';
const venueId = '60000000-0000-4000-8000-000000000006';
const otherVenueId = '70000000-0000-4000-8000-000000000007';

afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(servers.splice(0).map((server) =>
    new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()))));
});

type Query = (sql: string, values?: readonly unknown[]) => Promise<{ rows: unknown[]; rowCount: number }>;

async function serve(query: Query): Promise<string> {
  const db = {
    query,
    transaction: async (work: (client: { query: Query }) => Promise<unknown>) => work({ query }),
  } as unknown as Postgres;
  const app = createHttpApp({
    dbReady: async () => true,
    dependencyReady: () => true,
    routes: staffRoutes(db),
  });
  const server = createServer(app).listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function profile(overrides: Record<string, unknown> = {}) {
  return {
    id: staffProfileId,
    user_id: staffUserId,
    employee_code: 'EMP-001',
    display_name: 'Front Desk',
    email: 'desk@example.com',
    phone: '9999999999',
    photo_url: 'data:image/png;base64,aaa',
    designation: 'Front Desk',
    department: 'Operations',
    joining_date: '2026-12-22',
    status: 'ACTIVE',
    created_at: new Date('2026-12-22T00:00:00.000Z'),
    updated_at: new Date('2026-12-22T00:00:00.000Z'),
    ...overrides,
  };
}

function stubIdentity(options: {
  userId: string;
  admin?: boolean;
  active?: boolean;
  modules?: string[];
  menus?: Array<{ url: string; canAll?: boolean; canAdd?: boolean; canEdit?: boolean; canDetails?: boolean }>;
}) {
  const originalFetch = globalThis.fetch.bind(globalThis);
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/staff-access')) {
      return Response.json({
        success: true,
        data: {
          admin: Boolean(options.admin),
          active: options.active ?? true,
          modules: options.modules ?? ['staff'],
          menus: (options.menus ?? [
            { url: '/admin/staff', canDetails: true, canAdd: true, canEdit: true },
            { url: '/admin/staff/directory', canDetails: true, canAdd: true, canEdit: true },
            { url: '/admin/staff/me', canDetails: true },
            { url: '/admin/staff/tasks', canDetails: true, canEdit: true },
          ]).map((menu) => ({
            url: menu.url,
            canAll: Boolean(menu.canAll),
            canAdd: Boolean(menu.canAdd),
            canDelete: false,
            canEdit: Boolean(menu.canEdit),
            canDetails: Boolean(menu.canDetails),
          })),
        },
      });
    }
    if (url.includes('/internal/users/')) {
      return Response.json({
        success: true,
        data: {
          id: options.userId,
          email: 'user@example.com',
          displayName: 'User',
          roles: options.admin ? ['ADMIN'] : ['STAFF'],
          active: options.active ?? true,
        },
      });
    }
    if (!url.includes('127.0.0.1') && url.includes('/v1/venues')) {
      return Response.json({
        success: true,
        data: [
          { id: venueId, name: 'Palladium Mall', timezone: 'Asia/Kolkata', active: true },
          { id: otherVenueId, name: 'Phonix Mall', timezone: 'Asia/Kolkata', active: true },
        ],
      });
    }
    if (!url.includes('127.0.0.1')) {
      return Response.json({ success: false, message: 'Not found', code: 'NOT_FOUND' }, { status: 404 });
    }
    return originalFetch(input, init);
  }));
}

function staffQuery(actor: 'front' | 'manager' | 'admin'): Query {
  return async (sql, values = []) => {
    if (sql.includes('FROM staff_profiles WHERE user_id=$1')) {
      if (actor === 'admin') return { rows: [], rowCount: 0 };
      if (actor === 'manager') {
        return {
          rows: [profile({
            id: managerProfileId,
            user_id: managerUserId,
            employee_code: 'EMP-002',
            display_name: 'Venue Manager',
            designation: 'Venue Manager',
          })],
          rowCount: 1,
        };
      }
      return { rows: [profile()], rowCount: 1 };
    }
    if (sql.includes('FROM staff_venue_assignments WHERE staff_id=$1 AND ended_at IS NULL')) {
      return { rows: [{ venue_id: venueId }], rowCount: 1 };
    }
    if (sql.includes('FROM staff_profiles WHERE id=$1')) {
      const id = String(values[0]);
      if (id === managerProfileId) {
        return {
          rows: [profile({
            id: managerProfileId,
            user_id: managerUserId,
            designation: 'Venue Manager',
          })],
          rowCount: 1,
        };
      }
      return { rows: [profile()], rowCount: 1 };
    }
    if (sql.includes('FROM staff_venue_assignments WHERE staff_id=$1 ORDER BY')) {
      return { rows: [{ venue_id: venueId, is_primary: true, started_at: new Date(), ended_at: null }], rowCount: 1 };
    }
    if (sql.includes('FROM staff_profiles ORDER BY employee_code')) {
      return { rows: [profile()], rowCount: 1 };
    }
    if (sql.includes('FROM staff_tasks')) {
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  };
}

describe('staff authorization', () => {
  it('rejects customers and missing auth context', async () => {
    const origin = await serve(async () => ({ rows: [], rowCount: 0 }));
    expect((await fetch(`${origin}/v1/dashboard`)).status).toBe(401);
    expect((await fetch(`${origin}/v1/dashboard`, {
      headers: { 'x-auth-subject': staffUserId, 'x-auth-roles': 'CUSTOMER' },
    })).status).toBe(403);
  });

  it('requires the internal token for venue scope', async () => {
    const origin = await serve(async () => ({ rows: [], rowCount: 0 }));
    const denied = await fetch(`${origin}/v1/internal/venue-scope/${staffUserId}`);
    expect(denied.status).toBe(403);
    const allowed = await fetch(`${origin}/v1/internal/venue-scope/${staffUserId}`, {
      headers: { 'x-internal-token': 'local-internal-service-token' },
    });
    expect(allowed.status).toBe(200);
  });

  it('blocks staff without the Staff module', async () => {
    stubIdentity({ userId: staffUserId, modules: ['bookings'] });
    const origin = await serve(staffQuery('front'));
    const response = await fetch(`${origin}/v1/me`, {
      headers: { 'x-auth-subject': staffUserId, 'x-auth-roles': 'STAFF' },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'MODULE_DENIED' });
  });

  it('blocks staff without rights for the requested screen', async () => {
    stubIdentity({
      userId: staffUserId,
      menus: [{ url: '/admin/staff/me', canDetails: true }],
    });
    const origin = await serve(staffQuery('front'));
    const response = await fetch(`${origin}/v1/profiles`, {
      headers: { 'x-auth-subject': staffUserId, 'x-auth-roles': 'STAFF' },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'SCREEN_DENIED' });
  });

  it('keeps front desk staff on self-service reads', async () => {
    stubIdentity({ userId: staffUserId });
    const origin = await serve(staffQuery('front'));
    const headers = { 'x-auth-subject': staffUserId, 'x-auth-roles': 'STAFF' };

    const dashboard = await fetch(`${origin}/v1/dashboard`, { headers });
    expect(dashboard.status).toBe(403);
    expect(await dashboard.json()).toMatchObject({ code: 'STAFF_MANAGER_REQUIRED' });

    const directory = await fetch(`${origin}/v1/profiles`, { headers });
    expect(directory.status).toBe(403);

    const otherProfile = await fetch(`${origin}/v1/profiles/${managerProfileId}`, { headers });
    expect(otherProfile.status).toBe(403);

    const me = await fetch(`${origin}/v1/me`, { headers });
    expect(me.status).toBe(200);
    const body = await me.json() as { data: { employeeCode: string; phone: string | null } };
    expect(body.data.employeeCode).toBe('EMP-001');
    expect(body.data.phone).toBeNull();

    const colleagues = await fetch(`${origin}/v1/colleagues`, { headers });
    expect(colleagues.status).toBe(200);
  });

  it('lets a venue manager read staff in an assigned venue', async () => {
    stubIdentity({ userId: managerUserId });
    const origin = await serve(staffQuery('manager'));
    const response = await fetch(`${origin}/v1/profiles`, {
      headers: { 'x-auth-subject': managerUserId, 'x-auth-roles': 'STAFF' },
    });
    expect(response.status).toBe(200);
    const body = await response.json() as { data: Array<{ employeeCode: string }> };
    expect(body.data[0]?.employeeCode).toBe('EMP-001');
  });

  it('hides venues outside a staff assignment', async () => {
    stubIdentity({ userId: staffUserId });
    const origin = await serve(staffQuery('front'));
    const response = await fetch(`${origin}/v1/venues`, {
      headers: { 'x-auth-subject': staffUserId, 'x-auth-roles': 'STAFF' },
    });
    expect(response.status).toBe(200);
    const body = await response.json() as { data: Array<{ id: string }> };
    expect(body.data.map((venue) => venue.id)).toEqual([venueId]);
  });

  it('blocks inactive accounts even when a JWT is still present', async () => {
    stubIdentity({ userId: staffUserId, active: false });
    const origin = await serve(staffQuery('front'));
    const response = await fetch(`${origin}/v1/me`, {
      headers: { 'x-auth-subject': staffUserId, 'x-auth-roles': 'STAFF' },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'ACCOUNT_INACTIVE' });
  });
});
