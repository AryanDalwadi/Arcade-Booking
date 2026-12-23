import 'dotenv/config';
import { requireProductionEnv } from '@arcade/observability';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4003),
  DATABASE_URL: z.string().min(1).default('postgres://postgres:postgres@localhost:5432/arcade_booking'),
  CATALOG_SERVICE_URL: z.string().url().default('http://localhost:4002'),
  IDENTITY_SERVICE_URL: z.string().url().default('http://localhost:4001'),
  INVENTORY_SERVICE_URL: z.string().url().default('http://localhost:4005'),
  LOYALTY_SERVICE_URL: z.string().url().default('http://localhost:4108'),
  STAFF_SERVICE_URL: z.string().url().default('http://localhost:4109'),
  INTERNAL_SERVICE_TOKEN: z.string().min(16).default('local-internal-service-token'),
  PAYMENT_SERVICE_URL: z.string().url().default('http://localhost:4104'),
  KAFKA_BROKERS: z.string().default('localhost:9092'),
  KAFKA_CLIENT_ID: z.string().default('arcade-booking'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  CLOUDINARY_CLOUD_NAME: z.string().default(''),
  CLOUDINARY_API_KEY: z.string().default(''),
  CLOUDINARY_API_SECRET: z.string().default(''),
});

export type Env = z.infer<typeof schema>;
export const parseEnv = (source: NodeJS.ProcessEnv): Env => {
  const parsed = schema.parse(source);
  requireProductionEnv(source, ['DATABASE_URL', 'REDIS_URL', 'KAFKA_BROKERS']);
  return parsed;
};
export const env = parseEnv(process.env);

