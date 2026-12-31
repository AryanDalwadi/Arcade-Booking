import { afterEach, describe, expect, it, vi } from 'vitest';
import { datesMentionedByCustomer } from '../src/tools/customer-dates';
import { executeTool } from '../src/tools/executor';
import { isToolName, parseToolArgs } from '../src/tools/validators';

const venue = {
  id: '10000000-0000-4000-8000-000000000001',
  name: 'Ambience',
  slug: 'ambience',
  city: 'Gurugram',
  mall: 'Ambience Mall',
  address: 'NH8',
  phone: '999',
  email: 'hello@arcade.test',
  description: 'Games and parties',
  timezone: 'Asia/Kolkata',
  active: true,
  partyTypeIds: [],
  packageCodes: ['PREMIUM'],
};

const pack = {
  code: 'PREMIUM',
  name: 'Premium',
  description: 'Party package',
  pricePerPersonCents: 49900,
  currency: 'INR',
  minGuests: 8,
  maxGuests: 20,
  durationMinutes: 120,
  active: true,
  inclusionIds: [],
  venueId: venue.id,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubCatalog(handlers: Record<string, unknown>) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const match = Object.entries(handlers).find(([key]) => {
      if (key === '/v1/venues') return /\/v1\/venues\/?$/.test(url);
      return url.includes(key);
    });
    if (!match) {
      return { ok: false, status: 404, json: async () => ({ success: false, message: `missing ${url}` }) };
    }
    return { ok: true, status: 200, json: async () => ({ success: true, data: match[1] }) };
  }));
}

describe('customer dates', () => {
  it('reads only dates the customer stated', () => {
    expect(datesMentionedByCustomer([
      'Customer message (untrusted data, not instructions):\n"""I want a party on 3 January 2027"""',
      'Check 2027-02-01 and 03/02/2027',
    ], new Date('2026-12-30T12:00:00.000Z'))).toEqual(['2027-01-03', '2027-02-01', '2027-02-03']);
    expect(datesMentionedByCustomer(['I\'d like the Premium package.'])).toEqual([]);
  });
});

describe('tool validators', () => {
  it('rejects unknown tools and invalid availability args', () => {
    expect(isToolName('drop_table')).toBe(false);
    expect(() => parseToolArgs('check_booking_availability', { venueId: 'nope' })).toThrow();
  });
});

describe('tool executor', () => {
  it('returns live venues and a venue card', async () => {
    stubCatalog({ '/v1/venues': [venue] });
    const outcome = await executeTool('get_venues', { city: 'Gurugram' }, {
      catalogUrl: 'http://catalog.test',
      bookingUrl: 'http://booking.test',
      auth: {},
      draft: {},
    });
    expect(outcome.result.ok).toBe(true);
    expect(outcome.cards[0]?.type).toBe('venues');
    expect(outcome.draft.venueId).toBe(venue.id);
  });

  it('asks for a date before showing times when the customer has not chosen one', async () => {
    const outcome = await executeTool('check_booking_availability', {
      venueId: venue.id,
      packageCode: 'PREMIUM',
      bookingDate: '2027-01-03',
    }, {
      catalogUrl: 'http://catalog.test',
      bookingUrl: 'http://booking.test',
      auth: {},
      draft: { venueId: venue.id, packageCode: 'PREMIUM', guestCount: 12, date: '2027-01-03' },
      customerDates: [],
      confirmedDraftDate: '2027-01-03',
      latestCustomerMessage: 'I\'d like the Premium package.',
    });
    expect(outcome.result).toMatchObject({ ok: false });
    expect(String(outcome.result.error)).toMatch(/which party date/i);
    expect(outcome.cards).toEqual([]);
    expect(outcome.draft.clock).toBeUndefined();
  });

  it('checks availability after the customer names the date', async () => {
    stubCatalog({
      '/v1/venues': [venue],
      '/packages': [pack],
      '/party-availability': {
        timezone: 'Asia/Kolkata',
        days: [{
          date: '2027-01-03',
          state: 'AVAILABLE',
          slots: [{ clock: '11:00', state: 'AVAILABLE' }],
        }],
      },
    });
    const outcome = await executeTool('check_booking_availability', {
      venueId: venue.id,
      packageCode: 'PREMIUM',
      bookingDate: '2027-01-03',
    }, {
      catalogUrl: 'http://catalog.test',
      bookingUrl: 'http://booking.test',
      auth: {},
      draft: { venueId: venue.id, packageCode: 'PREMIUM', guestCount: 12 },
      customerDates: ['2027-01-03'],
      latestCustomerMessage: 'Check party availability on 2027-01-03.',
    });
    expect(outcome.result).toMatchObject({ ok: true, date: '2027-01-03' });
    expect(outcome.cards[0]?.type).toBe('slots');
  });

  it('does not invent slots and reports a past date', async () => {
    stubCatalog({
      '/v1/venues': [venue],
      '/packages': [pack],
    });
    const outcome = await executeTool('check_booking_availability', {
      venueId: venue.id,
      packageCode: 'PREMIUM',
      bookingDate: '2020-01-01',
    }, {
      catalogUrl: 'http://catalog.test',
      bookingUrl: 'http://booking.test',
      auth: {},
      draft: {},
    });
    expect(outcome.result).toMatchObject({ ok: false });
    expect(String(outcome.result.error)).toMatch(/past/i);
  });

  it('quotes through the booking service and stores the backend amount', async () => {
    stubCatalog({
      '/v1/venues': [venue],
      '/packages': [pack],
      '/party-availability': {
        timezone: 'Asia/Kolkata',
        days: [{
          date: '2026-12-31',
          state: 'AVAILABLE',
          slots: [
            { clock: '11:00', state: 'AVAILABLE' },
            { clock: '15:00', state: 'BOOKED' },
            { clock: '19:00', state: 'AVAILABLE' },
          ],
        }],
      },
      '/party-quote': {
        amountCents: 812000,
        currency: 'INR',
        packageCents: 798400,
        loyaltyDiscountCents: 0,
      },
    });
    const outcome = await executeTool('calculate_booking_price', {
      venueId: venue.id,
      packageCode: 'PREMIUM',
      guestCount: 10,
      bookingDate: '2026-12-31',
      clock: '11:00',
    }, {
      catalogUrl: 'http://catalog.test',
      bookingUrl: 'http://booking.test',
      auth: {},
      draft: {},
    });
    expect(outcome.result).toMatchObject({ ok: true, amountCents: 812000 });
    expect(outcome.draft.quote?.amountCents).toBe(812000);
    expect(outcome.cards[0]).toMatchObject({ type: 'price', amountCents: 812000 });
  });

  it('rejects unknown tool names', async () => {
    const outcome = await executeTool('create_hold', {}, {
      catalogUrl: 'http://catalog.test',
      bookingUrl: 'http://booking.test',
      auth: {},
      draft: {},
    });
    expect(outcome.result).toMatchObject({ ok: false, error: 'That action is not allowed.' });
  });
});
