import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';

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
  packageCodes: [],
  createdAt: '2026-01-01T00:00:00.000Z',
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('public site', () => {
  it('shows open venues on the home page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: [venue] }),
    })));
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'Play first. Party louder.' })).toBeInTheDocument();
    expect(await screen.findAllByText('Gurugram')).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Ambience' })).toBeInTheDocument();
  });

  it('says when no venues are open', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true, data: [] }),
    })));
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );
    expect(await screen.findByText('No venues are open yet.')).toBeInTheDocument();
  });

  it('asks for a venue before a package can be booked', async () => {
    const party = {
      id: 'b1000000-0000-4000-8000-000000000001',
      code: 'BIRTHDAY',
      title: 'Birthday',
      description: 'A birthday party',
      active: true,
      sortOrder: 1,
    };
    const pack = {
      code: 'LITE',
      name: 'Lite',
      description: 'Arcade play',
      pricePerPersonCents: 49900,
      currency: 'INR',
      minGuests: 10,
      maxGuests: 40,
      durationMinutes: 60,
      sortOrder: 1,
      active: true,
      inclusionIds: [],
    };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const data = url.includes('/package')
        ? [pack]
        : url.includes('/venues')
          ? [{ ...venue, partyTypeIds: [party.id] }]
          : url.includes('/party-types')
            ? [party]
            : [];
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, data }),
      };
    }));
    render(
      <MemoryRouter initialEntries={['/parties']}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Select a venue for availability and price.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Book this package' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Book a party at'), { target: { value: venue.id } });

    expect(await screen.findByRole('link', { name: 'Book this package' })).toBeInTheDocument();
    expect(screen.queryByText('Select a venue for availability and price.')).not.toBeInTheDocument();
  });

  it('shows a held party slot from the month availability calendar', async () => {
    const viewed = new Date();
    const year = viewed.getFullYear();
    const month = viewed.getMonth();
    const last = new Date(year, month + 1, 0).getDate();
    const date = `${year}-${String(month + 1).padStart(2, '0')}-${String(last).padStart(2, '0')}`;
    const pack = {
      id: 'b1000000-0000-4000-8000-000000000001',
      venueId: venue.id,
      code: 'LITE',
      name: 'Lite',
      description: 'Arcade play',
      pricePerPersonCents: 49900,
      currency: 'INR',
      minGuests: 10,
      maxGuests: 40,
      durationMinutes: 60,
      sortOrder: 1,
      active: true,
      inclusionIds: [],
    };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      const data = url.includes('/addons')
        ? []
        : url.includes('/party-availability')
        ? {
          timezone: 'Asia/Kolkata',
          days: [{
            date,
            state: 'PARTIAL',
            slots: [
              { clock: '11:00', state: 'AVAILABLE' },
              { clock: '15:00', state: 'TEMPORARILY_HELD' },
              { clock: '19:00', state: 'BOOKED' },
            ],
          }],
        }
        : url.includes('/packages')
          ? [pack]
          : url.includes('/package-templates')
            ? [pack]
            : url.includes('/booking-rules')
              ? { holdMinutes: 10, paymentGraceMinutes: 10, minGuests: 10, slotMinutes: 60, refundPolicy: 'Cancel 48 hours ahead.' }
              : url.includes('/venues')
                ? [venue]
                : [];
      return { ok: true, status: 200, json: async () => ({ success: true, data }) };
    }));
    render(
      <MemoryRouter initialEntries={[`/book?mode=party&package=LITE&venue=${venue.id}`]}>
        <App />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Partially available')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: `${last} partially available` }));
    expect(await screen.findByText('Temporarily held')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /3:00PM/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /11:00AM/ })).toBeEnabled();
  });
});
