import { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../middleware/authenticate';
import { validate } from '../middleware/validate';
import * as c from '../controllers/verification.controller';
import { createRequestSchema } from '../validators/verification.validators';
import { MAX_DOC_BYTES } from '../common/file-type';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOC_BYTES } });
const wrap =
  (fn: (req: import('express').Request, res: import('express').Response) => Promise<unknown>) =>
  (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) =>
    fn(req, res).catch(next);

const router = Router();
router.use(authenticate);
router.post('/requests', validate(createRequestSchema), wrap(c.createRequest));
router.post('/requests/:id/documents', upload.single('file'), wrap(c.uploadDocument));
router.post('/requests/:id/submit', wrap(c.submit));
export default router;
