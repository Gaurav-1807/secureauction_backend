import { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../middleware/authenticate';
import { requireApprovedSeller } from '../middleware/require-approved-seller';
import { validate } from '../middleware/validate';
import * as cat from '../controllers/catalog.controller';
import * as auc from '../controllers/auction.controller';
import * as onb from '../controllers/seller.controller';
import * as ord from '../controllers/order.controller';
import { createProductSchema, updateProductSchema, createAuctionSchema } from '../validators/catalog.validators';
import { businessDetailsSchema } from '../validators/seller.validators';
import { MAX_DOC_BYTES } from '../common/file-type';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOC_BYTES } });
const wrap =
  (fn: (req: import('express').Request, res: import('express').Response) => Promise<unknown>) =>
  (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) =>
    fn(req, res).catch(next);

const router = Router();
router.use(authenticate);

// Seller onboarding — available to any authenticated user (this is how a buyer becomes a seller).
router.get('/onboarding', wrap(onb.getOnboarding));
router.post('/onboarding', validate(businessDetailsSchema), wrap(onb.saveOnboarding));
router.post('/onboarding/documents', upload.single('file'), wrap(onb.uploadOnboardingDocument));
router.post('/onboarding/submit', wrap(onb.submitOnboarding));

// Seller dashboard reads — my listings / auctions / sales.
router.get('/products', requireApprovedSeller(), wrap(cat.myProducts));
router.get('/auctions', requireApprovedSeller(), wrap(auc.myAuctions));
router.get('/sales', requireApprovedSeller(), wrap(ord.sellerOrders));

// Listing & auction management — only for verified (approved) sellers.
router.post('/products', requireApprovedSeller(), validate(createProductSchema), wrap(cat.createProduct));
router.patch('/products/:id', requireApprovedSeller(), validate(updateProductSchema), wrap(cat.updateProduct));
router.post('/products/:id/images', requireApprovedSeller(), upload.single('file'), wrap(cat.uploadImage));
router.post('/products/:id/submit', requireApprovedSeller(), wrap(cat.submitProduct));
router.post('/auctions', requireApprovedSeller(), validate(createAuctionSchema), wrap(auc.create));
router.post('/auctions/:id/submit', requireApprovedSeller(), wrap(auc.submit));
router.post('/auctions/:id/cancel', requireApprovedSeller(), wrap(auc.cancel));
export default router;
