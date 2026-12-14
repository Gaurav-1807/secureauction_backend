import type { Request, Response, NextFunction } from 'express';
import { verifyAccessToken, type AccessClaims } from '../config/tokens';
import { COOKIE } from '../config/cookies';
import { ApiError } from '../common/problem';
import { getRedis } from '../config/redis';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AccessClaims;
    }
  }
}

function extractToken(req: Request): string | undefined {
  const header = req.header('authorization');
  if (header?.startsWith('Bearer ')) return header.slice(7);
  return req.cookies?.[COOKIE.access];
}

/** Require a valid access token. Populates req.user. */
export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const token = extractToken(req);
  if (!token) return next(ApiError.unauthorized());
  let claims;
  try {
    claims = verifyAccessToken(token);
  } catch {
    return next(ApiError.unauthorized('Access token invalid or expired'));
  }
  req.user = claims;
  void (async () => {
    try {
      const ts = await getRedis().get(`revoke:user:${claims.uid}`);
      if (ts && claims.iat && claims.iat * 1000 < Number(ts)) {
        return next(ApiError.unauthorized('Session is no longer valid; sign in again'));
      }
    } catch {
      /* fail-open on a Redis hiccup rather than lock everyone out */
    }
    next();
  })();
}

/** Optional auth: sets req.user when a valid token is present, never rejects. */
export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = extractToken(req);
  if (token) {
    try {
      req.user = verifyAccessToken(token);
    } catch {
      /* ignore */
    }
  }
  next();
}
