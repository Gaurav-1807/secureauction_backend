import { Router } from 'express';
import { authenticate } from '../middleware/authenticate';
import { idempotency } from '../middleware/idempotency';
import { validate } from '../middleware/validate';
import { shipmentSchema, defaultSchema } from '../validators/fulfilment.validators';
import { openDisputeSchema } from '../validators/dispute.validators';
import { reviewSchema } from '../validators/reputation.validators';
import { createReview } from '../controllers/reputation.controller';
import { open as openDispute } from '../controllers/dispute.controller';
import * as c from '../controllers/order.controller';

const wrap = (fn: (req: import('express').Request, res: import('express').Response) => Promise<unknown>) =>
  (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) => fn(req, res).catch(next);

const router = Router();
router.use(authenticate);
router.get('/', wrap(c.list));
router.get('/:id', wrap(c.detail));
router.post('/:id/pay', idempotency, wrap(c.pay));
router.post('/:id/shipments', validate(shipmentSchema), wrap(c.ship));
router.post('/:id/confirm-delivery', wrap(c.confirmDelivery));
router.post('/:id/accept', wrap(c.accept));
router.post('/:id/default', validate(defaultSchema), wrap(c.declareDefault));
router.post('/:id/disputes', validate(openDisputeSchema), wrap(openDispute));
router.post('/:id/reviews', validate(reviewSchema), wrap(createReview));
export default router;
