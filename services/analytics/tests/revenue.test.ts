import { describe, expect, it } from 'vitest';
import {
  assembleRevenue,
  listRevenueTransactions,
  resolveRevenueWindow,
  type BookingFact,
  type PaymentFact,
  type RefundFact,
  type RevenueMetric,
  type TaxSplit,
  type TransactionFilters,
} from '../src/domain/revenue';

const venueId = '11111111-1111-4111-8111-111111111111';
const partyId = '22222222-2222-4222-8222-222222222222';
const machineId = '33333333-3333-4333-8333-333333333333';

function tax(overrides: Partial<TaxSplit> = {}): TaxSplit {
  return {
    mode: 'EXCLUSIVE',
    payablePaise: 11800,
    taxablePaise: 10000,
    cgstPaise: 900,
    sgstPaise: 900,
    igstPaise: 0,
    taxPaise: 1800,
    intraState: true,
    ...overrides,
  };
}

function booking(overrides: Partial<BookingFact> = {}): BookingFact {
  return {
    id: partyId,
    bookingNumber: '2026-27/0001',
    status: 'CONFIRMED',
    venueId,
    machineId: null,
    amountCents: 11800,
    packageCents: 10000,
    addonCents: 0,
    couponDiscountCents: 0,
    promotionDiscountCents: 0,
    loyaltyDiscountCents: 0,
    taxSnapshot: tax(),
    ...overrides,
  };
}

function payment(overrides: Partial<PaymentFact> = {}): PaymentFact {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    bookingId: partyId,
    amountCents: 11800,
    currency: 'INR',
    provider: 'RAZORPAY',
    purpose: 'BOOKING',
    capturedAt: '2026-12-10T06:00:00.000Z',
    gatewayFeeCents: 236,
    gatewayTaxCents: 42,
    gatewayFeeSource: 'ESTIMATE',
    ...overrides,
  };
}

function report(input: {
  payments?: PaymentFact[];
  refunds?: RefundFact[];
  bookings?: BookingFact[];
  documents?: Parameters<typeof assembleRevenue>[0]['documents'];
  venueId?: string | null;
}) {
  return assembleRevenue({
    query: {
      from: new Date('2026-12-01T00:00:00.000Z'),
      to: new Date('2027-01-01T00:00:00.000Z'),
      previousFrom: new Date('2026-11-01T00:00:00.000Z'),
      previousTo: new Date('2026-12-01T00:00:00.000Z'),
      grain: 'month',
      timezone: 'Asia/Kolkata',
      venueId: input.venueId ?? null,
      currency: 'INR',
    },
    payments: input.payments ?? [payment()],
    refunds: input.refunds ?? [],
    bookings: input.bookings ?? [booking()],
    documents: input.documents ?? [],
    venues: [{ id: venueId, name: 'Phoenix', timezone: 'Asia/Kolkata' }],
  });
}

