import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

let engine: ChildProcess | undefined;

async function waitFor(url: string, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if ((await fetch(url)).ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`engine did not start at ${url}`);
}

/** Starts a real FastAPI engine (unless TEST_ENGINE_URL points to one) and reseeds the test database. */
export async function setup() {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL ??= process.env.TEST_DATABASE_URL ?? 'postgresql://insurecore:insurecore@localhost:5432/insurecore_test';
  process.env.STORAGE_DIR = './.test-storage';
  if (!process.env.TEST_ENGINE_URL) {
    engine = spawn(process.env.PYTHON ?? 'python3', ['-m', 'uvicorn', 'app.main:app', '--port', '8102', '--log-level', 'warning'], {
      cwd: path.resolve(__dirname, '../../../services/engine'), stdio: 'ignore',
    });
    await waitFor('http://127.0.0.1:8102/health');
  }
  const { seed } = await import('../src/db/seed');
  const { pool } = await import('../src/db/client');
  const { redis } = await import('../src/lib/redis');
  await seed(true);
  redis.disconnect();
  await pool.end();
}

export async function teardown() {
  engine?.kill();
}
