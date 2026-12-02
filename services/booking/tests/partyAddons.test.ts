import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PartyCatalog } from '../src/adapters/catalog';
import type { Postgres } from '../src/adapters/postgres';
import type { RedisAdapter } from '../src/adapters/redis';
import { bookingRoutes } from '../src/application/context';
import { quoteAddons, type AddonOfferInput } from '../src/application/partyAddons';
import { createHttpApp } from '../src/http/app';

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) =>
    new Promise<void>((resolve, reject) =>
      server.close((error) => error ? reject(error) : resolve()))));
});

const venueId = 'a6111f20-0d5d-48cb-bace-9f6262838a54';
const cakeId = 'd2000000-0000-4000-8000-000000000001';
const foodId = 'd2000000-0000-4000-8000-000000000002';
const hourId = 'd2000000-0000-4000-8000-000000000003';
const startAt = '2027-06-15T05:30:00.000Z';
const now = new Date('2027-06-01T00:00:00.000Z');

const cake: AddonOfferInput = {
  id: cakeId, name: 'Birthday cake', pricingModel: 'FIXED', unitPriceCents: 100000,
  minQty: 1, maxQty: 1, cutoffHours: 0, active: true, stockQty: null, currency: 'INR',
};
const food: AddonOfferInput = {
  id: foodId, name: 'Food package', pricingModel: 'PER_GUEST', unitPriceCents: 25000,
  minQty: 1, maxQty: 1, cutoffHours: 0, active: true, stockQty: null, currency: 'INR',
};
const extraHour: AddonOfferInput = {
  id: hourId, name: 'Extra gaming hour', pricingModel: 'PER_UNIT', unitPriceCents: 50000,
  minQty: 1, maxQty: 3, cutoffHours: 0, active: true, stockQty: null, currency: 'INR',
};

function quote(overrides: Partial<Parameters<typeof quoteAddons>[0]> = {}) {
  return quoteAddons({
    guestCount: 10,
    startAt: new Date(startAt),
    now,
    selections: [
      { addonId: cakeId, quantity: 1 },
      { addonId: foodId, quantity: 1 },
      { addonId: hourId, quantity: 2 },
    ],
    offers: [cake, food, extraHour],
    reserved: new Map(),
    ...overrides,
  });
}

