import { Router } from 'express';
import { authenticate } from '../middleware/authenticate';
import { validate } from '../middleware/validate';
import { idempotency } from '../middleware/idempotency';
import * as c from '../controllers/wallet.controller';
import { amountSchema, topupVerifySchema } from '../validators/wallet.validators';

const wrap = (fn: (req: import('express').Request, res: import('express').Response) => Promise<unknown>) =>
  (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) => fn(req, res).catch(next);

const router = Router();
router.use(authenticate);
router.post('/topup', validate(amountSchema), idempotency, wrap(c.topup));
router.post('/topup/verify', validate(topupVerifySchema), wrap(c.topupVerify));
router.post('/withdraw', validate(amountSchema), idempotency, wrap(c.withdraw));
export default router;
