import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubChatFetch(chatDelayMs = 0) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/api/ai/session')) {
      return { ok: true, status: 201, json: async () => ({ success: true, data: { sessionToken: 'a'.repeat(64) } }) };
    }
    if (url.includes('/api/ai/suggestions')) {
      return { ok: true, status: 200, json: async () => ({ success: true, data: ['How does arcade booking work?'] }) };
    }
    if (url.includes('/api/ai/conversations') && (!init?.method || init.method === 'GET')) {
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    }
    if (url.includes('/api/ai/conversations') && init?.method === 'POST') {
      return {
        ok: true,
        status: 201,
        json: async () => ({
          success: true,
          data: {
            id: '20000000-0000-4000-8000-000000000001',
            title: 'New conversation',
            status: 'ACTIVE',
            createdAt: '2026-12-29T00:00:00.000Z',
            updatedAt: '2026-12-29T00:00:00.000Z',
          },
        }),
      };
    }
    if (url.includes('/messages')) {
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    }
    if (url.includes('/api/ai/chat')) {
      if (chatDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, chatDelayMs));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: {
            conversation: {
              id: '20000000-0000-4000-8000-000000000001',
              title: 'How does arcade booking work?',
              status: 'ACTIVE',
              createdAt: '2026-12-29T00:00:00.000Z',
              updatedAt: '2026-12-29T00:00:00.000Z',
            },
            userMessage: {
              id: '30000000-0000-4000-8000-000000000001',
              conversationId: '20000000-0000-4000-8000-000000000001',
              role: 'USER',
              message: 'How does arcade booking work?',
              createdAt: '2026-12-29T00:00:00.000Z',
            },
            assistantMessage: {
              id: '30000000-0000-4000-8000-000000000002',
              conversationId: '20000000-0000-4000-8000-000000000001',
              role: 'ASSISTANT',
              message: 'Open Book and choose Machine or Party.',
              createdAt: '2026-12-29T00:00:01.000Z',
            },
            draft: {},
            cards: [],
          },
        }),
      };
    }
    return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
  }));
}

