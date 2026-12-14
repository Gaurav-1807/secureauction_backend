import type { Request, Response, NextFunction } from 'express';
import { COOKIE } from '../config/cookies';
import { ApiError } from '../common/problem';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Double-submit CSRF: unsafe methods must send x-csrf-token matching the sa_csrf cookie.
 * Bearer-authenticated API calls (no cookie) are exempt.
 */
export function csrfProtection(req: Request, _res: Response, next: NextFunction): void {
  if (SAFE.has(req.method)) return next();
  const usesCookieAuth = Boolean(req.cookies?.[COOKIE.access] || req.cookies?.[COOKIE.refresh]);
  if (!usesCookieAuth) return next();
  const cookie = req.cookies?.[COOKIE.csrf];
  const header = req.header('x-csrf-token');
  if (!cookie || !header || cookie !== header) return next(ApiError.forbidden('CSRF token missing or invalid'));
  next();
}
