import { Router } from 'express';
import { authenticate } from '../middleware/authenticate';
import * as c from '../controllers/notification.controller';
const wrap = (fn: (req: import('express').Request, res: import('express').Response) => Promise<unknown>) =>
  (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) => fn(req, res).catch(next);
const router = Router();
router.use(authenticate);
router.get('/', wrap(c.list));
router.patch('/:id/read', wrap(c.read));
router.post('/read-all', wrap(c.readAll));
export default router;
