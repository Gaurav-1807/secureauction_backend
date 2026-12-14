import type { Request, Response, NextFunction } from 'express';
import { ApiError } from '../common/problem';
import { isApprovedSeller } from '../services/seller.service';

/**
 * Gate for actions that only a verified seller may take (create listing/auction).
 * Checks the live seller-profile status in the DB rather than the JWT role, so a freshly
 * approved seller can act immediately without re-logging in. Assumes authenticate ran first.
 */
export function requireApprovedSeller() {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) return next(ApiError.unauthorized());
    isApprovedSeller(req.user.uid)
      .then((ok) => {
        if (!ok) return next(new ApiError(403, 'SELLER_NOT_APPROVED', 'Complete seller verification before listing items'));
        next();
      })
      .catch(next);
  };
}
