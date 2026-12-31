import { createServer } from 'node:http';
import { installShutdown, log, publicConfig } from '@arcade/observability';
import { env } from './config/env';
import { createGeminiClient } from './adapters/gemini';
import { Postgres } from './adapters/postgres';
import { createRateLimitStore } from './adapters/rate-limit';
import { aiRoutes } from './application/routes';
import { createHttpApp } from './http/app';
import { createKnowledgeRetriever } from './knowledge/retrieve';

const db = new Postgres(env.DATABASE_URL);
let acceptingTraffic = true;
let rateLimitClose: () => Promise<void> = async () => {};

async function start() {
  const rateLimit = await createRateLimitStore(env.REDIS_URL);
  rateLimitClose = () => rateLimit.close();
  const app = createHttpApp({
    dbReady: () => db.ready(),
    dependencyReady: () => true,
    acceptingTraffic: () => acceptingTraffic,
    routes: aiRoutes({
      db,
      client: createGeminiClient({
        apiKey: env.GEMINI_API_KEY,
        model: env.GEMINI_MODEL,
        fallbackModel: env.GEMINI_FALLBACK_MODEL,
        timeoutMs: env.GEMINI_TIMEOUT_MS,
        maxOutputTokens: env.GEMINI_MAX_OUTPUT_TOKENS,
      }),
      knowledge: createKnowledgeRetriever(env.CATALOG_SERVICE_URL, env.BOOKING_SERVICE_URL),
      rateLimit,
      model: env.GEMINI_MODEL,
      systemPrompt: env.AI_SYSTEM_PROMPT,
      maxMessageChars: env.AI_MAX_MESSAGE_CHARS,
      maxHistoryMessages: env.AI_MAX_HISTORY_MESSAGES,
      rateLimitMax: env.AI_CHAT_RATE_LIMIT_MAX,
      rateLimitWindowMs: env.AI_CHAT_RATE_LIMIT_WINDOW_MS,
      catalogUrl: env.CATALOG_SERVICE_URL,
      bookingUrl: env.BOOKING_SERVICE_URL,
    }),
  });
  const server = createServer(app);
  server.listen(env.PORT, () => {
    const { GEMINI_API_KEY, ...safe } = env;
    log('info', 'service.listen', {
      service: 'ai',
      port: env.PORT,
      geminiConfigured: Boolean(GEMINI_API_KEY),
      config: publicConfig(safe),
    });
  });
  installShutdown(server, {
    service: 'ai',
    stopAccepting: () => {
      acceptingTraffic = false;
    },
    closeResources: async () => {
      await Promise.allSettled([db.close(), rateLimitClose()]);
    },
  });
}

void start().catch((error) => {
  log('error', 'service.start.failed', {
    service: 'ai',
    error: error instanceof Error ? error.message : String(error),
  });
  process.exit(1);
});
