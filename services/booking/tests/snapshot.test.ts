import { describe, expect, it, vi } from 'vitest';
import { Postgres } from '../src/adapters/postgres';
import { issueDocument } from '../src/application/documents';
import { ensureDocumentSnapshot } from '../src/application/receiptSnapshot';
import { assembleSnapshot, SnapshotError, type AssembleSnapshotInput } from '../src/domain/snapshot';

const bookingId = '30000000-0000-4000-8000-000000000001';
const userId = '10000000-0000-4000-8000-000000000001';
const venueId = '20000000-0000-4000-8000-000000000001';
const paymentId = '40000000-0000-4000-8000-000000000001';

function party(overrides: Partial<AssembleSnapshotInput> = {}): AssembleSnapshotInput {
  return {
    bookingNumber: '2026-27/001',
    bookingId,
    startAt: '2026-12-20T10:00:00.000Z',
    durationMinutes: 90,
    guestCount: 8,
    packageCode: 'CLASSIC',
    machineName: null,
    venueId,
    billTo: { name: 'Asha', email: 'asha@example.com' },
    venue: { name: 'Phoenix', mall: 'Phoenix Mall', address: 'Road', city: 'Ahmedabad', phone: '999' },
    addons: [{ name: 'Cake', quantity: 1, unitCents: 50000, totalCents: 50000 }],
    promotionName: 'Weekend',
    promotionCents: 10000,
    couponCode: 'SAVE10',
    couponCents: 5000,
    loyaltyPoints: 200,
    loyaltyCents: 2000,
    packageCents: 400000,
    bookingAmountCents: 433000,
    collectedCents: 433000,
    currency: 'INR',
    method: 'SIMULATED',
    reference: 'sim_1',
    purpose: 'BOOKING',
    kind: 'BILL',
    relatedDocumentNumber: null,
    refundReason: null,
    strict: true,
    ...overrides,
  };
}

describe('receipt snapshots', () => {
  it('freezes package, add-on, and discount lines', () => {
    const input = party();
    const snapshot = assembleSnapshot(input);
    input.packageCents = 100;
    input.addons[0]!.totalCents = 1;
    expect(snapshot.packageCents).toBe(400000);
    expect(snapshot.lines.map((line) => line.totalCents)).toEqual([400000, 50000]);
    expect(snapshot.promotionCents).toBe(10000);
    expect(snapshot.couponCode).toBe('SAVE10');
    expect(snapshot.loyaltyPoints).toBe(200);
    expect(snapshot.collectedCents).toBe(433000);
  });

  it('does not issue when the collected amount does not match the booking', () => {
    expect(() => assembleSnapshot(party({ collectedCents: 100 }))).toThrow(SnapshotError);
  });

  it('allows a reschedule top-up to differ from the booking total', () => {
    const snapshot = assembleSnapshot(party({ purpose: 'RESCHEDULE', collectedCents: 5000 }));
    expect(snapshot.collectedCents).toBe(5000);
    expect(snapshot.packageCents).toBe(400000);
  });

  it('uses the collected amount as the machine line', () => {
    const snapshot = assembleSnapshot(party({
      venueId: null,
      venue: null,
      packageCode: null,
      packageCents: 0,
      guestCount: null,
      machineName: 'Racing',
      addons: [],
      promotionCents: 0,
      couponCents: 0,
      loyaltyCents: 0,
      bookingAmountCents: 24000,
      collectedCents: 24000,
    }));
    expect(snapshot.lines).toEqual([{ name: 'Racing', quantity: 1, unitCents: 24000, totalCents: 24000 }]);
  });

  it('omits a zero coupon from the frozen lines', () => {
    const snapshot = assembleSnapshot(party({
      couponCents: 0,
      couponCode: 'SAVE10',
      collectedCents: 438000,
      bookingAmountCents: 438000,
    }));
    expect(snapshot.couponCode).toBeNull();
  });

  it('keeps the stored snapshot after the live booking price changes', async () => {
    const stored = assembleSnapshot(party());
    const query = vi.fn(async () => ({
      rows: [{ package_cents: 100, amount_cents: 100 }],
    }));
    const result = await ensureDocumentSnapshot({ query } as unknown as Postgres, {
      catalogUrl: 'http://catalog',
      identityUrl: 'http://identity',
      paymentUrl: 'http://payment',
    }, {
      id: '50000000-0000-4000-8000-000000000001',
      snapshot: stored,
      booking_id: bookingId,
      kind: 'BILL',
      amount_cents: stored.collectedCents,
      currency: 'INR',
    });
    expect(result.packageCents).toBe(400000);
    expect(query).not.toHaveBeenCalled();
  });

  it('does not insert a bill when the collected amount does not match', async () => {
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('FROM bookings')) {
        return {
          rows: [{
            id: bookingId,
            user_id: userId,
            booking_number: '2026-27/001',
            start_at: '2026-12-20T10:00:00.000Z',
            duration_minutes: 90,
            guest_count: 8,
            package_code: 'CLASSIC',
            machine_id: null,
            venue_id: venueId,
            amount_cents: 433000,
            package_cents: 400000,
            promotion_discount_cents: 0,
            coupon_discount_cents: 0,
            coupon_code: null,
            promotion_id: null,
            loyalty_points: 0,
            loyalty_discount_cents: 0,
            currency: 'INR',
          }],
        };
      }
      if (sql.includes('booking_addons')) return { rows: [] };
      if (sql.includes('INSERT') || sql.includes('UPDATE booking_documents')) throw new Error('document was written');
      return { rows: [] };
    });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo) => {
      const url = String(input);
      const data = url.includes('/users/')
        ? { displayName: 'Asha', email: 'asha@example.com' }
        : url.includes('/venues/')
          ? { name: 'Phoenix', mall: 'Phoenix Mall', address: 'Road', city: 'Ahmedabad', phone: '999' }
          : url.includes('/payments/')
            ? [{ id: paymentId, purpose: 'BOOKING', provider: 'SIMULATED', providerReference: 'sim_1' }]
            : null;
      return { ok: true, json: async () => ({ data }) };
    }));
    const number = await issueDocument({ query } as unknown as Postgres, {
      bookingId,
      kind: 'BILL',
      paymentId,
      amountCents: 100,
      currency: 'INR',
      purpose: 'BOOKING',
    }, {
      catalogUrl: 'http://catalog',
      identityUrl: 'http://identity',
      paymentUrl: 'http://payment',
    });
    expect(number).toBeNull();
    vi.unstubAllGlobals();
  });
});
