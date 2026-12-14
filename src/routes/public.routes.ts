import { Router } from 'express';
import { optionalAuth } from '../middleware/authenticate';
import * as cat from '../controllers/catalog.controller';
import * as auc from '../controllers/auction.controller';
import { publicProfile } from '../controllers/reputation.controller';

const wrap =
  (fn: (req: import('express').Request, res: import('express').Response) => Promise<unknown>) =>
  (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) =>
    fn(req, res).catch(next);

const router = Router();
router.get('/categories', wrap(cat.listCategories));
router.get('/products/:id', wrap(cat.getProduct));
router.get('/auctions', wrap(auc.list));
router.get('/auctions/:id', optionalAuth, wrap(auc.detail));
router.get('/auctions/:id/bids', optionalAuth, wrap(auc.bids));
router.get('/search', wrap(auc.search));
router.get('/users/:id/public', wrap(publicProfile));
export default router;