describe('party add-on prices', () => {
  it('adds a fixed line, a per-guest line, and a per-unit line in paise', () => {
    const priced = quote();
    expect(priced.ok).toBe(true);
    if (!priced.ok) return;
    expect(priced.lines.map((line) => line.lineTotalCents)).toEqual([100000, 250000, 100000]);
  });

  it('changes only the per-guest line when the guest count changes', () => {
    const ten = quote();
    const twelve = quote({ guestCount: 12 });
    expect(ten.ok && twelve.ok).toBe(true);
    if (!ten.ok || !twelve.ok) return;
    expect(twelve.lines.find((line) => line.addonId === foodId)?.lineTotalCents).toBe(300000);
    expect(twelve.lines.find((line) => line.addonId === cakeId)?.lineTotalCents).toBe(100000);
    expect(twelve.lines.find((line) => line.addonId === hourId)?.lineTotalCents).toBe(100000);
  });

  it('prices the chosen size and adds each topping portion', () => {
    const largeId = 'd2000000-0000-4000-8000-000000000011';
    const cheeseId = 'd2000000-0000-4000-8000-000000000012';
    const priced = quote({
      selections: [{
        addonId: hourId,
        quantity: 2,
        sizeId: largeId,
        toppings: [{ toppingId: cheeseId, quantity: 2 }],
      }],
      offers: [{
        ...extraHour,
        name: '7 Cheese Pizza',
        sizes: [{ id: largeId, name: 'Large', priceCents: 80000, active: true }],
        toppings: [{ id: cheeseId, name: 'Extra cheese', priceCents: 2000, maxQty: 5, active: true }],
      }],
    });
    expect(priced.ok).toBe(true);
    if (!priced.ok) return;
    expect(priced.lines[0]).toMatchObject({
      name: '7 Cheese Pizza — Large + Extra cheese × 2',
      unitPriceCents: 80000,
      quantity: 2,
      lineTotalCents: 164000,
    });
    expect(quote({
      selections: [{ addonId: hourId, quantity: 1 }],
      offers: [{ ...extraHour, sizes: [{ id: largeId, name: 'Large', priceCents: 80000, active: true }] }],
    })).toMatchObject({ code: 'ADDON_SIZE' });
  });

  it('orders two quantities of two sizes and counts both against stock', () => {
    const largeId = 'd2000000-0000-4000-8000-000000000021';
    const mediumId = 'd2000000-0000-4000-8000-000000000022';
    const pizza: AddonOfferInput = {
      ...extraHour,
      name: '7 Cheese Pizza',
      pricingModel: 'FIXED',
      maxQty: 1,
      stockQty: 10,
      sizes: [
        { id: largeId, name: 'Large', priceCents: 80000, active: true },
        { id: mediumId, name: 'Medium', priceCents: 40000, active: true },
      ],
    };
    const priced = quote({
      selections: [
        { addonId: hourId, quantity: 2, sizeId: largeId },
        { addonId: hourId, quantity: 2, sizeId: mediumId },
      ],
      offers: [pizza],
    });
    expect(priced.ok).toBe(true);
    if (!priced.ok) return;
    expect(priced.lines.map((line) => line.lineTotalCents)).toEqual([160000, 80000]);
    expect(quote({
      selections: [
        { addonId: hourId, quantity: 2, sizeId: largeId },
        { addonId: hourId, quantity: 2, sizeId: mediumId },
      ],
      offers: [{ ...pizza, stockQty: 3 }],
    })).toMatchObject({ code: 'ADDON_OUT_OF_STOCK' });
  });

  it('stops one size without hiding the other and shares topping stock by name', () => {
    const largeId = 'd2000000-0000-4000-8000-000000000031';
    const mediumId = 'd2000000-0000-4000-8000-000000000032';
    const cheeseId = 'd2000000-0000-4000-8000-000000000033';
    const otherCheeseId = 'd2000000-0000-4000-8000-000000000034';
    const farmId = 'd2000000-0000-4000-8000-000000000035';
    const pizza: AddonOfferInput = {
      ...extraHour,
      name: '7 Cheese Pizza',
      stockQty: 10,
      sizes: [
        { id: largeId, name: 'Large', priceCents: 80000, active: true, stockQty: 1 },
        { id: mediumId, name: 'Medium', priceCents: 40000, active: true },
      ],
      toppings: [{ id: cheeseId, name: 'Cheese', priceCents: 2000, maxQty: 5, active: true, stockQty: 1 }],
    };
    expect(quote({
      selections: [{ addonId: hourId, quantity: 2, sizeId: largeId }],
      offers: [pizza],
    })).toMatchObject({ code: 'ADDON_OUT_OF_STOCK', message: '7 Cheese Pizza — Large does not have enough left for that day' });
    const medium = quote({
      selections: [{ addonId: hourId, quantity: 2, sizeId: mediumId }],
      offers: [pizza],
      reservedSizes: new Map([[largeId, 1]]),
    });
    expect(medium.ok).toBe(true);
    const preview = quote({ selections: [], offers: [pizza], reservedSizes: new Map([[largeId, 1]]) });
    expect(preview.ok && preview.offers[0]).toMatchObject({
      reason: null,
      sizes: [
        { sizeId: largeId, remaining: 0, reason: 'Out of stock' },
        { sizeId: mediumId, remaining: null, reason: null },
      ],
    });
    const farm: AddonOfferInput = {
      ...extraHour,
      id: farmId,
      name: 'Farmhouse',
      sizes: [{ id: mediumId, name: 'Medium', priceCents: 40000, active: true }],
      toppings: [{ id: otherCheeseId, name: ' cheese ', priceCents: 2000, maxQty: 5, active: true, stockQty: 1 }],
    };
    expect(quote({
      selections: [
        { addonId: hourId, quantity: 1, sizeId: largeId, toppings: [{ toppingId: cheeseId, quantity: 1 }] },
        { addonId: farmId, quantity: 1, sizeId: mediumId, toppings: [{ toppingId: otherCheeseId, quantity: 1 }] },
      ],
      offers: [pizza, farm],
    })).toMatchObject({ code: 'ADDON_OUT_OF_STOCK', message: 'Cheese does not have enough left for that day' });
    expect(quote({
      selections: [{ addonId: hourId, quantity: 1, sizeId: largeId, toppings: [{ toppingId: cheeseId, quantity: 1 }] }],
      offers: [pizza],
    }).ok).toBe(true);
  });

  it('rejects too many units, a duplicate, an unknown add-on, a cutoff, and an inactive add-on', () => {
    expect(quote({ selections: [{ addonId: hourId, quantity: 4 }] })).toMatchObject({ code: 'ADDON_QUANTITY' });
    expect(quote({ selections: [{ addonId: cakeId, quantity: 1 }, { addonId: cakeId, quantity: 1 }] })).toMatchObject({ code: 'ADDON_DUPLICATE' });
    expect(quote({ selections: [{ addonId: 'd2000000-0000-4000-8000-000000000099', quantity: 1 }] })).toMatchObject({ code: 'ADDON_UNAVAILABLE' });
    expect(quote({
      selections: [{ addonId: cakeId, quantity: 1 }],
      offers: [{ ...cake, cutoffHours: 48 }],
      startAt: new Date('2027-06-01T10:00:00.000Z'),
    })).toMatchObject({ code: 'ADDON_CUTOFF' });
    expect(quote({
      selections: [{ addonId: cakeId, quantity: 1 }],
      offers: [{ ...cake, active: false }],
    })).toMatchObject({ code: 'ADDON_UNAVAILABLE' });
  });

  it('keeps a stored line when the catalog price later changes', () => {
    const first = quote({ selections: [{ addonId: cakeId, quantity: 1 }], offers: [cake] });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const stored = first.lines[0];
    const later = quote({
      selections: [{ addonId: cakeId, quantity: 1 }],
      offers: [{ ...cake, unitPriceCents: 180000 }],
    });
    expect(later.ok && later.ok && later.lines[0]?.unitPriceCents).toBe(180000);
    expect(stored?.unitPriceCents).toBe(100000);
  });
});

