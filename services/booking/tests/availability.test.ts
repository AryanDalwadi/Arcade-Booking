import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PartyCatalog } from '../src/adapters/catalog';
import type { Postgres } from '../src/adapters/postgres';
import type { RedisAdapter } from '../src/adapters/redis';
import { buildPartyAvailability } from '../src/application/availability';
import { bookingRoutes } from '../src/application/context';
import { createHttpApp } from '../src/http/app';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) =>
    new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()))));
});

const venueId = 'a6111f20-0d5d-48cb-bace-9f6262838a54';
const hours = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
  dayOfWeek,
  opensAt: '11:00',
  closesAt: '22:00',
  slotMinutes: 60,
  active: true,
}));

function catalog(overrides: Partial<PartyCatalog> = {}): PartyCatalog {
  return {
    venue: vi.fn(async () => ({
      id: venueId,
      name: 'Palladium',
      slug: 'palladium',
      city: 'Ahmedabad',
      mall: 'Palladium',
      address: 'SG Highway',
      phone: '',
      email: '',
      description: '',
      timezone: 'Asia/Kolkata',
      active: true,
      partyTypeIds: [],
      packageCodes: ['LITE'],
      createdAt: '2026-01-01T00:00:00.000Z',
    })),
    packages: vi.fn(async () => [{
      id: 'b6111f20-0d5d-48cb-bace-9f6262838a54',
      venueId,
      code: 'LITE',
      name: 'Lite',
      description: '',
      pricePerPersonCents: 49900,
      currency: 'INR',
      minGuests: 10,
      maxGuests: 40,
      durationMinutes: 60,
      active: true,
      inclusionIds: [],
      sortOrder: 1,
    }]),
    hours: vi.fn(async () => hours),
    blackouts: vi.fn(async () => []),
    rooms: vi.fn(async () => []),
    rules: vi.fn(async () => ({ holdMinutes: 10, paymentGraceMinutes: 10, minGuests: 10, slotMinutes: 60, refundPolicy: '' })),
    venueAddons: vi.fn(async () => []),
    ...overrides,
  };
}

describe('party availability classification', () => {
  const now = new Date('2026-11-28T08:00:00.000Z');

  it('marks a confirmed slot booked, an active hold held, and a past clock unavailable', () => {
    const result = buildPartyAvailability({
      timezone: 'Asia/Kolkata',
      from: '2026-11-28',
      to: '2026-11-28',
      durationMinutes: 60,
      hours,
      blackouts: [],
      now,
      occupancy: [
        { status: 'CONFIRMED', startAt: new Date('2026-11-28T13:30:00.000Z'), durationMinutes: 60 },
        { status: 'HOLD', startAt: new Date('2026-11-28T09:30:00.000Z'), durationMinutes: 60 },
      ],
    });
    expect(result.days[0]?.slots).toEqual([
      { clock: '11:00', state: 'UNAVAILABLE' },
      { clock: '15:00', state: 'TEMPORARILY_HELD' },
      { clock: '19:00', state: 'BOOKED' },
    ]);
    expect(result.days[0]?.state).toBe('UNAVAILABLE');
  });

  it('treats a pending payment inside its grace window as held and ignores a cancelled row that is not returned', () => {
    const open = buildPartyAvailability({
      timezone: 'Asia/Kolkata',
      from: '2026-12-01',
      to: '2026-12-01',
      durationMinutes: 60,
      hours,
      blackouts: [],
      now,
      occupancy: [],
    });
    const held = buildPartyAvailability({
      timezone: 'Asia/Kolkata',
      from: '2026-12-01',
      to: '2026-12-01',
      durationMinutes: 60,
      hours,
      blackouts: [],
      now,
      occupancy: [{ status: 'PENDING_PAYMENT', startAt: new Date('2026-12-01T05:30:00.000Z'), durationMinutes: 60 }],
    });
    expect(open.days[0]?.slots.every((slot) => slot.state === 'AVAILABLE')).toBe(true);
    expect(open.days[0]?.state).toBe('AVAILABLE');
    expect(held.days[0]?.slots.find((slot) => slot.clock === '11:00')?.state).toBe('TEMPORARILY_HELD');
    expect(held.days[0]?.state).toBe('PARTIAL');
  });

  it('closes a blackout day and a slot that runs past closing', () => {
    const blackout = buildPartyAvailability({
      timezone: 'Asia/Kolkata',
      from: '2026-12-02',
      to: '2026-12-02',
      durationMinutes: 60,
      hours,
      blackouts: ['2026-12-02'],
      now,
      occupancy: [],
    });
    const earlyClose = buildPartyAvailability({
      timezone: 'Asia/Kolkata',
      from: '2026-12-03',
      to: '2026-12-03',
      durationMinutes: 60,
      hours: hours.map((hour) => ({ ...hour, closesAt: '19:30' })),
      blackouts: [],
      now,
      occupancy: [],
    });
    expect(blackout.days[0]?.state).toBe('UNAVAILABLE');
    expect(blackout.days[0]?.slots.every((slot) => slot.state === 'UNAVAILABLE')).toBe(true);
    expect(earlyClose.days[0]?.slots.find((slot) => slot.clock === '19:00')?.state).toBe('UNAVAILABLE');
    expect(earlyClose.days[0]?.slots.find((slot) => slot.clock === '15:00')?.state).toBe('AVAILABLE');
  });

  it('uses the venue timezone to decide which clocks have already passed', () => {
    const instant = new Date('2026-11-28T18:00:00.000Z');
    const kolkata = buildPartyAvailability({
      timezone: 'Asia/Kolkata',
      from: '2026-11-28',
      to: '2026-11-28',
      durationMinutes: 60,
      hours,
      blackouts: [],
      now: instant,
      occupancy: [],
    });
    const losAngeles = buildPartyAvailability({
      timezone: 'America/Los_Angeles',
      from: '2026-11-28',
      to: '2026-11-28',
      durationMinutes: 60,
      hours,
      blackouts: [],
      now: instant,
      occupancy: [],
    });
    expect(kolkata.days[0]?.state).toBe('UNAVAILABLE');
    expect(losAngeles.days[0]?.slots.every((slot) => slot.state === 'AVAILABLE')).toBe(true);
  });

  it('returns the same states on two reads and does not invent a booking', () => {
    const input = {
      timezone: 'Asia/Kolkata',
      from: '2026-12-04',
      to: '2026-12-04',
      durationMinutes: 60,
      hours,
      blackouts: [],
      now,
      occupancy: [{ status: 'HOLD', startAt: new Date('2026-12-04T09:30:00.000Z'), durationMinutes: 60 }],
    };
    expect(buildPartyAvailability(input)).toEqual(buildPartyAvailability(input));
  });
});

