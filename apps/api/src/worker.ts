/** Standalone document worker process (docker service `worker`). Also runs the policy-expiry job. */
import { logger } from './lib/logger';
import { startDocumentWorker, stopDocumentWorker } from './integrations/documentQueue';
import { expireLapsedPolicies } from './modules/policies/service';
import { pool } from './db/client';

async function main() {
  await startDocumentWorker();
  const run = () => expireLapsedPolicies().then((n) => n && logger.info({ n }, 'policies expired')).catch(() => undefined);
  await run();
  const t = setInterval(run, 10 * 60_000);
  const stop = () => { clearInterval(t); stopDocumentWorker(); pool.end().finally(() => process.exit(0)); };
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
  logger.info('worker running');
}
main().catch((e) => { logger.fatal({ err: e }, 'worker failed'); process.exit(1); });
