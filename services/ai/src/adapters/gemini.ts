import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { log } from '@arcade/observability';
import { AiError } from '../http/app';

export type ChatTurn = { role: 'user' | 'assistant'; content: string };

export type CompletionResult = {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
};

export type AiClient = {
  complete(input: { instructions: string; messages: ChatTurn[] }): Promise<CompletionResult>;
};

function statusOf(error: unknown): number | undefined {
  if (error && typeof error === 'object') {
    if ('status' in error && typeof error.status === 'number') return error.status;
    if ('code' in error && typeof error.code === 'number') return error.code;
  }
  const message = error instanceof Error ? error.message : '';
  if (/\b429\b|RESOURCE_EXHAUSTED|quota/i.test(message)) return 429;
  if (/\b504\b|DEADLINE_EXCEEDED|deadline expired/i.test(message)) return 504;
  if (/\b503\b|UNAVAILABLE|high demand/i.test(message)) return 503;
  return undefined;
}

function isTimeout(error: unknown): boolean {
  const status = statusOf(error);
  return status === 504
    || (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError' || /timeout|deadline expired|DEADLINE_EXCEEDED/i.test(error.message)))
    || (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'TimeoutError');
}

function isRetryable(error: unknown): boolean {
  const status = statusOf(error);
  return status === 429 || status === 503 || isTimeout(error);
}

function usesThinking(model: string): boolean {
  return !/lite/i.test(model);
}

function readText(response: { text?: string; candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }): string {
  try {
    const direct = response.text?.trim();
    if (direct) return direct;
  } catch {
    // The SDK text getter can throw when a candidate has no visible parts.
  }
  return (response.candidates?.[0]?.content?.parts ?? [])
    .map((part) => part.text?.trim() ?? '')
    .filter(Boolean)
    .join('\n')
    .trim();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createGeminiClient(options: {
  apiKey: string;
  model: string;
  fallbackModel?: string;
  timeoutMs: number;
  maxOutputTokens: number;
}): AiClient {
  const client = options.apiKey
    ? new GoogleGenAI({
      apiKey: options.apiKey,
      httpOptions: { timeout: options.timeoutMs },
    })
    : null;

  async function once(model: string, instructions: string, messages: ChatTurn[]): Promise<CompletionResult> {
    if (!client) {
      throw new AiError(503, 'AI_UNAVAILABLE', 'The support assistant is not configured yet. Please try again later.');
    }
    const response = await client.models.generateContent({
      model,
      contents: messages.map((message) => ({
        role: message.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: message.content }],
      })),
      config: {
        systemInstruction: instructions,
        maxOutputTokens: options.maxOutputTokens,
        ...(usesThinking(model) ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
        abortSignal: AbortSignal.timeout(options.timeoutMs),
      },
    });
    const text = readText(response);
    if (!text) {
      throw new AiError(502, 'AI_EMPTY_RESPONSE', 'The support assistant could not produce a reply. Please try again.');
    }
    return {
      text,
      model,
      inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
    };
  }

  async function completeWithModel(model: string, instructions: string, messages: ChatTurn[]): Promise<CompletionResult> {
    try {
      return await once(model, instructions, messages);
    } catch (error) {
      if (error instanceof AiError) throw error;
      if (!isRetryable(error)) throw error;
      await sleep(800);
      return await once(model, instructions, messages);
    }
  }

  return {
    async complete({ instructions, messages }) {
      const models = [options.model, options.fallbackModel]
        .filter((model): model is string => Boolean(model && model.trim()))
        .filter((model, index, list) => list.indexOf(model) === index);
      let lastError: unknown;
      for (const [index, model] of models.entries()) {
        try {
          return await completeWithModel(model, instructions, messages);
        } catch (error) {
          lastError = error;
          if (error instanceof AiError && error.code === 'AI_UNAVAILABLE') throw error;
          const canFallback = index < models.length - 1 && !(error instanceof AiError && error.code === 'AI_EMPTY_RESPONSE');
          log('error', 'ai.provider.failed', {
            service: 'ai',
            model,
            status: statusOf(error) ?? null,
            fallback: canFallback,
            error: (error instanceof Error ? error.message : String(error)).slice(0, 500),
          });
          if (!canFallback) throw mapProviderError(error);
        }
      }
      throw mapProviderError(lastError);
    },
  };
}

function mapProviderError(error: unknown): AiError {
  if (error instanceof AiError) return error;
  const status = statusOf(error);
  if (status === 429 || status === 503) {
    return new AiError(429, 'AI_RATE_LIMITED', 'The support assistant is busy. Please wait a moment and try again.');
  }
  if (isTimeout(error)) {
    return new AiError(504, 'AI_TIMEOUT', 'The support assistant took too long to reply. Please try again.');
  }
  return new AiError(502, 'AI_PROVIDER_ERROR', 'The support assistant is unavailable right now. Please try again.');
}
