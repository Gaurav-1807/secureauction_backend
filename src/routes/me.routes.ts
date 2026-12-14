import { Router } from 'express';
import { authenticate } from '../middleware/authenticate';
import { validate } from '../middleware/validate';
import * as c from '../controllers/me.controller';
import { mfaConfirmSchema } from '../validators/auth.validators';
import { validate as validate2 } from '../middleware/validate';
import { prefSchema } from '../validators/reputation.validators';
import { getPrefs, setPref } from '../controllers/notification.controller';

const wrap =
  (fn: (req: import('express').Request, res: import('express').Response) => Promise<unknown>) =>
  (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) =>
    fn(req, res).catch(next);

const router = Router();
router.use(authenticate);
router.get('/', wrap(c.me));
router.get('/bids', wrap(c.myBids));
router.get('/verification', wrap(c.myVerification));
router.get('/watchlist', wrap(c.myWatchlist));
router.get('/wallet', wrap(c.myWallet));
router.get('/notification-preferences', wrap(getPrefs));
router.put('/notification-preferences', validate2(prefSchema), wrap(setPref));
router.get('/sessions', wrap(c.listSessions));
router.delete('/sessions/:id', wrap(c.revokeSession));
router.post('/mfa', wrap(c.startMfa));
router.post('/mfa/confirm', validate(mfaConfirmSchema), wrap(c.confirmMfaController));
router.delete('/mfa', validate(mfaConfirmSchema), wrap(c.disableMfaController));
export default router;
