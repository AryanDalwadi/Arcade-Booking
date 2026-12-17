import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { BookingListItem } from '../features/bookingsSlice';
import { AdminBookingDetail } from './AdminBookingDetail';
import { ReceiptPage } from './ReceiptPage';

const bookingId = '30000000-0000-4000-8000-000000000001';

function json(data: unknown) {
  return new Response(JSON.stringify({ success: true, data }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('admin receipts', () => {
  it('offers a PDF download on the receipt page', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/payments/')) return json([]);
      return json({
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
          bookingNumber: '2026-27/001',
          startAt: '2026-12-20T10:00:00.000Z',
          durationMinutes: 90,
          packageCode: 'CLASSIC',
          guestCount: 8,
          amountCents: 49900,
          packageCents: 49900,
          currency: 'INR',
          addons: [],
        },
      });
    }));
    render(
      <MemoryRouter initialEntries={[`/admin/bookings/${bookingId}/receipts/2026-27%2F001%2FBILL01`]}>
        <Routes>
          <Route path="/admin/bookings/:id/receipts/:documentNumber" element={<ReceiptPage />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/admin/bookings');
    expect(screen.getByRole('button', { name: 'Print' })).toBeInTheDocument();
  });

  it('keeps the receipts list empty until a payment is captured', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/reschedules')) return json({ promotionName: null, changes: [] });
      return json([]);
    }));
    const booking = {
      id: bookingId,
      userId: '10000000-0000-4000-8000-000000000099',
      machineId: null,
      venueId: '20000000-0000-4000-8000-000000000001',
      startAt: '2026-12-20T10:00:00.000Z',
      durationMinutes: 90,
      amountCents: 49900,
      currency: 'INR',
      status: 'PENDING_PAYMENT',
      createdAt: '2026-12-16T09:00:00.000Z',
      packageCode: 'CLASSIC',
      guestCount: 8,
      packageCents: 49900,
      couponCode: null,
      couponDiscountCents: 0,
      promotionDiscountCents: 0,
      loyaltyPoints: 0,
      loyaltyDiscountCents: 0,
      addons: [],
    } as BookingListItem;
    render(<AdminBookingDetail booking={booking} />);
    expect(await screen.findByText('A receipt is issued when a payment is captured.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Download PDF' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Complete visit' })).not.toBeInTheDocument();
  });

  it('completes a confirmed visit from the booking', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/complete') && init?.method === 'POST') return json({ id: bookingId, status: 'COMPLETED' });
      if (url.includes('/reschedules')) return json({ promotionName: null, changes: [] });
      return json([]);
    });
    vi.stubGlobal('fetch', fetchMock);
    const booking = {
      id: bookingId,
      userId: '10000000-0000-4000-8000-000000000099',
      machineId: null,
      venueId: '20000000-0000-4000-8000-000000000001',
      startAt: '2026-12-20T10:00:00.000Z',
      durationMinutes: 90,
      amountCents: 49900,
      currency: 'INR',
      status: 'CONFIRMED',
      createdAt: '2026-12-16T09:00:00.000Z',
      packageCode: 'CLASSIC',
      guestCount: 8,
      packageCents: 49900,
      couponCode: null,
      couponDiscountCents: 0,
      promotionDiscountCents: 0,
      loyaltyPoints: 0,
      loyaltyDiscountCents: 0,
      addons: [],
    } as BookingListItem;
    render(<AdminBookingDetail booking={booking} canComplete />);
    await user.click(await screen.findByRole('button', { name: 'Complete visit' }));
    expect(await screen.findByText('This visit is completed. The customer can rate it from My bookings.')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining(`/api/booking/bookings/${bookingId}/complete`),
      expect.objectContaining({ method: 'POST' }),
    );
  });
});
