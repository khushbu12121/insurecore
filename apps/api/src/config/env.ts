import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().default('postgresql://insurecore:insurecore@localhost:5432/insurecore'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  JWT_ACCESS_SECRET: z.string().min(16).default('dev-access-secret-change-me-please'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().default(7),
  JWT_ACCESS_TTL: z.string().default('15m'),
  FIELD_ENCRYPTION_KEY: z.string().length(64).default('0'.repeat(64)), // 32-byte hex
  ENGINE_URL: z.string().default('http://localhost:8000'),
  ENGINE_TIMEOUT_MS: z.coerce.number().default(3000),
  ENGINE_API_KEY: z.string().default('dev-engine-key'),
  STORAGE_DIR: z.string().default('./storage'),
  MAX_UPLOAD_MB: z.coerce.number().default(5),
  PAYMENT_WEBHOOK_SECRET: z.string().min(16).default('dev-payment-webhook-secret'),
  PAYMENT_SANDBOX_AUTO_WEBHOOK: z.enum(['true', 'false']).default('true'),
  API_INTERNAL_URL: z.string().default('http://localhost:4000'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
  LOGIN_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(1).default(10),
  RUN_WORKER_INLINE: z.enum(['true', 'false']).default('true'),
  LOG_LEVEL: z.string().default('info'),
});

export const env = schema.parse(process.env);
export const isTest = env.NODE_ENV === 'test';

if (env.NODE_ENV === 'production') {
  for (const k of ['JWT_ACCESS_SECRET', 'PAYMENT_WEBHOOK_SECRET'] as const) {
    if (env[k].startsWith('dev-')) throw new Error(`${k} must be set to a strong secret in production`);
  }
  if (/^0+$/.test(env.FIELD_ENCRYPTION_KEY)) throw new Error('FIELD_ENCRYPTION_KEY must be set in production');
}
