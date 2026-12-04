import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LoyaltyPage } from './LoyaltyPage';
import { makeStore } from '../store';

const program = {
  id: '10000000-0000-4000-8000-000000000001',
  active: true,
  currency: 'INR',
  pointsExpireDays: 365,
  tierWindow: 'CALENDAR_YEAR',
  tierWindowDays: 365,
  tierGraceDays: 0,
  creditTiming: 'ON_PAYMENT',
  earnOn: 'NET_PAID',
  allowWithCoupons: false,
  allowNegativeAdjustments: true,
  redemptionDailyThreshold: 1000,
};

const redeem = {
  id: '10000000-0000-4000-8000-000000000002',
  active: true,
  points: 100,
  discountCents: 1000,
  minPoints: 100,
  maxPoints: null,
  maxPercent: 50,
  eligiblePackageCodes: [],
  eligibleAddonIds: [],
};

const report = { issued: 1, redeemed: 0, expired: 0, outstanding: 1, pending: 0, exceptions: [] };

const history = Array.from({ length: 6 }, (_, index) => ({
  id: `10000000-0000-4000-8000-00000000020${index}`,
  type: 'EARN',
  points: index + 1,
  reason: `POINT-${index + 1}`,
  createdAt: '2026-12-03T10:00:00.000Z',
}));

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const data = url.includes('/identity/users')
      ? [{ id: '10000000-0000-4000-8000-000000000099', email: 'login@gmail.com', displayName: 'Login john' }]
      : url.includes('/customers/')
        ? {
          dashboard: {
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
          },
          history,
        }
        : url.endsWith('/program') ? program
          : url.endsWith('/redeem-rules') ? redeem
            : url.endsWith('/reports') ? report
              : [];
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
});

describe('admin loyalty customer history', () => {
  it('pages the customer point history', async () => {
    const user = userEvent.setup();
    render(
      <Provider store={makeStore()}>
        <MemoryRouter>
          <LoyaltyPage />
        </MemoryRouter>
      </Provider>,
    );

    await user.click(await screen.findByRole('button', { name: 'Customer' }));
    await user.type(screen.getByPlaceholderText('Customer email'), 'login@gmail.com');
    await user.click(screen.getByRole('button', { name: 'Open' }));

    expect(await screen.findByText('POINT-1')).toBeInTheDocument();
    expect(screen.getByText('POINT-5')).toBeInTheDocument();
    expect(screen.queryByText('POINT-6')).not.toBeInTheDocument();
    expect(screen.getByText('1–5 of 6')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('POINT-6')).toBeInTheDocument();
    expect(screen.queryByText('POINT-1')).not.toBeInTheDocument();
  });
});
