import { Router } from 'express';
import { authenticate } from '../middleware/authenticate';
import * as auc from '../controllers/auction.controller';
import * as bid from '../controllers/bid.controller';
import * as rt from '../controllers/realtime.controller';
import { validate } from '../middleware/validate';
import { idempotency } from '../middleware/idempotency';
import { bidRateLimiter } from '../middleware/rate-limiters';
import { placeBidSchema } from '../validators/bid.validators';

const wrap =
  (fn: (req: import('express').Request, res: import('express').Response) => Promise<unknown>) =>
  (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) =>
    fn(req, res).catch(next);

const router = Router();
router.put('/auctions/:id/watch', authenticate, wrap(auc.watch));
router.delete('/auctions/:id/watch', authenticate, wrap(auc.unwatch));
router.get('/auctions/:id/eligibility', authenticate, wrap(bid.eligibility));
router.post('/auctions/:id/deposit', authenticate, idempotency, wrap(bid.deposit));
router.post('/auctions/:id/bids', authenticate, bidRateLimiter, validate(placeBidSchema), idempotency, wrap(bid.placeBid));
router.post('/auctions/:id/buy-now', authenticate, idempotency, wrap(bid.buyNow));
router.post('/realtime/ticket', authenticate, wrap(rt.ticket));
export default router;
