import express, { Router } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import pinoHttp from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import YAML from 'yaml';
import { env } from './config/env';
import { logger } from './lib/logger';
import { pool } from './db/client';
import { redis } from './lib/redis';
import { errorHandler } from './middleware/error';
import { authenticate } from './middleware/auth';
import { authRouter } from './modules/auth/routes';
import { productsRouter } from './modules/products/routes';
import { insuredRouter } from './modules/insured/routes';
import { quotesRouter } from './modules/quotes/routes';
import { policiesRouter } from './modules/policies/routes';
import { claimsRouter } from './modules/claims/routes';
import { claimDocumentsRouter, documentsRouter } from './modules/documents/routes';
import { paymentsRouter, settlementRouter, webhooksRouter } from './modules/finance/routes';
import { analyticsRouter, dashboardRouter } from './modules/dashboard/routes';
import { adminRouter } from './modules/admin/routes';
import { AppError } from './lib/errors';
import { engine } from './integrations/engineClient';

const metrics = { requests: 0, errors5xx: 0, byRoute: new Map<string, { count: number; totalMs: number }>() };

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cors({ origin: env.CORS_ORIGIN.split(','), credentials: false, exposedHeaders: ['X-Request-Id', 'Idempotent-Replayed', 'Content-Disposition'] }));
  app.use(pinoHttp({
    logger, genReqId: (req, res) => {
      const incoming = req.headers['x-request-id'];
      const id = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
      res.setHeader('X-Request-Id', id); return id;
    },
    autoLogging: { ignore: (req) => req.url === '/health' },
  }));
  app.use((req, res, next) => {
    const t = process.hrtime.bigint();
    res.on('finish', () => {
      metrics.requests++; if (res.statusCode >= 500) metrics.errors5xx++;
      const key = `${req.method} ${req.baseUrl}${req.route?.path ?? ''}`;
      const m = metrics.byRoute.get(key) ?? { count: 0, totalMs: 0 };
      m.count++; m.totalMs += Number(process.hrtime.bigint() - t) / 1e6; metrics.byRoute.set(key, m);
    });
    next();
  });
  app.use(express.json({ limit: '256kb', verify: (req, _res, buf) => { (req as express.Request).rawBody = buf; } }));

  // health / readiness / metrics
  app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'insurecore-api' }));
  app.get('/ready', async (_req, res) => {
    const dbOk = await pool.query('SELECT 1').then(() => true).catch(() => false);
    const engineOk = await engine.health().then(() => true).catch(() => false);
    const body = { status: dbOk ? 'ready' : 'not_ready', checks: { database: dbOk, engine: engineOk, redis: redis.status === 'ready' } };
    res.status(dbOk ? 200 : 503).json(body);
  });
  app.get('/metrics', (_req, res) => {
    const lines = [`insurecore_http_requests_total ${metrics.requests}`, `insurecore_http_5xx_total ${metrics.errors5xx}`];
    for (const [k, v] of metrics.byRoute) lines.push(`insurecore_route_avg_ms{route="${k}"} ${(v.totalMs / v.count).toFixed(2)}`);
    res.type('text/plain').send(lines.join('\n'));
  });

  // API docs
  const specPath = path.resolve(__dirname, '../openapi.yaml');
  if (fs.existsSync(specPath)) {
    const spec = YAML.parse(fs.readFileSync(specPath, 'utf8'));
    app.get('/api/openapi.json', (_req, res) => res.json(spec));
    app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'InsureCore API' }));
  }

  const v1 = Router();
  v1.use('/auth', authRouter);
  v1.use('/webhooks', webhooksRouter); // authenticated by HMAC signature, not JWT
  v1.use(authenticate);
  v1.use('/products', productsRouter);
  v1.use('/insured-parties', insuredRouter);
  v1.use('/quotes', quotesRouter);
  v1.use('/policies', policiesRouter);
  v1.use('/claims/:id/documents', claimDocumentsRouter);
  v1.use('/claims/:id/settlement', settlementRouter);
  v1.use('/claims', claimsRouter);
  v1.use('/documents', documentsRouter);
  v1.use('/payments', paymentsRouter);
  v1.use('/dashboard', dashboardRouter);
  v1.use('/analytics', analyticsRouter);
  v1.use('/admin', adminRouter);
  app.use('/api/v1', v1);

  app.use((_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Route not found')));
  app.use(errorHandler);
  return app;
}