describe('party add-on holds', () => {
  it('ignores a client total and stores the server amount', async () => {
    const inserted: unknown[][] = [];
    const db = holdDb(inserted, new Map());
    const origin = await listen(db, [cake]);
    const response = await fetch(`${origin}/v1/party-holds`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        venueId,
        packageCode: 'LITE',
        guestCount: 10,
        startAt,
        addons: [{ addonId: cakeId, quantity: 1 }],
        amountCents: 1,
      }),
    });
    expect(response.status).toBe(201);
    const holdInsert = inserted.find((values) => values.includes(cakeId) === false && values.includes(venueId));
    expect(holdInsert?.[7]).toBe(49900 * 10 + 100000);
    const body = await response.json() as { data: { amountCents: number } };
    expect(body.data.amountCents).toBe(49900 * 10 + 100000);
  });

  it('lets one of two racing holds take the last unit', async () => {
    const inserted: unknown[][] = [];
    const reserved = new Map<string, number>();
    const db = holdDb(inserted, reserved, true);
    const origin = await listen(db, [{ ...extraHour, stockQty: 1 }]);
    const body = {
      venueId,
      packageCode: 'LITE',
      guestCount: 10,
      startAt,
      addons: [{ addonId: hourId, quantity: 1 }],
    };
    const [first, second] = await Promise.all([
      fetch(`${origin}/v1/party-holds`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      fetch(`${origin}/v1/party-holds`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    ]);
    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([201, 409]);
    expect(inserted.filter((values) => values[0] === hourId || values.includes(hourId)).length).toBe(1);
  });

  it('counts stock with the same expiry rules as a party hold', async () => {
    const queries: string[] = [];
    const db = {
      query: vi.fn(async (sql: string) => {
        queries.push(sql);
        return { rows: [], rowCount: 0 };
      }),
    } as unknown as Postgres;
    const origin = await listen(db, []);
    const response = await fetch(`${origin}/v1/party-quote`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ venueId, packageCode: 'LITE', guestCount: 10, startAt }),
    });
    expect(response.status).toBe(200);
    const stockSql = queries.find((sql) => sql.includes('party_hold_addons'));
    expect(stockSql).toContain('CANCELLED');
    expect(stockSql).toContain('PAYMENT_FAILED');
    expect(stockSql).toContain('EXPIRED');
    expect(stockSql).toContain('expires_at > now()');
  });
});

