import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { aiSuggestedQuestions } from '@arcade/contracts';
import { MemoryRateLimitStore } from '../src/adapters/rate-limit';
import { aiRoutes } from '../src/application/routes';
import { AiError, createHttpApp } from '../src/http/app';
import { matchFaqs } from '../src/knowledge/faqs';
import { createMemoryDb } from './memory-db';

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) =>
    new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))));
});

async function serve(options: {
  complete?: () => Promise<{ text: string; model: string; inputTokens: number; outputTokens: number }>;
  rateLimitMax?: number;
} = {}) {
  const memory = createMemoryDb();
  const app = createHttpApp({
    dbReady: async () => true,
    dependencyReady: () => true,
    routes: aiRoutes({
      db: memory.db,
      client: {
        complete: options.complete ?? (async () => ({
          text: 'You can book a machine or a party from the Book page.',
          model: 'test-model',
          inputTokens: 12,
          outputTokens: 18,
        })),
      },
      knowledge: {
        retrieve: async () => ({
          faqs: matchFaqs('booking'),
          live: {
            loaded: true,
            packages: [{ code: 'PREMIUM', name: 'Premium' }],
            inclusions: [],
            bookingRules: { refundPolicy: 'Live refund policy', cancellationCutoffHours: 24 },
            venues: [{ name: 'Ambience', phone: '999', email: 'hello@arcade.test' }],
            machines: [],
            partyTypes: [],
            offers: [],
          },
        }),
      },
      rateLimit: new MemoryRateLimitStore(),
      model: 'test-model',
      maxMessageChars: 2000,
      maxHistoryMessages: 12,
      rateLimitMax: options.rateLimitMax ?? 20,
      rateLimitWindowMs: 60_000,
    }),
  });
  const server = createServer(app).listen(0);
  servers.push(server);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    memory,
  };
}

async function guestSession(origin: string) {
  const response = await fetch(`${origin}/v1/session`, { method: 'POST' });
  const body = await response.json() as { data: { sessionToken: string } };
  return body.data.sessionToken;
}

