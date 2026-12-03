import type { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { AppError } from '../lib/errors';
import { logger } from '../lib/logger';

const PG_UNIQUE = '23505';
const PG_CHECK = '23514';

/** Consistent, safe error envelope. Never leaks stack traces or SQL to clients. */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  let e: AppError;
  const pg = (err as { code?: string; cause?: { code?: string } });
  const pgCode = pg?.code ?? pg?.cause?.code;
  if (err instanceof AppError) e = err;
  else if (err instanceof multer.MulterError) e = new AppError(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400, 'UPLOAD_ERROR', err.code === 'LIMIT_FILE_SIZE' ? 'File exceeds the maximum allowed size' : err.message);
  else if (pgCode === PG_UNIQUE) e = new AppError(409, 'CONFLICT', 'A record with the same unique values already exists');
  else if (pgCode === PG_CHECK) e = new AppError(422, 'CONSTRAINT_VIOLATION', 'Data violates a business constraint');
  else if ((err as { type?: string }).type === 'entity.parse.failed') e = new AppError(400, 'INVALID_JSON', 'Malformed JSON body');
  else {
    logger.error({ err, requestId: req.id }, 'unhandled error');
    e = new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
  }
  if (e.status >= 500 && err instanceof AppError) logger.error({ code: e.code, requestId: req.id }, e.message);
  res.status(e.status).json({ error: { code: e.code, message: e.message, details: e.details, requestId: req.id } });
}
