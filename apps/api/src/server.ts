import { createApp } from './app';
import { env } from './config/env';
import { logger } from './lib/logger';
import { pool } from './db/client';
import { redis, ensureRedis } from './lib/redis';
import { runMigrations } from './db/migrate';
import { startDocumentWorker, stopDocumentWorker } from './integrations/documentQueue';
import { expireLapsedPolicies } from './modules/policies/service';
import { storage } from './integrations/storage';

async function main() {
  await runMigrations();
  await storage.ping();
  await ensureRedis();
  if (env.RUN_WORKER_INLINE === 'true') await startDocumentWorker();
  const expiryTimer = setInterval(() => expireLapsedPolicies().catch(() => undefined), 10 * 60_000);
  const server = createApp().listen(env.PORT, () => logger.info(`InsureCore API listening on :${env.PORT}`));

  // graceful shutdown: stop accepting, drain, close pools
  const shutdown = (sig: string) => {
    logger.info({ sig }, 'shutting down');
    clearInterval(expiryTimer); stopDocumentWorker();
    server.close(async () => { await pool.end().catch(() => undefined); redis.disconnect(); process.exit(0); });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
main().catch((e) => { logger.fatal({ err: e }, 'startup failed'); process.exit(1); });