describe('party availability route', () => {
  it('rejects a range longer than 42 days and a missing package', async () => {
    const db = { query: vi.fn(async () => ({ rows: [], rowCount: 0 })) } as unknown as Postgres;
    const origin = await listen(db, catalog());
    const tooLong = await fetch(`${origin}/v1/party-availability?venueId=${venueId}&packageCode=LITE&from=2026-12-01&to=2027-02-01`);
    expect(tooLong.status).toBe(400);
    expect(await tooLong.json()).toMatchObject({ code: 'VALIDATION_ERROR' });

    const missing = await fetch(`${origin}/v1/party-availability?venueId=${venueId}&packageCode=MISSING&from=2026-12-01&to=2026-12-01`);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: 'PACKAGE_NOT_FOUND' });
  });

  it('reads blocking bookings with the hold and grace predicate', async () => {
    const queries: string[] = [];
    const db = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        if (sql.includes('FROM bookings')) {
          return {
            rows: [{ status: 'CONFIRMED', start_at: new Date('2027-06-15T13:30:00.000Z'), duration_minutes: 60 }],
            rowCount: 1,
          };
        }
        if (sql.includes('FROM party_holds')) {
          return {
            rows: [{ start_at: new Date('2027-06-15T09:30:00.000Z'), duration_minutes: 60 }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Postgres;
    const origin = await listen(db, catalog());
    const first = await fetch(`${origin}/v1/party-availability?venueId=${venueId}&packageCode=LITE&from=2027-06-15&to=2027-06-15`);
    const second = await fetch(`${origin}/v1/party-availability?venueId=${venueId}&packageCode=LITE&from=2027-06-15&to=2027-06-15`);
    expect(first.status).toBe(200);
    const body = await first.json() as { data: { days: Array<{ slots: Array<{ clock: string; state: string }> }> } };
    expect(body.data.days[0]?.slots).toEqual([
      { clock: '11:00', state: 'AVAILABLE' },
      { clock: '15:00', state: 'TEMPORARILY_HELD' },
      { clock: '19:00', state: 'BOOKED' },
    ]);
    expect(await second.json()).toEqual(body);
    expect(queries.some((sql) => sql.includes('CANCELLED') && sql.includes('payment_deadline_at'))).toBe(true);
    expect(queries.some((sql) => sql.includes('expires_at > now()'))).toBe(true);
    expect(queries.some((sql) => sql.includes('INSERT'))).toBe(false);
  });
});

async function listen(db: Postgres, parties: PartyCatalog): Promise<string> {
  const app = createHttpApp({
    dbReady: async () => true,
    dependencyReady: () => true,
    routes: bookingRoutes(db, {} as RedisAdapter, { quote: vi.fn() }, { available: vi.fn(async () => true) }, parties),
  });
  const server = createServer(app).listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
