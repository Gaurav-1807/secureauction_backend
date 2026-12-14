import type { Request, Response, NextFunction } from 'express';
import { ApiError } from '../common/problem';
import { logger } from '../config/logger';
import { env } from '../config/env';

export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).type('application/problem+json').json({
    type: 'about:blank',
    title: 'Not Found',
    status: 404,
    code: 'NOT_FOUND',
    detail: `No route for ${req.method} ${req.path}`,
    instance: req.id,
  });
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ApiError) {
    res.status(err.status).type('application/problem+json').json({
      type: 'about:blank',
      title: err.name,
      status: err.status,
      code: err.code,
      detail: err.detail ?? err.message,
      errors: err.errors,
      instance: req.id,
    });
    return;
  }
  logger.error('unhandled error', {
    requestId: req.id,
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  });
  res.status(500).type('application/problem+json').json({
    type: 'about:blank',
    title: 'Internal Server Error',
    status: 500,
    code: 'INTERNAL',
    detail: env.NODE_ENV === 'production' ? 'An unexpected error occurred.' : String(err),
    instance: req.id,
  });
}
