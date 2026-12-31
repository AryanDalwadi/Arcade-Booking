import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { AUTH_TOKEN_KEY, AUTH_USER_KEY } from './features/authSlice';
import { makeStore } from './store';

const sessionUser = {
  id: '10000000-0000-4000-8000-000000000001',
  displayName: 'Test Player',
  email: 'player@example.com',
  roles: ['CUSTOMER'],
};

function renderApp(path: string) {
  return render(
    <Provider store={makeStore()}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </Provider>,
  );
}

function mockGateway() {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/api/identity/auth/staff-login')) {
      return jsonResponse({ success: true, data: { token: 'jwt-token', user: sessionUser } });
    }
    if (url.includes('/api/identity/menus/access')) {
      return jsonResponse({ success: true, data: adminMenuAccess() });
    }
    if (url.includes('/api/identity/modules/access')) {
      return jsonResponse({ success: true, data: [{ id: 'b1000000-0000-4000-8000-000000000001', code: 'command-center', label: 'Command Center', description: 'Operational arcade dashboard', icon: '◫', url: '/admin/dashboard', priority: 1, active: true }] });
    }
    if (url.endsWith('/health')) return jsonResponse({ status: 'ok' });
    return jsonResponse({ success: true, data: [] });
  }));
}

describe('protected routing and sessions', () => {
  beforeEach(() => {
    sessionStorage.clear();
    mockGateway();
  });

  it('redirects an anonymous visitor to login', async () => {
    renderApp('/app/catalog');
    expect(await screen.findByRole('heading', { name: 'Staff sign in' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Register' })).not.toBeInTheDocument();
  });

  it('logs in, persists the session, and enters the protected layout', async () => {
    const user = userEvent.setup();
    renderApp('/login');

    await user.type(screen.getByLabelText('Staff ID'), 'EMP-001');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Enter arcade →' }));

    expect(await screen.findByRole('heading', { name: 'My arcade dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Account menu' })).toBeInTheDocument();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe('jwt-token');
    expect(JSON.parse(localStorage.getItem(AUTH_USER_KEY) ?? '{}')).toMatchObject(sessionUser);
  });

  it('restores a valid stored session and keeps login inaccessible', async () => {
    localStorage.setItem(AUTH_TOKEN_KEY, 'stored-token');
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(sessionUser));
    renderApp('/login');

    expect(await screen.findByRole('heading', { name: 'My arcade dashboard' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Staff sign in' })).not.toBeInTheDocument());
  });

  it('blocks a customer from the admin portal and hides admin navigation', async () => {
    localStorage.setItem(AUTH_TOKEN_KEY, 'customer-token');
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(sessionUser));
    renderApp('/admin/users');

    expect(await screen.findByRole('heading', { name: /not available for your role/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Users/i })).not.toBeInTheDocument();
  });

  it('lets an administrator open a receipt under the bookings menu', async () => {
    const admin = { ...sessionUser, roles: ['ADMIN'] };
    const bookingId = '30000000-0000-4000-8000-000000000001';
    localStorage.setItem(AUTH_TOKEN_KEY, 'admin-token');
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(admin));
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/identity/menus/access')) {
        return jsonResponse({ success: true, data: adminMenuAccess() });
      }
      if (url.includes('/documents/')) {
        return jsonResponse({
          success: true,
          data: {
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
              amount_cents: 1015700,
              package_cents: 1015700,
              package_code: 'CLASSIC',
              guest_count: 8,
              currency: 'INR',
              addons: [],
            },
          },
        });
      }
      return jsonResponse({ success: true, data: [] });
    }));
    renderApp(`/admin/bookings/${bookingId}/receipts/${encodeURIComponent('2026-27/005/BILL01')}`);
    expect(await screen.findByRole('heading', { name: 'Receipt' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /not available for your role/i })).not.toBeInTheDocument();
  });

  it('lets an administrator enter the admin portal', async () => {
    const admin = { ...sessionUser, roles: ['CUSTOMER', 'ADMIN'] };
    localStorage.setItem(AUTH_TOKEN_KEY, 'admin-token');
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(admin));
    const user = userEvent.setup();
    renderApp('/admin/users');

    expect(await screen.findByRole('heading', { name: 'Users' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: /User Groups/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    expect(screen.getByText(admin.email)).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument();
  });

  it('sends an administrator to the admin portal even if login started from a customer path', async () => {
    const admin = { ...sessionUser, roles: ['ADMIN'] };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/identity/auth/staff-login')) {
        return jsonResponse({ success: true, data: { token: 'admin-jwt', user: admin } });
      }
      if (url.includes('/api/identity/menus/access')) {
        return jsonResponse({ success: true, data: adminMenuAccess() });
      }
      return jsonResponse({ success: true, data: [] });
    }));
    const user = userEvent.setup();
    render(
      <Provider store={makeStore()}>
        <MemoryRouter initialEntries={[{ pathname: '/login', state: { from: { pathname: '/app/dashboard' } } }]}>
          <App />
        </MemoryRouter>
      </Provider>,
    );

    await user.type(screen.getByLabelText('Staff ID'), 'ADMIN');
    await user.type(screen.getByLabelText('Password'), 'password123');
    await user.click(screen.getByRole('button', { name: 'Enter arcade →' }));

    expect(await screen.findByRole('heading', { name: 'Modules' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Users/i })).not.toBeInTheDocument();
  });

  it('shows player names on admin bookings and only own rows on My Bookings', async () => {
    const player = sessionUser;
    const other = {
      id: '20000000-0000-4000-8000-000000000002',
      displayName: 'Other Player',
      email: 'other@example.com',
      roles: ['CUSTOMER'],
    };
    const bookings = [
      {
        id: '30000000-0000-4000-8000-000000000001',
        userId: player.id,
        machineId: '40000000-0000-4000-8000-000000000001',
        startAt: '2026-09-22T10:00:00.000Z',
        durationMinutes: 60,
        amountCents: 6000,
        currency: 'INR',
        status: 'PENDING_PAYMENT',
        createdAt: '2026-09-22T09:00:00.000Z',
      },
      {
        id: '30000000-0000-4000-8000-000000000002',
        userId: other.id,
        machineId: '40000000-0000-4000-8000-000000000001',
        startAt: '2026-09-22T11:00:00.000Z',
        durationMinutes: 90,
        amountCents: 9000,
        currency: 'INR',
        status: 'CONFIRMED',
        createdAt: '2026-09-22T09:05:00.000Z',
      },
      {
        id: '30000000-0000-4000-8000-000000000003',
        userId: player.id,
        machineId: '40000000-0000-4000-8000-000000000001',
        startAt: '2026-09-22T12:00:00.000Z',
        durationMinutes: 30,
        amountCents: 3000,
        currency: 'INR',
        status: 'PENDING_PAYMENT',
        payment_status: 'COMPLETED',
        createdAt: '2026-09-22T09:10:00.000Z',
      },
    ];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/identity/menus/access')) {
        return jsonResponse({ success: true, data: adminMenuAccess() });
      }
      if (url.includes('/api/identity/users')) {
        return jsonResponse({ success: true, data: [player, other] });
      }
      if (url.includes('/api/booking/bookings')) {
        const scoped = url.includes(`userId=${player.id}`)
          ? bookings.filter((booking) => booking.userId === player.id)
          : bookings;
        return jsonResponse({ success: true, data: scoped });
      }
      if (url.includes('/api/catalog/machines')) {
        return jsonResponse({
          success: true,
          data: [{ id: '40000000-0000-4000-8000-000000000001', name: 'Milestone 5 Racer', status: 'ACTIVE' }],
        });
      }
      return jsonResponse({ success: true, data: [] });
    }));

    const admin = { ...player, roles: ['CUSTOMER', 'ADMIN'] };
    localStorage.setItem(AUTH_TOKEN_KEY, 'admin-token');
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(admin));
    const adminView = renderApp('/admin/bookings');
    expect(await screen.findByText('Other Player')).toBeInTheDocument();
    expect(screen.getAllByText('Test Player').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('columnheader', { name: 'User name' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Mobile number' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Bill no' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Duration' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Amount' })).not.toBeInTheDocument();
    adminView.unmount();

    localStorage.setItem(AUTH_TOKEN_KEY, 'customer-token');
    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(player));
    renderApp('/app/bookings');
    expect(await screen.findByRole('heading', { name: 'My bookings' })).toBeInTheDocument();
    expect(screen.queryByText('Other Player')).not.toBeInTheDocument();
    expect(screen.getAllByText('Milestone 5 Racer').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Pay now' })).toBeInTheDocument();
    expect(screen.getByText('Payment received')).toBeInTheDocument();
  });
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function adminMenuAccess() {
  return [
    ['/admin/dashboard', 'Admin Dashboard'],
    ['/admin/users', 'Users'],
    ['/admin/user-groups', 'User Groups'],
    ['/admin/catalog', 'Catalog Management'],
    ['/admin/bookings', 'All Bookings'],
    ['/admin/notifications', 'Notifications'],
    ['/admin/menus', 'Menus'],
    ['/admin/menu-rights', 'Menu Rights'],
  ].map(([url, label], index) => ({
    id: `a1000000-0000-4000-8000-00000000000${index + 1}`,
    parentId: null,
    moduleId: null,
    label,
    icon: '•',
    url,
    description: label,
    priority: index + 1,
    active: true,
    expandable: false,
    sysAdmin: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    canAll: true,
    canAdd: true,
    canDelete: true,
    canEdit: true,
    canDetails: true,
  }));
}