describe('AI chat widget', () => {
  it('opens and closes the chat window', async () => {
    stubChatFetch();
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
    expect(await screen.findByRole('dialog', { name: 'Arcade assistant' })).toBeInTheDocument();
    expect(await screen.findByText(/Neon Arcade assistant/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Close chat' })[0]!);
    expect(screen.queryByRole('dialog', { name: 'Arcade assistant' })).not.toBeInTheDocument();
  });

  it('sends a suggested question and shows the assistant reply', async () => {
    stubChatFetch();
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
    fireEvent.click(await screen.findByRole('button', { name: 'How does arcade booking work?' }));
    expect(await screen.findByText('Open Book and choose Machine or Party.')).toBeInTheDocument();
    expect(screen.getByText('How does arcade booking work?')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Close chat' })[0]!);
  });

  it('shows the asked question while the assistant is still replying', async () => {
    stubChatFetch(250);
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
    fireEvent.click(await screen.findByRole('button', { name: 'How does arcade booking work?' }));
    expect(await screen.findByText('How does arcade booking work?')).toBeInTheDocument();
    expect(screen.getByText('Assistant is thinking…')).toBeInTheDocument();
    expect(screen.queryByText('Open Book and choose Machine or Party.')).not.toBeInTheDocument();
    expect(await screen.findByText('Open Book and choose Machine or Party.')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Close chat' })[0]!);
  });

  it('keeps the draft and offers retry after a failed send', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/ai/session')) {
        return { ok: true, status: 201, json: async () => ({ success: true, data: { sessionToken: 'a'.repeat(64) } }) };
      }
      if (url.includes('/api/ai/suggestions')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: ['How does arcade booking work?'] }) };
      }
      if (url.includes('/api/ai/conversations') && (!init?.method || init.method === 'GET')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
      }
      if (url.includes('/api/ai/conversations') && init?.method === 'POST') {
        return {
          ok: true,
          status: 201,
          json: async () => ({
            success: true,
            data: {
              id: '20000000-0000-4000-8000-000000000001',
              title: 'New conversation',
              status: 'ACTIVE',
              createdAt: '2026-12-29T00:00:00.000Z',
              updatedAt: '2026-12-29T00:00:00.000Z',
            },
          }),
        };
      }
      if (url.includes('/messages')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
      }
      if (url.includes('/api/ai/chat')) {
        return {
          ok: false,
          status: 503,
          json: async () => ({
            success: false,
            message: 'The support assistant is not configured yet. Please try again later.',
            code: 'AI_UNAVAILABLE',
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    }));
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
    fireEvent.click(await screen.findByRole('button', { name: 'How does arcade booking work?' }));
    expect(await screen.findByText('The support assistant is not configured yet. Please try again later.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('How does arcade booking work?');
  });

  it('renders venue cards and continues to the party wizard after revalidation', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/ai/session')) {
        return { ok: true, status: 201, json: async () => ({ success: true, data: { sessionToken: 'a'.repeat(64) } }) };
      }
      if (url.includes('/api/ai/suggestions')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: ['What party packages are available?'] }) };
      }
      if (url.includes('/api/ai/conversations') && (!init?.method || init.method === 'GET')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
      }
      if (url.includes('/messages')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
      }
      if (url.includes('/api/ai/chat')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              conversation: {
                id: '20000000-0000-4000-8000-000000000001',
                title: 'Party',
                status: 'ACTIVE',
                createdAt: '2026-12-29T00:00:00.000Z',
                updatedAt: '2026-12-29T00:00:00.000Z',
              },
              userMessage: {
                id: '30000000-0000-4000-8000-000000000001',
                conversationId: '20000000-0000-4000-8000-000000000001',
                role: 'USER',
                message: 'What party packages are available?',
                createdAt: '2026-12-29T00:00:00.000Z',
              },
              assistantMessage: {
                id: '30000000-0000-4000-8000-000000000002',
                conversationId: '20000000-0000-4000-8000-000000000001',
                role: 'ASSISTANT',
                message: 'Ambience can host a Premium party.',
                createdAt: '2026-12-29T00:00:01.000Z',
              },
              draft: {
                venueId: '10000000-0000-4000-8000-000000000001',
                venueName: 'Ambience',
                timezone: 'Asia/Kolkata',
                packageCode: 'PREMIUM',
                packageName: 'Premium',
                guestCount: 10,
                date: '2026-12-31',
                clock: '11:00',
                quote: { amountCents: 812000, currency: 'INR' },
              },
              cards: [
                {
                  type: 'venues',
                  venues: [{
                    id: '10000000-0000-4000-8000-000000000001',
                    name: 'Ambience',
                    city: 'Gurugram',
                    mall: 'Ambience Mall',
                    address: 'NH8',
                  }],
                },
                {
                  type: 'price',
                  amountCents: 812000,
                  currency: 'INR',
                  venueName: 'Ambience',
                  packageName: 'Premium',
                  guestCount: 10,
                  date: '2026-12-31',
                  clock: '11:00',
                },
              ],
            },
          }),
        };
      }
      if (url.includes('/api/booking/party-availability')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              timezone: 'Asia/Kolkata',
              days: [{
                date: '2026-12-31',
                state: 'AVAILABLE',
                slots: [
                  { clock: '11:00', state: 'AVAILABLE' },
                  { clock: '15:00', state: 'AVAILABLE' },
                  { clock: '19:00', state: 'AVAILABLE' },
                ],
              }],
            },
          }),
        };
      }
      if (url.includes('/api/booking/party-quote')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, data: { amountCents: 812000, currency: 'INR', packageCents: 798400, lines: [] } }),
        };
      }
      if (url.includes('/api/catalog/venues') && !url.includes('/packages') && !url.includes('/addons')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: [{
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
              createdAt: '2026-01-01T00:00:00.000Z',
            }],
          }),
        };
      }
      if (url.includes('/packages')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: [{
              id: '40000000-0000-4000-8000-000000000001',
              venueId: '10000000-0000-4000-8000-000000000001',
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
              sortOrder: 1,
            }],
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    }));
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
    fireEvent.click(await screen.findByRole('button', { name: 'What party packages are available?' }));
    expect(await screen.findByText('Ambience can host a Premium party.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose venue' })).toBeInTheDocument();
    expect(screen.getByText(/Live party total/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue to booking' }));
    expect(await screen.findByText('Add extras')).toBeInTheDocument();
    expect((await screen.findAllByText('Premium')).length).toBeGreaterThan(0);
    expect(JSON.parse(sessionStorage.getItem('arcade.site.party.draft') ?? '{}')).toMatchObject({
      venueId: '10000000-0000-4000-8000-000000000001',
      packageCode: 'PREMIUM',
      guestCount: 10,
      date: '2026-12-31',
      clock: '11:00',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guests' }));
    expect(await screen.findByText('How many guests?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '12' }));
    expect(JSON.parse(sessionStorage.getItem('arcade.site.party.draft') ?? '{}')).toMatchObject({ guestCount: 12 });
  });

  it('keeps the customer in chat when the chosen slot is gone and Retry does not restore it', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/ai/session')) {
        return { ok: true, status: 201, json: async () => ({ success: true, data: { sessionToken: 'a'.repeat(64) } }) };
      }
      if (url.includes('/api/ai/suggestions')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: ['What party packages are available?'] }) };
      }
      if (url.includes('/api/ai/conversations') && url.includes('/draft') && init?.method === 'PUT') {
        return { ok: true, status: 200, json: async () => ({ success: true, data: { draft: JSON.parse(String(init.body ?? '{}')).draft } }) };
      }
      if (url.includes('/api/ai/conversations') && (!init?.method || init.method === 'GET')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
      }
      if (url.includes('/messages')) {
        return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
      }
      if (url.includes('/api/ai/chat')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              conversation: {
                id: '20000000-0000-4000-8000-000000000001',
                title: 'Party',
                status: 'ACTIVE',
                createdAt: '2026-12-29T00:00:00.000Z',
                updatedAt: '2026-12-29T00:00:00.000Z',
              },
              userMessage: {
                id: '30000000-0000-4000-8000-000000000001',
                conversationId: '20000000-0000-4000-8000-000000000001',
                role: 'USER',
                message: 'What party packages are available?',
                createdAt: '2026-12-29T00:00:00.000Z',
              },
              assistantMessage: {
                id: '30000000-0000-4000-8000-000000000002',
                conversationId: '20000000-0000-4000-8000-000000000001',
                role: 'ASSISTANT',
                message: 'Ambience can host a Premium party.',
                createdAt: '2026-12-29T00:00:01.000Z',
              },
              draft: {
                venueId: '10000000-0000-4000-8000-000000000001',
                venueName: 'Ambience',
                timezone: 'Asia/Kolkata',
                packageCode: 'PREMIUM',
                packageName: 'Premium',
                guestCount: 10,
                date: '2026-12-31',
                clock: '11:00',
                quote: { amountCents: 812000, currency: 'INR' },
              },
              cards: [{
                type: 'price',
                amountCents: 812000,
                currency: 'INR',
                venueName: 'Ambience',
                packageName: 'Premium',
                guestCount: 10,
                date: '2026-12-31',
                clock: '11:00',
              }],
            },
          }),
        };
      }
      if (url.includes('/api/booking/party-availability')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: {
              timezone: 'Asia/Kolkata',
              days: [{
                date: '2026-12-31',
                state: 'AVAILABLE',
                slots: [
                  { clock: '11:00', state: 'BOOKED' },
                  { clock: '15:00', state: 'AVAILABLE' },
                  { clock: '19:00', state: 'AVAILABLE' },
                ],
              }],
            },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ success: true, data: [] }) };
    }));
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Open chat' }));
    fireEvent.click(await screen.findByRole('button', { name: 'What party packages are available?' }));
    expect(await screen.findByText('Ambience can host a Premium party.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue to booking' }));
    expect(await screen.findByText('That party slot is no longer available. Choose another time.')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Arcade assistant' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue to booking' })).toBeDisabled();
    expect(screen.getByRole('button', { name: /3:00PM · Available/ })).toBeInTheDocument();
    expect(JSON.parse(sessionStorage.getItem('arcade.site.party.draft') ?? '{}')).toMatchObject({
      venueId: '10000000-0000-4000-8000-000000000001',
      date: '2026-12-31',
    });
    expect(JSON.parse(sessionStorage.getItem('arcade.site.party.draft') ?? '{}').clock).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(screen.queryByText('That party slot is no longer available. Choose another time.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue to booking' })).toBeDisabled();
    expect(JSON.parse(sessionStorage.getItem('arcade.site.party.draft') ?? '{}').clock).toBeUndefined();
  });
});
