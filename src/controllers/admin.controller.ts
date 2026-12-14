import type { Request, Response } from 'express';
import { db } from '../config/database';
import * as v from '../services/verification.service';
import * as settings from '../services/settings.service';
import * as restriction from '../services/restriction.service';
import { storage } from '../services/providers/storage';
import { logPiiAccess } from '../common/pii';
import { ApiError } from '../common/problem';

export async function listVerifications(req: Request, res: Response) {
  res.json({ requests: await v.adminList(req.query.status as string | undefined) });
}

export async function reviewVerification(req: Request, res: Response) {
  res.json(await v.adminReview(req.user!.uid, req.params.id!, req.body.decision, req.body.reason));
}

export async function listDocuments(req: Request, res: Response) {
  const reqRow = await db<{ id: number; public_id: string }>('verification_requests').where({ public_id: req.params.id }).first();
  if (!reqRow) throw ApiError.notFound('Request not found');
  const docs = await db('kyc_documents')
    .where({ verification_request_id: reqRow.id })
    .select('id', 'doc_type', 'mime', 'size', 'number_masked', 'scan_status', 'uploaded_at');
  res.json({ documents: docs });
}

export async function downloadDocument(req: Request, res: Response) {
  const doc = await db<{ id: number; storage_key: string; mime: string; verification_request_id: number }>('kyc_documents')
    .where({ id: Number(req.params.docId) })
    .first();
  if (!doc) throw ApiError.notFound('Document not found');
  const subject = await db<{ id: number; user_id: number }>('verification_requests').where({ id: doc.verification_request_id }).first();
  await logPiiAccess(req.user!.uid, subject!.user_id, 'kyc_document', 'admin document review', req.id);
  const buf = await storage.get(doc.storage_key);
  res.type(doc.mime).send(buf);
}

export async function getSettings(_req: Request, res: Response) {
  res.json(await settings.getAllSettings());
}
export async function putSetting(req: Request, res: Response) {
  await settings.setSetting(req.params.key!, req.body.value, req.user!.uid, req.body.reason, req.body.description);
  res.json({ ok: true });
}

async function resolveUserId(publicId: string): Promise<number> {
  const u = await db<{ id: number; public_id: string }>('users').where({ public_id: publicId }).first();
  if (!u) throw ApiError.notFound('User not found');
  return u.id;
}

export async function listRestrictions(req: Request, res: Response) {
  const userId = await resolveUserId(req.params.userId!);
  const rows = await db('account_restrictions').where({ user_id: userId }).orderBy('id', 'desc');
  res.json({ restrictions: rows });
}
export async function addRestriction(req: Request, res: Response) {
  const userId = await resolveUserId(req.params.userId!);
  await restriction.addRestriction({
    userId, type: req.body.type, reason: req.body.reason,
    endsAt: req.body.endsAt ? new Date(req.body.endsAt) : null, createdBy: req.user!.uid,
  });
  res.status(201).json({ ok: true });
}
export async function liftRestriction(req: Request, res: Response) {
  await restriction.liftRestriction(Number(req.params.id), req.user!.uid, req.body?.reason ?? 'lifted');
  res.json({ ok: true });
}

import * as catalogSvc from '../services/catalog.service';
import * as auctionSvc from '../services/auction.service';

export async function listListings(req: Request, res: Response) {
  res.json({ listings: await catalogSvc.adminListListings((req.query.status as string) ?? 'PENDING_REVIEW') });
}
export async function reviewListing(req: Request, res: Response) {
  res.json(await catalogSvc.adminReviewListing(req.user!.uid, req.params.id!, req.body.decision, req.body.reason));
}
export async function approveAuction(req: Request, res: Response) {
  res.json(await auctionSvc.adminApproveAuction(req.user!.uid, req.params.id!));
}
export async function rejectAuction(req: Request, res: Response) {
  res.json(await auctionSvc.adminRejectAuction(req.user!.uid, req.params.id!, req.body.reason));
}
export async function suspendAuction(req: Request, res: Response) {
  res.json(await auctionSvc.adminSuspendAuction(req.user!.uid, req.params.id!, req.body.reason));
}

import * as orderSvc from '../services/order.service';
import { checkLedger } from '../services/reconciliation.service';

export async function releaseOrder(req: Request, res: Response) {
  res.json(await orderSvc.releaseToSeller(req.params.id!, req.user!.uid));
}
export async function refundOrder(req: Request, res: Response) {
  res.json(await orderSvc.refundOrder(req.params.id!, req.body.reason, req.user!.uid));
}
export async function reconciliation(_req: Request, res: Response) {
  res.json(await checkLedger('INR'));
}
export async function ledgerAccounts(req: Request, res: Response) {
  const rows = await db('ledger_accounts').where({ currency: 'INR' }).orderBy('owner_type').orderBy('owner_id').select('owner_type', 'owner_id', 'kind', 'balance_minor as balanceMinor');
  res.json({ accounts: rows });
}

import { decideDefault } from '../services/fulfilment.service';
export async function decideDefaultReview(req: Request, res: Response) {
  res.json(await decideDefault(req.user!.uid, req.params.id!, req.body.decision, req.body.notes));
}

import * as disputeSvc from '../services/dispute.service';
export async function listDisputes(req: Request, res: Response) {
  res.json({ disputes: await disputeSvc.adminList(req.query.status as string | undefined) });
}
export async function assignDispute(req: Request, res: Response) {
  res.json(await disputeSvc.adminAssign(req.user!.uid, req.params.id!));
}
export async function resolveDispute(req: Request, res: Response) {
  res.json(await disputeSvc.adminResolve(req.user!.uid, req.params.id!, req.body.resolution, { amountMinor: req.body.amountMinor, reason: req.body.reason }));
}

import * as riskSvc from '../services/risk.service';
export async function listFraudFlags(req: Request, res: Response) {
  res.json({ flags: await riskSvc.listFlags((req.query.status as string) ?? 'OPEN') });
}
export async function reviewFraudFlag(req: Request, res: Response) {
  res.json(await riskSvc.reviewFlag(req.user!.uid, req.params.id!, req.body.decision, req.body.notes ?? ''));
}

import * as adminSvc from '../services/admin.service';
export async function dashboard(_req: Request, res: Response) { res.json(await adminSvc.dashboard()); }
export async function listUsers(req: Request, res: Response) { res.json(await adminSvc.listUsers(req.query as Record<string, string>)); }
export async function manageUser(req: Request, res: Response) { res.json(await adminSvc.setUserStatus(req.user!.uid, req.params.id!, req.body.action, req.body.reason ?? '')); }
export async function auditLogsController(req: Request, res: Response) { res.json(await adminSvc.auditLogs(req.query as Record<string, string>)); }
export async function reportController(req: Request, res: Response) {
  const { filename, csv } = await adminSvc.report(req.params.name!);
  res.type('text/csv').set('content-disposition', `attachment; filename="${filename}"`).send(csv);
}
export async function listFeatureFlags(_req: Request, res: Response) { res.json({ flags: await adminSvc.listFlags() }); }
export async function setFeatureFlag(req: Request, res: Response) { res.json(await adminSvc.setFlag(req.params.key!, Boolean(req.body.enabled), req.user!.uid)); }
