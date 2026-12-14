import type { Request, Response, NextFunction } from 'express';
import { ApiError } from '../common/problem';

/** Deny-by-default permission guard. Assumes authenticate ran first. */
export function requirePermission(permission: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) return next(ApiError.unauthorized());
    if (!req.user.perms.includes(permission)) return next(ApiError.forbidden(`Missing permission: ${permission}`));
    next();
  };
}

export function requireRole(role: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) return next(ApiError.unauthorized());
    if (!req.user.roles.includes(role)) return next(ApiError.forbidden(`Requires role: ${role}`));
    next();
  };
}