describe('revenue assembly', () => {
  it('counts one completed booking payment and ignores a failed retry amount', () => {
    const data = report({
      payments: [
        payment(),
        payment({ id: '55555555-5555-4555-8555-555555555555', amountCents: 5000, capturedAt: '2026-11-02T06:00:00.000Z' }),
      ],
    });
    expect(data.grossCents).toBe(11800);
    expect(data.netCents).toBe(11800);
    expect(data.netGstCents).toBe(1800);
    expect(data.netTaxableRevenueCents).toBe(10000);
    expect(data.netCgstCents).toBe(900);
    expect(data.netSgstCents).toBe(900);
    expect(data.previous.netCents).toBe(5000);
  });

  it('subtracts a partial refund and its GST share in the refund period', () => {
    const data = report({
      refunds: [{
        id: '66666666-6666-4666-8666-666666666666',
        bookingId: partyId,
        paymentId: payment().id,
        amountCents: 5900,
        currency: 'INR',
        createdAt: '2026-12-12T06:00:00.000Z',
      }],
      bookings: [booking({ status: 'CANCELLED' })],
    });
    expect(data.refundCents).toBe(5900);
    expect(data.netCents).toBe(5900);
    expect(data.gstReversedCents).toBe(900);
    expect(data.netGstCents).toBe(900);
    expect(data.netTaxableRevenueCents).toBe(5000);
    expect(data.byStatus.find((row) => row.status === 'CANCELLED')?.netCents).toBe(5900);
  });

  it('keeps a full refund from leaving cash or GST', () => {
    const data = report({
      refunds: [{
        id: '66666666-6666-4666-8666-666666666666',
        bookingId: partyId,
        paymentId: payment().id,
        amountCents: 11800,
        currency: 'INR',
        createdAt: '2026-12-12T06:00:00.000Z',
      }],
    });
    expect(data.netCents).toBe(0);
    expect(data.netGstCents).toBe(0);
  });

  it('adds a reschedule uplift and removes an unapplied reschedule refund', () => {
    const rescheduleId = '77777777-7777-4777-8777-777777777777';
    const data = report({
      payments: [
        payment(),
        payment({ id: rescheduleId, amountCents: 2360, purpose: 'RESCHEDULE', capturedAt: '2026-12-15T06:00:00.000Z' }),
      ],
      refunds: [{
        id: '88888888-8888-4888-8888-888888888888',
        bookingId: partyId,
        paymentId: payment().id,
        amountCents: 2360,
        currency: 'INR',
        createdAt: '2026-12-16T06:00:00.000Z',
      }],
      bookings: [booking({ amountCents: 14160, taxSnapshot: tax({ payablePaise: 14160, taxablePaise: 12000, cgstPaise: 1080, sgstPaise: 1080, taxPaise: 2160 }) })],
    });
    expect(data.grossCents).toBe(14160);
    expect(data.refundCents).toBe(2360);
    expect(data.netCents).toBe(11800);
    expect(data.allocatedFromCurrentSnapshotCount).toBe(2);
  });

  it('does not apply a full-booking reschedule bill tax to the difference payment', () => {
    const rescheduleId = '77777777-7777-4777-8777-777777777777';
    const data = report({
      payments: [payment({ id: rescheduleId, amountCents: 2360, purpose: 'RESCHEDULE' })],
      documents: [{
        paymentId: rescheduleId,
        refundId: null,
        amountCents: 2360,
        tax: tax({ payablePaise: 14160, taxablePaise: 12000, taxPaise: 2160, cgstPaise: 1080, sgstPaise: 1080 }),
      }],
      bookings: [booking({ amountCents: 14160, taxSnapshot: tax({ payablePaise: 14160, taxablePaise: 12000, taxPaise: 2160, cgstPaise: 1080, sgstPaise: 1080 }) })],
    });
    expect(data.gstCollectedCents).toBe(360);
    expect(data.allocatedFromCurrentSnapshotCount).toBe(1);
  });

  it('splits party and machine cash and drops machine cash for a venue filter', () => {
    const machineBooking = booking({
      id: machineId,
      venueId: null,
      machineId: '99999999-9999-4999-8999-999999999999',
      amountCents: 5000,
      packageCents: 0,
      taxSnapshot: null,
      status: 'COMPLETED',
    });
    const payments = [
      payment(),
      payment({ id: 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1', bookingId: machineId, amountCents: 5000, provider: 'SIMULATED' }),
    ];
    const all = report({ payments, bookings: [booking(), machineBooking] });
    expect(all.byKind.find((row) => row.kind === 'PARTY')?.netCents).toBe(11800);
    expect(all.byKind.find((row) => row.kind === 'MACHINE')?.netCents).toBe(5000);
    expect(all.untaxedPaymentCount).toBe(1);
    const venue = report({ payments, bookings: [booking(), machineBooking], venueId });
    expect(venue.netCents).toBe(11800);
    expect(venue.machineRevenueExcluded).toBe(true);
    expect(venue.byVenue).toHaveLength(1);
  });

  it('shows discounts beside cash and does not subtract them again', () => {
    const data = report({
      bookings: [booking({ couponDiscountCents: 500, promotionDiscountCents: 200, loyaltyDiscountCents: 100 })],
    });
    expect(data.netCents).toBe(11800);
    expect(data.discounts.couponCents).toBe(500);
    expect(data.discounts.promotionCents).toBe(200);
    expect(data.discounts.loyaltyCents).toBe(100);
    expect(data.discounts.listValueCents).toBe(10000);
  });

  it('keeps inclusive GST inside cash and uses IGST for an inter-state booking', () => {
    const inclusive = report({
      bookings: [booking({
        amountCents: 10000,
        taxSnapshot: tax({ mode: 'INCLUSIVE', payablePaise: 10000, taxablePaise: 8475, cgstPaise: 763, sgstPaise: 762, taxPaise: 1525 }),
      })],
      payments: [payment({ amountCents: 10000 })],
    });
    expect(inclusive.netCents).toBe(10000);
    expect(inclusive.netGstCents).toBe(1525);
    expect(inclusive.netTaxableRevenueCents).toBe(8475);
    expect(inclusive.inclusivePaymentCount).toBe(1);

    const interstate = report({
      bookings: [booking({ taxSnapshot: tax({ intraState: false, cgstPaise: 0, sgstPaise: 0, igstPaise: 1800 }) })],
    });
    expect(interstate.netIgstCents).toBe(1800);
    expect(interstate.netCgstCents).toBe(0);
  });

  it('reports gateway fee GST separately from customer GST', () => {
    const data = report({});
    expect(data.gatewayFeeEstimateCents).toBe(236);
    expect(data.gatewayTaxEstimateCents).toBe(42);
    expect(data.netGstCents).toBe(1800);
  });

  it('uses the capture event time rather than treating a missing window as current', () => {
    const window = resolveRevenueWindow({
      preset: 'custom',
      from: '2026-12-01',
      to: '2026-12-31',
      grain: 'day',
      timezone: 'Asia/Kolkata',
    });
    expect(window.from.toISOString()).toBe('2026-11-30T18:30:00.000Z');
    expect(window.grain).toBe('day');
  });
});

function transactions(input: {
  metric: RevenueMetric;
  payments?: PaymentFact[];
  refunds?: RefundFact[];
  bookings?: BookingFact[];
  filters?: Partial<TransactionFilters>;
}) {
  return listRevenueTransactions({
    query: {
      from: new Date('2026-12-01T00:00:00.000Z'),
      to: new Date('2027-01-01T00:00:00.000Z'),
      previousFrom: new Date('2026-11-01T00:00:00.000Z'),
      previousTo: new Date('2026-12-01T00:00:00.000Z'),
      grain: 'month',
      timezone: 'Asia/Kolkata',
      venueId: null,
      currency: 'INR',
    },
    payments: input.payments ?? [payment()],
    refunds: input.refunds ?? [],
    bookings: input.bookings ?? [booking()],
    documents: [],
    filters: {
      metric: input.metric,
      page: 1,
      pageSize: 10,
      ...input.filters,
    },
  });
}

describe('revenue transactions', () => {
  const refund: RefundFact = {
    id: '66666666-6666-4666-8666-666666666666',
    bookingId: partyId,
    paymentId: payment().id,
    amountCents: 5900,
    currency: 'INR',
    createdAt: '2026-12-12T06:00:00.000Z',
  };

  it('makes the net cash total equal payment rows minus refund rows', () => {
    const card = report({ refunds: [refund], bookings: [booking({ status: 'CANCELLED' })] });
    const page = transactions({
      metric: 'netCash',
      refunds: [refund],
      bookings: [booking({ status: 'CANCELLED' })],
    });
    expect(page.totalCents).toBe(card.netCents);
    expect(page.rows.map((row) => row.amountCents)).toEqual([-5900, 11800]);
    expect(page.rows[0]?.entry).toBe('REFUND');
  });

  it('makes a GST card total equal the card and shows GST on each row', () => {
    const card = report({ refunds: [refund] });
    const page = transactions({ metric: 'netGst', refunds: [refund] });
    expect(page.totalCents).toBe(card.netGstCents);
    expect(page.rows.map((row) => row.amountCents)).toEqual([-900, 1800]);
  });

  it('keeps the full-list total when the page changes', () => {
    const payments = Array.from({ length: 12 }, (_, index) => payment({
      id: `44444444-4444-4444-8444-${String(index).padStart(12, '0')}`,
      capturedAt: `2026-12-${String(index + 1).padStart(2, '0')}T06:00:00.000Z`,
    }));
    const first = transactions({ metric: 'grossCash', payments, filters: { page: 1, pageSize: 10 } });
    const second = transactions({ metric: 'grossCash', payments, filters: { page: 2, pageSize: 10 } });
    expect(first.rows).toHaveLength(10);
    expect(second.rows).toHaveLength(2);
    expect(first.totalCents).toBe(second.totalCents);
    expect(first.totalCents).toBe(11800 * 12);
    expect(first.rows[0]?.at).toBe('2026-12-12T06:00:00.000Z');
  });

  it('reduces both the rows and the total when a booking number is filtered', () => {
    const otherId = '22222222-2222-4222-8222-222222222223';
    const payments = [
      payment(),
      payment({ id: '55555555-5555-4555-8555-555555555555', bookingId: otherId, amountCents: 5000, capturedAt: '2026-12-11T06:00:00.000Z' }),
    ];
    const bookings = [booking(), booking({ id: otherId, bookingNumber: '2026-27/0002', amountCents: 5000, taxSnapshot: null })];
    const all = transactions({ metric: 'grossCash', payments, bookings });
    const filtered = transactions({ metric: 'grossCash', payments, bookings, filters: { bookingNumber: '0002' } });
    expect(all.totalRows).toBe(2);
    expect(filtered.totalRows).toBe(1);
    expect(filtered.totalCents).toBe(5000);
    expect(filtered.rows[0]?.bookingNumber).toBe('2026-27/0002');
  });
});
