import { Router } from 'express';
import * as c from '../controllers/payments.controller';

const wrap = (fn: (req: import('express').Request, res: import('express').Response) => Promise<unknown>) =>
  (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) => fn(req, res).catch(next);

const router = Router();
router.post('/webhooks/:provider', wrap(c.webhook));
export default router;
