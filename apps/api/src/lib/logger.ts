import pino from 'pino';
import { env } from '../config/env';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
  base: { service: 'insurecore-api' },
  redact: { paths: ['req.headers.authorization', 'password', '*.password', '*.nationalId', 'req.headers["x-sandbox-signature"]'], censor: '[REDACTED]' },
});
