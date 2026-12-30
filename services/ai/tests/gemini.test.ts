import { describe, expect, it } from 'vitest';
import { createGeminiClient } from '../src/adapters/gemini';

describe('gemini adapter', () => {
  it('returns 503 when the API key is missing', async () => {
    const client = createGeminiClient({
      apiKey: '',
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 1000,
      maxOutputTokens: 50,
    });
    await expect(client.complete({ instructions: 'test', messages: [{ role: 'user', content: 'Hi' }] }))
      .rejects.toMatchObject({ status: 503, code: 'AI_UNAVAILABLE' });
  });
});
