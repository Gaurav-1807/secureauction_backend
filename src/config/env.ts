import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  API_URL: z.string().url().default('http://localhost:3001'),
  FRONTEND_URL: z.string().url().default('http://localhost:3000'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  DATABASE_URL: z.string().min(1),
  DATABASE_POOL_MIN: z.coerce.number().int().min(0).default(0),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
  REDIS_URL: z.string().min(1).default('redis://127.0.0.1:6379'),
  JWT_SECRET: z.string().min(16),
  JWT_ACCESS_TTL: z.coerce.number().int().positive().default(900),
  REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),
  REFRESH_IDLE_DAYS: z.coerce.number().int().positive().default(7),
  COOKIE_DOMAIN: z.string().optional(),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  FIELD_ENCRYPTION_KEY: z.string().optional(),
  LOGIN_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  LOGIN_LOCK_SECONDS: z.coerce.number().int().positive().default(900),
  STORAGE_TYPE: z.enum(['local', 's3']).default('local'),
  STORAGE_DIR: z.string().default('./storage'),
  PAYMENT_PROVIDER: z.enum(['SIMULATED', 'RAZORPAY']).default('SIMULATED'),
  GST_PROVIDER: z.enum(['SIMULATED', 'LIVE']).default('SIMULATED'),
  GST_API_URL: z.string().url().optional(),
  GST_API_KEY: z.string().optional(),
  SIMULATED_WEBHOOK_SECRET: z.string().default('sim-webhook-secret'),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  MIGRATE_STRICT: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(600),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}


// Production safety guards.
if (parsed.data.NODE_ENV === 'production') {
  if (!parsed.data.COOKIE_SECURE) {
    // eslint-disable-next-line no-console
    console.error('COOKIE_SECURE must be true in production'); process.exit(1);
  }
  const provider = parsed.data.PAYMENT_PROVIDER;
  if (provider === 'SIMULATED' || parsed.data.SIMULATED_WEBHOOK_SECRET === 'sim-webhook-secret') {
    // eslint-disable-next-line no-console
    console.error('The SIMULATED payment provider / default webhook secret must not be used in production'); process.exit(1);
  }
  if (provider === 'RAZORPAY' && !parsed.data.RAZORPAY_WEBHOOK_SECRET) {
    // eslint-disable-next-line no-console
    console.error('RAZORPAY_WEBHOOK_SECRET is required in production'); process.exit(1);
  }
  if (parsed.data.GST_PROVIDER === 'SIMULATED') {
    // eslint-disable-next-line no-console
    console.error('The SIMULATED GST provider must not be used in production'); process.exit(1);
  }
  if (parsed.data.GST_PROVIDER === 'LIVE' && (!parsed.data.GST_API_URL || !parsed.data.GST_API_KEY)) {
    // eslint-disable-next-line no-console
    console.error('GST_API_URL and GST_API_KEY are required for the LIVE GST provider'); process.exit(1);
  }
}

export const env = parsed.data;
export type Env = typeof env;
export const corsOrigins = env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
