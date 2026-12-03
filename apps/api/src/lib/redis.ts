import Redis from 'ioredis';
import { env, isTest } from '../config/env';
import { logger } from './logger';

/** Redis is an optimisation (cache, rate-limit, job queue). Every caller tolerates it being unavailable. */
export const redis = new Redis(env.REDIS_URL, {
  lazyConnect: true, maxRetriesPerRequest: 1, enableOfflineQueue: false,
  retryStrategy: (n) => (n > 20 ? null : Math.min(n * 500, 5000)),
});
redis.on('error', (e) => logger.debug({ err: e.message }, 'redis error'));
let started = false;
export async function ensureRedis() {
  if (!started) { started = true; await redis.connect().catch(() => logger.warn('Redis unavailable — continuing without cache/queue')); }
  return redis.status === 'ready';
}
export async function cached<T>(key: string, ttlSec: number, fn: () => Promise<T>): Promise<T> {
  if (!isTest && (await ensureRedis())) {
    try { const hit = await redis.get(key); if (hit) return JSON.parse(hit) as T; } catch { /* fallthrough */ }
  }
  const val = await fn();
  if (!isTest && redis.status === 'ready') redis.set(key, JSON.stringify(val), 'EX', ttlSec).catch(() => undefined);
  return val;
}
export async function invalidate(pattern: string) {
  if (redis.status !== 'ready') return;
  try { const keys = await redis.keys(pattern); if (keys.length) await redis.del(...keys); } catch { /* ignore */ }
}
