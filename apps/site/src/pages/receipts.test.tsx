import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';

const bookingId = '30000000-0000-4000-8000-000000000001';
const user = {
  id: '10000000-0000-4000-8000-000000000099',
  displayName: 'Asha',
  email: 'asha@example.com',
  roles: ['CUSTOMER'],
};

beforeEach(() => {
  localStorage.setItem('arcade.site.token', 'token');
  localStorage.setItem('arcade.site.user', JSON.stringify(user));
});

describe('customer receipts', () => {
  it('offers a PDF download on the receipt page', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo) => {
      const url = String(input);
      const data = url.includes('/party-types') || url.includes('/payments/')
        ? []
        : {
          document: {
            documentNumber: '2026-27/001/BILL01',
            kind: 'BILL',
            amountCents: 49900,
            currency: 'INR',
            issuedAt: '2026-12-16T10:00:00.000Z',
            paymentId: null,
          },
          booking: {
            id: bookingId,
            userId: user.id,
            bookingNumber: '2026-27/001',
            startAt: '2026-12-20T10:00:00.000Z',
            durationMinutes: 90,
            packageCode: 'CLASSIC',
            guestCount: 8,
            amountCents: 49900,
            packageCents: 49900,
            currency: 'INR',
            couponCode: null,
            couponDiscountCents: 0,
            promotionDiscountCents: 0,
            loyaltyPoints: 0,
            loyaltyDiscountCents: 0,
            addons: [],
          },
        };
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));
    render(<MemoryRouter initialEntries={[`/account/bookings/${bookingId}/receipts/2026-27%2F001%2FBILL01`]}><App /></MemoryRouter>);
    expect(await screen.findByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
  });

  it('shows the visit and the total from the stored booking row', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo) => {
      const url = String(input);
      const data = url.includes('/party-types') || url.includes('/payments/')
        ? []
        : {
          document: {
            documentNumber: '2026-27/005/BILL01',
            kind: 'BILL',
            amountCents: 1015700,
            currency: 'INR',
            issuedAt: '2026-12-16T09:26:00.000Z',
            paymentId: null,
          },
          booking: {
            id: bookingId,
            booking_number: '2026-27/005',
            start_at: '2026-12-20T10:00:00.000Z',
            duration_minutes: 90,
            package_code: 'CLASSIC',
            guest_count: 8,
            amount_cents: 1015700,
            package_cents: 1015700,
            currency: 'INR',
            addons: [{ name: 'Cake', quantity: 1 }],
          },
        };
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));
    render(<MemoryRouter initialEntries={[`/account/bookings/${bookingId}/receipts/2026-27%2F005%2FBILL01`]}><App /></MemoryRouter>);
    expect(await screen.findByText(/Booking 2026-27\/005/)).toBeInTheDocument();
    expect(screen.getByText(/90 min/)).toBeInTheDocument();
    expect(screen.getByText('CLASSIC, 8 guests')).toBeInTheDocument();
    expect(screen.getByText('Cake')).toBeInTheDocument();
    expect(screen.getAllByText('₹10,157').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Invalid Date/)).not.toBeInTheDocument();
  });

  it('keeps the receipts list empty until a payment is captured', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo) => {
      const url = String(input);
      const data = url.includes('/documents') || url.includes('/payments/') || url.includes('/cancellations') || url.includes('/party-types') || url.includes('/history')
        ? []
        : url.includes('/reschedules')
          ? { promotionName: null, changes: [] }
          : url.includes('/booking-rules')
            ? { rescheduleCutoffHours: 24, cancellationCutoffHours: 24 }
            : url.includes(`/bookings/${bookingId}`)
              ? {
            id: bookingId,
            userId: user.id,
            startAt: '2026-12-20T10:00:00.000Z',
            durationMinutes: 90,
            amountCents: 49900,
            currency: 'INR',
            status: 'PENDING_PAYMENT',
            paymentStatus: 'PENDING',
            packageCode: 'CLASSIC',
            guestCount: 8,
            addons: [],
          }
          : [];
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));
    render(<MemoryRouter initialEntries={[`/account/bookings/${bookingId}`]}><App /></MemoryRouter>);
    expect(await screen.findByText('A receipt is issued when a payment is captured.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download PDF' })).not.toBeInTheDocument();
  });
});
