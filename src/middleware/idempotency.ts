import { createHash } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from '../config/database';
import { ApiError } from '../common/problem';

/**
 * Idempotency-Key for money/bid POSTs. Reserves the key BEFORE executing so two
 * concurrent requests cannot both run the side effect; replays a stored SUCCESS;
 * rejects a reused key with a different body; releases the reservation on failure
 * so a genuine retry re-executes (errors are never cached).
 */
export function idempotency(req: Request, res: Response, next: NextFunction): void {
  const key = req.header('idempotency-key');
  if (!key) return next(ApiError.badRequest('IDEMPOTENCY_REQUIRED', 'Idempotency-Key header is required'));
  const userId = req.user?.uid ?? 0;
  const requestHash = createHash('sha256').update(JSON.stringify(req.body ?? {})).digest('hex');

  void (async () => {
    try {
      let reserved = false;
      try {
        await db('idempotency_keys').insert({ user_id: userId, key, route: req.originalUrl, request_hash: requestHash, response_status: null, response_body: null });
        reserved = true;
      } catch {
        reserved = false; // unique (user_id, key) conflict — a prior request holds it
      }
      if (!reserved) {
        const existing = await db('idempotency_keys').where({ user_id: userId, key }).first();
        if (!existing) return next(new ApiError(409, 'IDEMPOTENCY_IN_PROGRESS', 'Please retry shortly'));
        if (existing.request_hash !== requestHash) return next(ApiError.badRequest('IDEMPOTENCY_MISMATCH', 'Idempotency-Key reused with a different request'));
        if (existing.response_status) {
          res.status(existing.response_status).json(typeof existing.response_body === 'string' ? JSON.parse(existing.response_body) : existing.response_body);
          return;
        }
        return next(new ApiError(409, 'IDEMPOTENCY_IN_PROGRESS', 'A request with this Idempotency-Key is already in progress'));
      }
      const originalJson = res.json.bind(res);
      res.json = (body: unknown) => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          void db('idempotency_keys').where({ user_id: userId, key }).update({ response_status: res.statusCode, response_body: JSON.stringify(body) }).catch(() => undefined);
        } else {
          void db('idempotency_keys').where({ user_id: userId, key }).del().catch(() => undefined); // release so retries re-run
        }
        return originalJson(body);
      };
      next();
    } catch (err) {
      next(err);
    }
  })();
}
