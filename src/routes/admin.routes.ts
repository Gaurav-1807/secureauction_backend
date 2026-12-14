import { Router } from 'express';
import { authenticate } from '../middleware/authenticate';
import { requirePermission } from '../middleware/require-permission';
import { validate } from '../middleware/validate';
import * as c from '../controllers/admin.controller';
import * as sellerCtl from '../controllers/seller.controller';
import { reviewSellerSchema } from '../validators/seller.validators';
import { reviewSchema, settingSchema, restrictionSchema } from '../validators/verification.validators';
import { reviewListingSchema, rejectAuctionSchema } from '../validators/catalog.validators';
import { defaultDecisionSchema } from '../validators/fulfilment.validators';
import { manageUserSchema, reviewFlagSchema, featureFlagSchema } from '../validators/verification.validators';
import { resolveSchema } from '../validators/dispute.validators';

const wrap =
  (fn: (req: import('express').Request, res: import('express').Response) => Promise<unknown>) =>
  (req: import('express').Request, res: import('express').Response, next: import('express').NextFunction) =>
    fn(req, res).catch(next);

const router = Router();
router.use(authenticate);

router.get('/verifications', requirePermission('verification:review'), wrap(c.listVerifications));
router.get('/verifications/:id/documents', requirePermission('verification:review'), wrap(c.listDocuments));
router.get('/verifications/:id/documents/:docId', requirePermission('verification:review'), wrap(c.downloadDocument));
router.patch('/verifications/:id', requirePermission('verification:review'), validate(reviewSchema), wrap(c.reviewVerification));

router.get('/seller-applications', requirePermission('verification:review'), wrap(sellerCtl.adminListApplications));
router.get('/seller-applications/:id', requirePermission('verification:review'), wrap(sellerCtl.adminGetApplication));
router.patch('/seller-applications/:id', requirePermission('verification:review'), validate(reviewSellerSchema), wrap(sellerCtl.adminReviewApplication));

router.get('/settings', requirePermission('settings:write'), wrap(c.getSettings));
router.put('/settings/:key', requirePermission('settings:write'), validate(settingSchema), wrap(c.putSetting));

router.get('/users/:userId/restrictions', requirePermission('user:restrict'), wrap(c.listRestrictions));
router.post('/users/:userId/restrictions', requirePermission('user:restrict'), validate(restrictionSchema), wrap(c.addRestriction));
router.delete('/restrictions/:id', requirePermission('user:restrict'), wrap(c.liftRestriction));

router.get('/listings', requirePermission('listing:review'), wrap(c.listListings));
router.patch('/listings/:id', requirePermission('listing:review'), validate(reviewListingSchema), wrap(c.reviewListing));
router.patch('/auctions/:id/approve', requirePermission('auction:manage'), wrap(c.approveAuction));
router.patch('/auctions/:id/reject', requirePermission('auction:manage'), validate(rejectAuctionSchema), wrap(c.rejectAuction));
router.patch('/auctions/:id/suspend', requirePermission('auction:manage'), validate(rejectAuctionSchema), wrap(c.suspendAuction));
router.patch('/orders/:id/release', requirePermission('order:manage'), wrap(c.releaseOrder));
router.patch('/orders/:id/refund', requirePermission('dispute:resolve'), validate(rejectAuctionSchema), wrap(c.refundOrder));
router.get('/reconciliation', requirePermission('ledger:view'), wrap(c.reconciliation));
router.get('/ledger/accounts', requirePermission('ledger:view'), wrap(c.ledgerAccounts));
router.patch('/orders/:id/default-decision', requirePermission('default:decide'), validate(defaultDecisionSchema), wrap(c.decideDefaultReview));
router.get('/disputes', requirePermission('dispute:resolve'), wrap(c.listDisputes));
router.patch('/disputes/:id/assign', requirePermission('dispute:resolve'), wrap(c.assignDispute));
router.patch('/disputes/:id/resolve', requirePermission('dispute:resolve'), validate(resolveSchema), wrap(c.resolveDispute));
router.get('/fraud-flags', requirePermission('risk:review'), wrap(c.listFraudFlags));
router.patch('/fraud-flags/:id', requirePermission('risk:review'), validate(reviewFlagSchema), wrap(c.reviewFraudFlag));

router.get('/dashboard', requirePermission('admin:dashboard'), wrap(c.dashboard));
router.get('/users', requirePermission('user:manage'), wrap(c.listUsers));
router.patch('/users/:id', requirePermission('user:manage'), validate(manageUserSchema), wrap(c.manageUser));
router.get('/audit-logs', requirePermission('audit:read'), wrap(c.auditLogsController));
router.get('/reports/:name.csv', requirePermission('report:export'), wrap(c.reportController));
router.get('/feature-flags', requirePermission('settings:write'), wrap(c.listFeatureFlags));
router.put('/feature-flags/:key', requirePermission('settings:write'), validate(featureFlagSchema), wrap(c.setFeatureFlag));



export default router;
