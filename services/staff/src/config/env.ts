import 'dotenv/config';
import { requireProductionEnv } from '@arcade/observability';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4109),
  DATABASE_URL: z.string().min(1).default('postgres://postgres:postgres@localhost:5432/staff'),
  IDENTITY_SERVICE_URL: z.string().url().default('http://localhost:4101'),
  CATALOG_SERVICE_URL: z.string().url().default('http://localhost:4102'),
  INTERNAL_SERVICE_TOKEN: z.string().min(16).default('local-internal-service-token'),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  CLOUDINARY_CLOUD_NAME: z.string().default(''),
  CLOUDINARY_API_KEY: z.string().default(''),
  CLOUDINARY_API_SECRET: z.string().default(''),
});

export type Env = z.infer<typeof schema>;
export const parseEnv = (source: NodeJS.ProcessEnv): Env => {
  const parsed = schema.parse(source);
  requireProductionEnv(source, ['DATABASE_URL', 'IDENTITY_SERVICE_URL', 'CATALOG_SERVICE_URL']);
  return parsed;
};
export const env = parseEnv(process.env);
