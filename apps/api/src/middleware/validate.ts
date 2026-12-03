import type { Request, Response, NextFunction } from 'express';
import type { ZodTypeAny } from 'zod';
import { badRequest } from '../lib/errors';

type Part = 'body' | 'query' | 'params';
/** Server-side validation: replaces req[part] with the parsed (coerced, stripped) value. */
export const validate = (schema: ZodTypeAny, part: Part = 'body') => (req: Request, _res: Response, next: NextFunction) => {
  const r = schema.safeParse(req[part]);
  if (!r.success) {
    return next(badRequest('Request validation failed', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))));
  }
  if (part === 'query') Object.defineProperty(req, 'query', { value: r.data, writable: true });
  else (req as unknown as Record<string, unknown>)[part] = r.data;
  next();
};