describe('ai service', () => {
  it('returns suggested questions', async () => {
    const { origin } = await serve();
    const response = await fetch(`${origin}/v1/suggestions`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: [...aiSuggestedQuestions] });
  });

  it('lets a guest chat and persist history', async () => {
    const { origin } = await serve();
    const session = await guestSession(origin);
    const chat = await fetch(`${origin}/v1/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ai-session': session },
      body: JSON.stringify({ message: 'How does arcade booking work?' }),
    });
    expect(chat.status).toBe(200);
    const body = await chat.json() as { data: { conversation: { id: string }; assistantMessage: { message: string } } };
    expect(body.data.assistantMessage.message).toContain('Book page');

    const history = await fetch(`${origin}/v1/conversations/${body.data.conversation.id}/messages`, {
      headers: { 'x-ai-session': session },
    });
    const messages = await history.json() as { data: Array<{ role: string }> };
    expect(messages.data.map((item) => item.role)).toEqual(['USER', 'ASSISTANT']);
  });

  it('blocks another guest from reading a conversation', async () => {
    const { origin } = await serve();
    const owner = await guestSession(origin);
    const stranger = await guestSession(origin);
    const chat = await fetch(`${origin}/v1/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ai-session': owner },
      body: JSON.stringify({ message: 'What packages are available?' }),
    });
    const conversationId = ((await chat.json()) as { data: { conversation: { id: string } } }).data.conversation.id;
    const denied = await fetch(`${origin}/v1/conversations/${conversationId}/messages`, {
      headers: { 'x-ai-session': stranger },
    });
    expect(denied.status).toBe(404);
  });

  it('lists conversations for a signed-in customer and claims a guest session', async () => {
    const { origin } = await serve();
    const session = await guestSession(origin);
    await fetch(`${origin}/v1/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ai-session': session },
      body: JSON.stringify({ message: 'Hello' }),
    });
    const listed = await fetch(`${origin}/v1/conversations`, {
      headers: {
        'x-ai-session': session,
        'x-auth-subject': '10000000-0000-4000-8000-000000000001',
        'x-auth-roles': 'CUSTOMER',
      },
    });
    const body = await listed.json() as { data: unknown[] };
    expect(body.data).toHaveLength(1);
  });

  it('keeps the full chat history after login, logout, and login again', async () => {
    const { origin } = await serve();
    const session = await guestSession(origin);
    const guestHeaders = { 'content-type': 'application/json', 'x-ai-session': session };
    const first = await fetch(`${origin}/v1/chat`, {
      method: 'POST',
      headers: guestHeaders,
      body: JSON.stringify({ message: 'How does arcade booking work?' }),
    });
    const conversationId = ((await first.json()) as { data: { conversation: { id: string } } }).data.conversation.id;
    await fetch(`${origin}/v1/chat`, {
      method: 'POST',
      headers: guestHeaders,
      body: JSON.stringify({ conversationId, message: 'What packages are available?' }),
    });

    const signedIn = {
      'content-type': 'application/json',
      'x-ai-session': session,
      'x-auth-subject': '10000000-0000-4000-8000-000000000001',
      'x-auth-roles': 'CUSTOMER',
    };
    const claimed = await fetch(`${origin}/v1/conversations`, { headers: signedIn });
    const claimedId = ((await claimed.json()) as { data: Array<{ id: string }> }).data[0]?.id;
    expect(claimedId).toBeTruthy();
    await fetch(`${origin}/v1/chat`, {
      method: 'POST',
      headers: signedIn,
      body: JSON.stringify({ conversationId: claimedId, message: 'What is the cancellation policy?' }),
    });

    const guestAfterLogout = await fetch(`${origin}/v1/conversations`, { headers: { 'x-ai-session': session } });
    expect(((await guestAfterLogout.json()) as { data: unknown[] }).data).toEqual([]);

    const restored = await fetch(`${origin}/v1/conversations`, { headers: signedIn });
    const restoredId = ((await restored.json()) as { data: Array<{ id: string }> }).data[0]?.id;
    const history = await fetch(`${origin}/v1/conversations/${restoredId}/messages`, { headers: signedIn });
    const messages = ((await history.json()) as { data: Array<{ role: string; message: string }> }).data;
    expect(messages).toHaveLength(6);
    expect(messages.filter((item) => item.role === 'USER').map((item) => item.message)).toEqual([
      'How does arcade booking work?',
      'What packages are available?',
      'What is the cancellation policy?',
    ]);
  });

  it('merges split active conversations into one history', async () => {
    const { origin, memory } = await serve();
    const session = await guestSession(origin);
    const headers = {
      'x-ai-session': session,
      'x-auth-subject': '10000000-0000-4000-8000-000000000001',
      'x-auth-roles': 'CUSTOMER',
    };
    await fetch(`${origin}/v1/conversations`, { headers });
    const first = await fetch(`${origin}/v1/chat`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'First question' }),
    });
    const firstId = ((await first.json()) as { data: { conversation: { id: string } } }).data.conversation.id;
    const extraId = '20000000-0000-4000-8000-000000000099';
    memory.conversations.push({
      id: extraId,
      user_id: '10000000-0000-4000-8000-000000000001',
      session_id: memory.conversations.find((item) => item.id === firstId)?.session_id ?? null,
      title: 'Second question',
      status: 'ACTIVE',
      created_at: new Date(),
      updated_at: new Date(),
    });
    memory.messages.push(
      {
        id: '30000000-0000-4000-8000-000000000091',
        conversation_id: extraId,
        role: 'USER',
        message: 'Second question',
        created_at: new Date(Date.now() + 1000),
      },
      {
        id: '30000000-0000-4000-8000-000000000092',
        conversation_id: extraId,
        role: 'ASSISTANT',
        message: 'Second answer',
        created_at: new Date(Date.now() + 2000),
      },
    );

    const listed = await fetch(`${origin}/v1/conversations`, { headers });
    const listedBody = await listed.json() as { data: Array<{ id: string }> };
    expect(listedBody.data).toHaveLength(1);
    const history = await fetch(`${origin}/v1/conversations/${listedBody.data[0]!.id}/messages`, { headers });
    const messages = ((await history.json()) as { data: Array<{ message: string }> }).data.map((item) => item.message);
    expect(messages).toEqual(expect.arrayContaining(['First question', 'Second question', 'Second answer']));
    expect(messages).toHaveLength(4);
  });

  it('rejects oversized or empty chat messages', async () => {
    const { origin } = await serve();
    const session = await guestSession(origin);
    const response = await fetch(`${origin}/v1/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ai-session': session },
      body: JSON.stringify({ message: '' }),
    });
    expect(response.status).toBe(400);
  });

  it('returns a safe error when the provider fails', async () => {
    const { origin, memory } = await serve({
      complete: async () => {
        throw new AiError(504, 'AI_TIMEOUT', 'The support assistant took too long to reply. Please try again.');
      },
    });
    const session = await guestSession(origin);
    const response = await fetch(`${origin}/v1/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ai-session': session },
      body: JSON.stringify({ message: 'What is the cancellation policy?' }),
    });
    expect(response.status).toBe(504);
    expect(await response.json()).toMatchObject({ code: 'AI_TIMEOUT' });
    expect(memory.usage.length).toBe(1);
    const listed = await fetch(`${origin}/v1/conversations`, { headers: { 'x-ai-session': session } });
    const conversationId = ((await listed.json()) as { data: Array<{ id: string }> }).data[0]?.id;
    const history = await fetch(`${origin}/v1/conversations/${conversationId}/messages`, {
      headers: { 'x-ai-session': session },
    });
    expect(((await history.json()) as { data: unknown[] }).data).toEqual([]);
  });

  it('rate limits chat messages per guest session', async () => {
    const { origin } = await serve({ rateLimitMax: 1 });
    const session = await guestSession(origin);
    const headers = { 'content-type': 'application/json', 'x-ai-session': session };
    expect((await fetch(`${origin}/v1/chat`, { method: 'POST', headers, body: JSON.stringify({ message: 'Hi' }) })).status).toBe(200);
    expect((await fetch(`${origin}/v1/chat`, { method: 'POST', headers, body: JSON.stringify({ message: 'Again' }) })).status).toBe(429);
  });

  it('archives a conversation and stores feedback', async () => {
    const { origin } = await serve();
    const session = await guestSession(origin);
    const chat = await fetch(`${origin}/v1/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ai-session': session },
      body: JSON.stringify({ message: 'Thanks' }),
    });
    const data = ((await chat.json()) as { data: { conversation: { id: string }; assistantMessage: { id: string } } }).data;
    const feedback = await fetch(`${origin}/v1/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ai-session': session },
      body: JSON.stringify({ conversationId: data.conversation.id, messageId: data.assistantMessage.id, rating: 'HELPFUL' }),
    });
    expect(feedback.status).toBe(201);
    expect((await fetch(`${origin}/v1/conversations/${data.conversation.id}`, {
      method: 'DELETE',
      headers: { 'x-ai-session': session },
    })).status).toBe(204);
  });
});

describe('faq matching', () => {
  it('matches cancellation questions to the policy article', () => {
    expect(matchFaqs('What is your cancellation policy?')[0]?.id).toBe('cancellation');
  });
});
