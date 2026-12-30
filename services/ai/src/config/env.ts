import 'dotenv/config';
import { requireProductionEnv } from '@arcade/observability';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4110),
  DATABASE_URL: z.string().min(1).default('postgres://postgres:postgres@localhost:5432/ai'),
  CATALOG_SERVICE_URL: z.string().url().default('http://localhost:4002'),
  BOOKING_SERVICE_URL: z.string().url().default('http://localhost:4003'),
  REDIS_URL: z.string().default(''),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  GEMINI_API_KEY: z.string().default(''),
  GEMINI_MODEL: z.string().min(1).default('gemini-3.5-flash-lite'),
  GEMINI_FALLBACK_MODEL: z.string().default('gemini-3.1-flash-lite'),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().positive().default(55_000),
  GEMINI_MAX_OUTPUT_TOKENS: z.coerce.number().int().positive().max(2000).default(1024),
  AI_SYSTEM_PROMPT: z.string().default(''),
  AI_CHAT_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  AI_CHAT_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(600_000),
  AI_MAX_MESSAGE_CHARS: z.coerce.number().int().positive().max(4000).default(2000),
  AI_MAX_HISTORY_MESSAGES: z.coerce.number().int().positive().max(40).default(12),
});

export type Env = z.infer<typeof schema>;
export const parseEnv = (source: NodeJS.ProcessEnv): Env => {
  const parsed = schema.parse(source);
  requireProductionEnv(source, ['DATABASE_URL', 'CATALOG_SERVICE_URL', 'BOOKING_SERVICE_URL']);
  return parsed;
};
export const env = parseEnv(process.env);
