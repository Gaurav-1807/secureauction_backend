import type { Request, Response, NextFunction } from 'express';
import { ZodSchema } from 'zod';
import { ApiError } from '../common/problem';

type Part = 'body' | 'query' | 'params';

/** Validate a request part against a zod schema; strips unknown keys. */
export function validate(schema: ZodSchema, part: Part = 'body') {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req[part]);
    if (!result.success) {
      const errors = result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
      next(ApiError.badRequest('VALIDATION_FAILED', 'Request validation failed', errors));
      return;
    }
    req[part] = result.data;
    next();
  };
}
