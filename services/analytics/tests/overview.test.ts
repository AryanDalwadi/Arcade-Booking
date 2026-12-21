import { describe, expect, it } from 'vitest';
import { assembleOverview, listBookingRecords, type OverviewBooking } from '../src/domain/overview';
import { resolveRevenueWindow } from '../src/domain/revenue';

const venueId = '11111111-1111-4111-8111-111111111111';

function booking(overrides: Partial<OverviewBooking> = {}): OverviewBooking {
  return {
    id: '22222222-2222-4222-8222-222222222222',
    bookingNumber: '2026-27/0001',
    userId: '33333333-3333-4333-8333-333333333333',
    venueId,
    machineId: null,
    packageCode: 'CLASSIC',
    guestCount: 12,
    startAt: '2026-12-21T13:30:00.000Z',
    durationMinutes: 120,
    amountCents: 11800,
    packageCents: 10000,
    status: 'CONFIRMED',
    paymentStatus: 'COMPLETED',
    createdAt: '2026-12-10T06:00:00.000Z',
    ...overrides,
  };
}

function overview(bookings: OverviewBooking[], cash = bookings.map((row) => ({ bookingId: row.id, paidCents: row.amountCents, refundCents: 0 }))) {
  return assembleOverview({
    from: new Date('2026-12-01T00:00:00.000Z'),
    to: new Date('2027-01-01T00:00:00.000Z'),
    previousFrom: new Date('2026-11-01T00:00:00.000Z'),
    previousTo: new Date('2026-12-01T00:00:00.000Z'),
    grain: 'day',
    timezone: 'Asia/Kolkata',
    filters: { venueId: null },
    bookings,
    cash,
    cancellations: [],
    venues: [{ id: venueId, name: 'Palladium', timezone: 'Asia/Kolkata' }],
    packages: [{ venueId, code: 'CLASSIC', name: 'Classic Party', active: true }],
    machines: [{ id: '44444444-4444-4444-8444-444444444444', name: 'Lane A', status: 'ACTIVE' }],
    downtime: [],
  });
}

