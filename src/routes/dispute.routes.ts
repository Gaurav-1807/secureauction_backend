import { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../middleware/authenticate';
import { validate } from '../middleware/validate';
import * as c from '../controllers/dispute.controller';
import { messageSchema, respondSchema } from '../validators/dispute.validators';
import { MAX_DOC_BYTES } from '../common/file-type';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOC_BYTES } });
const wrap = (fn: (req: import('express').Request, res: import('express').Response) => Promise<unknown>) =>
  (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) => fn(req, res).catch(next);

const router = Router();
router.use(authenticate);
router.get('/:id', wrap(c.detail));
router.post('/:id/messages', validate(messageSchema), wrap(c.message));
router.post('/:id/respond', validate(respondSchema), wrap(c.respond));
router.post('/:id/evidence', upload.single('file'), wrap(c.evidence));
router.post('/:id/appeal', wrap(c.appeal));
export default router;
