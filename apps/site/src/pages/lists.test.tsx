import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';

const user = {
  id: '10000000-0000-4000-8000-000000000099',
  displayName: 'Login john',
  email: 'login@gmail.com',
  roles: ['CUSTOMER'],
};

const bookings = Array.from({ length: 6 }, (_, index) => ({
  id: `10000000-0000-4000-8000-00000000010${index}`,
  packageCode: `PARTY-${index + 1}`,
  guestCount: 10,
  startAt: '2026-12-03T10:00:00.000Z',
  durationMinutes: 60,
  amountCents: 499000,
  currency: 'INR',
  status: 'CONFIRMED',
  addons: [],
}));

const history = Array.from({ length: 6 }, (_, index) => ({
  id: `10000000-0000-4000-8000-00000000020${index}`,
  type: 'EARN',
  points: index + 1,
  reason: `POINT-${index + 1}`,
  createdAt: '2026-12-03T10:00:00.000Z',
}));

const dashboard = {
  availablePoints: 10,
  pendingPoints: 0,
  expiringPoints: 0,
  lifetimeEarned: 10,
  lifetimeRedeemed: 0,
  tier: null,
  nextTier: null,
  spendToNextCents: 0,
  bookingsToNext: 0,
  benefits: [],
  birthDate: null,
  tiers: [],
};

beforeEach(() => {
  localStorage.setItem('arcade.site.token', 'token');
  localStorage.setItem('arcade.site.user', JSON.stringify(user));
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo) => {
    const url = String(input);
    const data = url.includes('/party-types') ? []
      : url.includes('/bookings') ? bookings
        : url.includes('/history') ? history
          : url.includes('/rewards') ? []
            : url.includes('/loyalty/me') ? dashboard
              : [];
    return { ok: true, status: 200, json: async () => ({ success: true, data }) };
  }));
});

describe('account lists', () => {
  it('pages my bookings', async () => {
    render(<MemoryRouter initialEntries={['/account/bookings']}><App /></MemoryRouter>);
    expect(await screen.findByText('PARTY-1 party')).toBeInTheDocument();
    expect(screen.getByText('PARTY-5 party')).toBeInTheDocument();
    expect(screen.queryByText('PARTY-6 party')).not.toBeInTheDocument();
    expect(screen.getByText('1–5 of 6')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('PARTY-6 party')).toBeInTheDocument();
    expect(screen.queryByText('PARTY-1 party')).not.toBeInTheDocument();
  });

  it('pages reward history', async () => {
    render(<MemoryRouter initialEntries={['/account/rewards']}><App /></MemoryRouter>);
    expect(await screen.findByText('POINT-1')).toBeInTheDocument();
    expect(screen.getByText('POINT-5')).toBeInTheDocument();
    expect(screen.queryByText('POINT-6')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    expect(screen.getByText('POINT-6')).toBeInTheDocument();
    expect(screen.queryByText('POINT-1')).not.toBeInTheDocument();
  });
});