function holdDb(inserted: unknown[][], reserved: Map<string, number>, lock = false) {
  let chain = Promise.resolve();
  const query = vi.fn(async (sql: string, values: unknown[] = []) => {
    if (sql.includes('SUM(quantity)')) {
      return {
        rows: [...reserved.entries()].map(([addon_id, quantity]) => ({ addon_id, quantity })),
        rowCount: reserved.size,
      };
    }
    if (sql.includes('INSERT INTO party_holds')) {
      inserted.push(values);
      return { rows: [{ id: crypto.randomUUID(), expires_at: new Date('2027-06-15T06:00:00.000Z') }], rowCount: 1 };
    }
    if (sql.includes('INSERT INTO party_hold_addons')) {
      inserted.push(values);
      reserved.set(String(values[1]), (reserved.get(String(values[1])) ?? 0) + Number(values[5]));
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
  return {
    query,
    transaction: async (work: (client: { query: typeof query }) => Promise<unknown>) => {
      const run = () => work({ query });
      if (!lock) return run();
      const current = chain.then(run, run);
      chain = current.then(() => undefined, () => undefined);
      return current;
    },
  } as unknown as Postgres;
}

function listen(db: Postgres, offers: AddonOfferInput[]) {
  const parties = {
    venue: vi.fn(async () => ({
      id: venueId, name: 'Palladium', slug: 'palladium', city: 'Ahmedabad', mall: '', address: '',
      phone: '', email: '', description: '', timezone: 'Asia/Kolkata', active: true,
      partyTypeIds: [], packageCodes: ['LITE'], createdAt: '2026-01-01T00:00:00.000Z',
    })),
    packages: vi.fn(async () => [{
      id: 'b6111f20-0d5d-48cb-bace-9f6262838a54', venueId, code: 'LITE', name: 'Lite', description: '',
      pricePerPersonCents: 49900, currency: 'INR', minGuests: 10, maxGuests: 40, durationMinutes: 60,
      active: true, inclusionIds: [], sortOrder: 1,
    }]),
    hours: vi.fn(async () => [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
      dayOfWeek, opensAt: '11:00', closesAt: '22:00', slotMinutes: 60, active: true,
    }))),
    blackouts: vi.fn(async () => []),
    rooms: vi.fn(async () => []),
    rules: vi.fn(async () => ({ holdMinutes: 10, paymentGraceMinutes: 10, minGuests: 10, slotMinutes: 60, refundPolicy: '' })),
    venueAddons: vi.fn(async () => offers.map((offer) => ({
      ...offer,
      categoryId: 'd1000000-0000-4000-8000-000000000001',
      categoryName: 'Birthday cakes',
      code: offer.name,
      description: '',
      imageUrl: '',
      unitLabel: offer.pricingModel === 'PER_UNIT' ? 'hour' : '',
    }))),
  } as unknown as PartyCatalog;
  const app = createHttpApp({
    dbReady: async () => true,
    dependencyReady: () => true,
    routes: bookingRoutes(db, {} as RedisAdapter, { quote: vi.fn() }, { available: vi.fn(async () => true) }, parties),
  });
  const server = createServer(app).listen(0);
  servers.push(server);
  return new Promise<string>((resolve) => server.once('listening', () => {
    resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  }));
}
