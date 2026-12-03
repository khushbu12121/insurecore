import type { Request, Response, NextFunction } from 'express';
import { redis, ensureRedis } from '../lib/redis';
import { AppError } from '../lib/errors';
import { isTest } from '../config/env';

/** Fixed-window limiter backed by Redis; fails open if Redis is down (documented trade-off). */
export const rateLimit = (name: string, limit: number, windowSec: number) => async (req: Request, _res: Response, next: NextFunction) => {
  if (isTest || !(await ensureRedis())) return next();
  try {
    const key = `rl:${name}:${req.ip}`;
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, windowSec);
    if (n > limit) return next(new AppError(429, 'RATE_LIMITED', 'Too many attempts, please try again later'));
  } catch { /* fail open */ }
  next();
};