describe('analytics overview', () => {
  it('counts paid visit bookings and ignores unpaid expiry', () => {
    const data = overview([
      booking(),
      booking({ id: '55555555-5555-4555-8555-555555555555', status: 'EXPIRED', paymentStatus: 'FAILED', bookingNumber: '2026-27/0002' }),
    ]);
    expect(data.bookings.total).toBe(1);
    expect(data.bookings.unpaid.expired).toBe(1);
    expect(data.cancellations.rate).toBe(0);
  });

  it('includes a cancelled paid booking in the cancellation rate and ABV', () => {
    const cancelled = booking({ status: 'CANCELLED' });
    const data = overview([cancelled], [{ bookingId: cancelled.id, paidCents: 11800, refundCents: 11800 }]);
    expect(data.bookings.cancelled).toBe(1);
    expect(data.cancellations.rate).toBe(1);
    expect(data.abv.cents).toBe(0);
  });

  it('uses frozen package cents rather than a later catalog price', () => {
    const data = overview([booking({ packageCents: 10000 })]);
    expect(data.packages.rows[0]?.packageCents).toBe(10000);
    expect(data.packages.rows[0]?.currentName).toBe('Classic Party');
  });

  it('places a 19:00 Kolkata party in local hour 19', () => {
    const data = overview([booking({ startAt: '2026-12-21T13:30:00.000Z' })]);
    expect(data.demand.peakHour).toBe(19);
  });

  it('excludes cancelled machine minutes from utilization', () => {
    const machineId = '44444444-4444-4444-8444-444444444444';
    const data = overview([
      booking({ venueId: null, machineId, packageCode: null, guestCount: null, status: 'CONFIRMED', durationMinutes: 60, startAt: '2026-12-21T06:00:00.000Z' }),
      booking({ id: '55555555-5555-4555-8555-555555555555', venueId: null, machineId, packageCode: null, guestCount: null, status: 'CANCELLED', durationMinutes: 60, startAt: '2026-12-21T08:00:00.000Z' }),
    ]);
    expect(data.utilization.bookedMinutes).toBe(60);
    expect(data.utilization.availableMinutes).toBeGreaterThan(0);
  });

  it('keeps the drill-down total when the page changes', () => {
    const bookings = Array.from({ length: 12 }, (_, index) => booking({
      id: `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`,
      bookingNumber: `2026-27/${String(index + 1).padStart(4, '0')}`,
      startAt: `2026-12-${String(index + 1).padStart(2, '0')}T13:30:00.000Z`,
    }));
    const input = {
      from: new Date('2026-12-01T00:00:00.000Z'),
      to: new Date('2027-01-01T00:00:00.000Z'),
      timezone: 'Asia/Kolkata',
      filters: { venueId: null },
      bookings,
      cash: bookings.map((row) => ({ bookingId: row.id, paidCents: row.amountCents, refundCents: 0 })),
      cancellations: [],
      venues: [{ id: venueId, name: 'Palladium', timezone: 'Asia/Kolkata' }],
      metric: 'totalBookings' as const,
    };
    const first = listBookingRecords({ ...input, page: 1, pageSize: 10 });
    const second = listBookingRecords({ ...input, page: 2, pageSize: 10 });
    expect(first.rows).toHaveLength(10);
    expect(second.rows).toHaveLength(2);
    expect(first.totalCents).toBe(12);
    expect(second.totalCents).toBe(12);
  });

  it('keeps package drill-down totals on frozen package cents', () => {
    const bookings = [
      booking({ packageCents: 10000 }),
      booking({ id: '55555555-5555-4555-8555-555555555555', bookingNumber: '2026-27/0002', packageCents: 15000, startAt: '2026-12-22T13:30:00.000Z' }),
    ];
    const page = listBookingRecords({
      from: new Date('2026-12-01T00:00:00.000Z'),
      to: new Date('2027-01-01T00:00:00.000Z'),
      timezone: 'Asia/Kolkata',
      filters: { venueId: null },
      bookings,
      cash: bookings.map((row) => ({ bookingId: row.id, paidCents: row.amountCents, refundCents: 0 })),
      cancellations: [],
      venues: [{ id: venueId, name: 'Palladium', timezone: 'Asia/Kolkata' }],
      metric: 'package',
      packageCode: 'CLASSIC',
      scopeVenueId: venueId,
      page: 1,
      pageSize: 10,
    });
    expect(page.totalRows).toBe(2);
    expect(page.totalCents).toBe(25000);
  });

  it('keeps weekend drill-down empty when every visit is on a weekday', () => {
    const page = listBookingRecords({
      from: new Date('2026-12-01T00:00:00.000Z'),
      to: new Date('2027-01-01T00:00:00.000Z'),
      timezone: 'Asia/Kolkata',
      filters: { venueId: null },
      bookings: [booking({ startAt: '2026-12-21T13:30:00.000Z' })],
      cash: [{ bookingId: '22222222-2222-4222-8222-222222222222', paidCents: 11800, refundCents: 0 }],
      cancellations: [],
      venues: [{ id: venueId, name: 'Palladium', timezone: 'Asia/Kolkata' }],
      metric: 'weekendVisits',
      page: 1,
      pageSize: 10,
    });
    expect(page.totalRows).toBe(0);
    expect(page.totalCents).toBe(0);
  });

  it('resolves last 7 days as a seven-day visit window', () => {
    const window = resolveRevenueWindow({
      preset: 'last7',
      grain: 'day',
      timezone: 'Asia/Kolkata',
      now: new Date('2026-12-21T06:00:00.000Z'),
    });
    expect(window.from.toISOString()).toBe('2026-12-14T18:30:00.000Z');
    expect(window.to.toISOString()).toBe('2026-12-21T18:30:00.000Z');
  });
});
