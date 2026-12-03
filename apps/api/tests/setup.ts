import { afterAll } from 'vitest';
import { pool } from '../src/db/client';
import { redis } from '../src/lib/redis';
// close shared handles so the test runner exits cleanly
afterAll(async () => { redis.disconnect(); await pool.end().catch(() => undefined); });
