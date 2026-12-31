import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { identityRoutes } from '../src/application/context';
import { Postgres } from '../src/adapters/postgres';
import { parseEnv } from '../src/config/env';
import { createHttpApp } from '../src/http/app';

const servers: Server[] = [];
const env = parseEnv({
  NODE_ENV: 'test',
  JWT_SECRET: 'identity-test-secret-with-32-characters',
});
const staffUserId = '20000000-0000-4000-8000-000000000002';
const moduleId = 'b1000000-0000-4000-8000-000000000008';

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) =>
    new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()))));
});

async function serve(query: ReturnType<typeof vi.fn>): Promise<string> {
  const db = {
    query,
    transaction: async (work: (client: { query: typeof query }) => Promise<unknown>) => work({ query }),
  } as unknown as Postgres;
  const app = createHttpApp({
    dbReady: async () => true,
    dependencyReady: () => true,
    routes: identityRoutes(db, env, { get: async () => null, set: async () => undefined, del: async () => undefined, incr: async () => 1, expire: async () => undefined }),
  });
  const server = createServer(app).listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('module access and staff identity internals', () => {
  it('returns only modules granted to a staff user group', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM app_modules m')) {
        return {
          rows: [{
            id: moduleId,
            code: 'staff',
            label: 'Staff',
            description: 'Profiles, shifts, attendance, and tasks',
            icon: '☺',
            url: '/admin/staff',
            priority: 8,
            active: true,
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const origin = await serve(query);
    const response = await fetch(`${origin}/v1/modules/access`, {
      headers: { 'x-auth-subject': staffUserId, 'x-auth-roles': 'STAFF' },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: true,
      data: [{ code: 'staff', url: '/admin/staff' }],
    });
    expect(String(query.mock.calls[0]?.[0])).toContain('user_group_modules');
  });

  it('creates a module for administrators', async () => {
    const query = vi.fn(async (sql: string, values: readonly unknown[] = []) => {
      if (sql.includes('FROM app_modules WHERE code')) return { rows: [], rowCount: 0 };
      if (sql.includes('INSERT INTO app_modules')) {
        return {
          rows: [{
            id: moduleId,
            code: values[0],
            label: values[1],
            description: values[2],
            icon: values[3],
            url: values[4],
            priority: values[5],
            active: values[6],
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const origin = await serve(query);
    const response = await fetch(`${origin}/v1/modules`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-auth-subject': '10000000-0000-4000-8000-000000000001',
        'x-auth-roles': 'ADMIN',
      },
      body: JSON.stringify({
        label: 'Reports',
        description: 'Custom reports',
        icon: '▣',
        url: '/admin/reports',
        priority: 10,
      }),
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      success: true,
      data: { code: 'reports', label: 'Reports', url: '/admin/reports' },
    });
  });

  it('lets administrators list every active module', async () => {
    const query = vi.fn(async () => ({
      rows: [{
        id: moduleId,
        code: 'command-center',
        label: 'Command Center',
        description: 'Operational arcade dashboard',
        icon: '◫',
        url: '/admin/dashboard',
        priority: 1,
        active: true,
      }],
      rowCount: 1,
    }));
    const origin = await serve(query);
    const response = await fetch(`${origin}/v1/modules/access`, {
      headers: { 'x-auth-subject': '10000000-0000-4000-8000-000000000001', 'x-auth-roles': 'ADMIN' },
    });
    expect(response.status).toBe(200);
    expect(String(query.mock.calls[0]?.[0])).toContain('FROM app_modules WHERE active = true');
  });

  it('maps custom staff groups to the STAFF login role', async () => {
    const query = vi.fn(async (sql: string) => {
      expect(sql).toContain("WHEN ug.name='CUSTOMER' THEN 'CUSTOMER'");
      expect(sql).toContain("WHEN ug.id IS NOT NULL THEN 'STAFF'");
      return {
        rows: [{
          id: staffUserId,
          email: 'manager@example.com',
          display_name: 'Venue Manager',
          password_hash: 'hash',
          roles: ['STAFF'],
          active: true,
          group_id: '30000000-0000-4000-8000-000000000099',
          group_name: 'Venue Manager',
          created_at: new Date('2026-01-01T00:00:00.000Z'),
        }],
        rowCount: 1,
      };
    });
    const origin = await serve(query);
    const denied = await fetch(`${origin}/v1/internal/users/${staffUserId}`);
    expect(denied.status).toBe(403);

    const response = await fetch(`${origin}/v1/internal/users/${staffUserId}`, {
      headers: { 'x-internal-token': env.INTERNAL_SERVICE_TOKEN },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: true,
      data: { roles: ['STAFF'], groupName: 'Venue Manager' },
    });
  });

  it('returns staff module and menu grants for internal authorization checks', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM users u')) {
        return {
          rows: [{
            id: staffUserId,
            email: 'desk@example.com',
            display_name: 'Front Desk',
            password_hash: 'hash',
            roles: ['STAFF'],
            active: true,
            group_id: '30000000-0000-4000-8000-000000000003',
            group_name: 'STAFF',
            created_at: new Date('2026-01-01T00:00:00.000Z'),
          }],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM app_modules m')) {
        return { rows: [{ code: 'staff' }], rowCount: 1 };
      }
      if (sql.includes('FROM menus m')) {
        return {
          rows: [{
            url: '/admin/staff/me',
            can_all: false,
            can_add: false,
            can_delete: false,
            can_edit: true,
            can_details: true,
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    });
    const origin = await serve(query);
    const response = await fetch(`${origin}/v1/internal/users/${staffUserId}/staff-access`, {
      headers: { 'x-internal-token': env.INTERNAL_SERVICE_TOKEN },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: true,
      data: {
        admin: false,
        active: true,
        modules: ['staff'],
        menus: [{ url: '/admin/staff/me', canDetails: true }],
      },
    });
  });
});
