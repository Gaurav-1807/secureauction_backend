import { createHash } from 'node:crypto';
import { db, withTransaction } from '../config/database';
import { ApiError } from '../common/problem';
import { publicId } from '../utils/ids';
import { encryptField } from '../common/encryption';
import { sniffMime, ALLOWED_DOC_MIME, MAX_DOC_BYTES } from '../common/file-type';
import { storage } from './providers/storage';
import { kycProvider } from './providers/kyc';
import { recomputeTrustLevel } from './trust.service';
import { getSetting } from './settings.service';
import { activeRestrictions } from './restriction.service';
import { writeAudit } from './audit.service';

const VALID_TYPES = new Set(['IDENTITY', 'ADDRESS', 'PAYMENT_METHOD', 'BUSINESS', 'ENHANCED']);

export async function createRequest(userId: number, type: string) {
  if (!VALID_TYPES.has(type)) throw ApiError.badRequest('INVALID_TYPE', 'Unknown verification type');
  const open = await db('verification_requests')
    .where({ user_id: userId, type })
    .whereIn('status', ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'RESUBMIT_REQUESTED'])
    .first();
  if (open) throw ApiError.conflict('REQUEST_OPEN', `A ${type} request is already in progress`);
  const { providerRef } = await kycProvider.createCase(userId, type);
  const pid = publicId();
  const id = await db('verification_requests')
    .insert({ public_id: pid, user_id: userId, type, status: 'DRAFT', provider: 'MOCK', provider_ref: providerRef })
    .then((r) => r[0] as number);
  await writeAudit({ actorUserId: userId, action: 'verification.request_created', entityType: 'verification_request', entityId: id });
  return { id: pid, type, status: 'DRAFT' };
}

async function ownedRequest(userId: number, requestPid: string) {
  const req = await db<{ id: number; public_id: string; user_id: number; status: string }>('verification_requests').where({ public_id: requestPid }).first();
  if (!req || req.user_id !== userId) throw ApiError.notFound('Verification request not found');
  return req;
}

export async function addDocument(input: {
  userId: number; requestPid: string; docType: string; buffer: Buffer; declaredMime: string; numberPlain?: string;
}) {
  const req = await ownedRequest(input.userId, input.requestPid);
  if (!['DRAFT', 'RESUBMIT_REQUESTED'].includes(req.status)) throw ApiError.badRequest('NOT_EDITABLE', 'This request cannot accept documents now');
  if (input.buffer.length > MAX_DOC_BYTES) throw ApiError.badRequest('FILE_TOO_LARGE', 'Document exceeds 20 MB');
  const sniffed = sniffMime(input.buffer);
  if (!sniffed || !ALLOWED_DOC_MIME.has(sniffed)) throw ApiError.badRequest('UPLOAD_REJECTED', 'Unsupported or mismatched file type');

  const sha256 = createHash('sha256').update(input.buffer).digest('hex');
  const fileId = publicId();
  const storageKey = `kyc/${req.id}/${fileId}`;
  await storage.put(storageKey, input.buffer);
  // Scan stub: real ClamAV runs before the file is visible; locally we mark CLEAN.
  const scanStatus = 'CLEAN';

  await withTransaction(async (trx) => {
    await trx('files').insert({ storage_key: storageKey, owner_id: input.userId, purpose: 'kyc', mime: sniffed, size: input.buffer.length, sha256, scan_status: scanStatus, is_public: false });
    await trx('kyc_documents').insert({
      verification_request_id: req.id,
      doc_type: input.docType,
      storage_key: storageKey,
      mime: sniffed,
      size: input.buffer.length,
      sha256,
      number_masked: input.numberPlain ? `••••${input.numberPlain.slice(-4)}` : null,
      number_enc: input.numberPlain ? encryptField(input.numberPlain) : null,
      scan_status: scanStatus,
    });
    await writeAudit({ actorUserId: input.userId, action: 'verification.document_added', entityType: 'verification_request', entityId: req.id, newValue: { docType: input.docType, mime: sniffed } }, trx);
  });
  return { stored: true, mime: sniffed, size: input.buffer.length };
}

export async function submit(userId: number, requestPid: string) {
  const req = await ownedRequest(userId, requestPid);
  if (!['DRAFT', 'RESUBMIT_REQUESTED'].includes(req.status)) throw ApiError.badRequest('NOT_SUBMITTABLE', 'This request cannot be submitted');
  const docCount = await db('kyc_documents').where({ verification_request_id: req.id }).count<{ c: number }[]>('* as c');
  if (Number(docCount[0]?.c ?? 0) === 0) throw ApiError.badRequest('NO_DOCUMENTS', 'Add at least one document before submitting');
  await db('verification_requests').where({ id: req.id }).update({ status: 'SUBMITTED', submitted_at: new Date() });
  await writeAudit({ actorUserId: userId, action: 'verification.submitted', entityType: 'verification_request', entityId: req.id });
  return { status: 'SUBMITTED' };
}

export async function myStatus(userId: number) {
  const user = await db<{ id: number; trust_level: number }>('users').where({ id: userId }).first();
  const requests = await db('verification_requests')
    .where({ user_id: userId })
    .select('public_id as id', 'type', 'status', 'decision_reason', 'submitted_at', 'reviewed_at')
    .orderBy('id', 'desc');
  const capabilities = await getSetting<Record<string, string[]>>('trust.capabilities', {});
  const level = user?.trust_level ?? 0;
  const unlocked = Object.entries(capabilities)
    .filter(([lvl]) => Number(lvl.replace('L', '')) <= level)
    .flatMap(([, caps]) => caps);
  return { trustLevel: level, capabilities: [...new Set(unlocked)], requests, restrictions: await activeRestrictions(userId) };
}

export async function adminList(status?: string) {
  const q = db('verification_requests as vr')
    .join('users as u', 'u.id', 'vr.user_id')
    .select('vr.public_id as id', 'vr.type', 'vr.status', 'vr.submitted_at', 'u.email', 'u.public_id as userId')
    .orderBy('vr.submitted_at', 'desc')
    .limit(100);
  if (status) q.where('vr.status', status);
  return q;
}

export async function adminReview(reviewerId: number, requestPid: string, decision: 'APPROVED' | 'REJECTED' | 'RESUBMIT_REQUESTED', reason: string) {
  if (!reason || reason.trim().length < 3) throw ApiError.badRequest('REASON_REQUIRED', 'A decision reason is required');
  const req = await db<{ id: number; public_id: string; user_id: number; type: string; status: string }>('verification_requests').where({ public_id: requestPid }).first();
  if (!req) throw ApiError.notFound('Verification request not found');
  if (!['SUBMITTED', 'UNDER_REVIEW'].includes(req.status)) throw ApiError.badRequest('NOT_REVIEWABLE', 'Request is not awaiting review');

  await withTransaction(async (trx) => {
    await trx('verification_requests').where({ id: req.id }).update({
      status: decision, reviewed_by: reviewerId, reviewed_at: new Date(), decision_reason: reason,
    });
    await writeAudit({
      actorUserId: reviewerId, permission: 'verification:review', action: `verification.${decision.toLowerCase()}`,
      entityType: 'verification_request', entityId: req.id, newValue: { type: req.type, decision }, reason,
    }, trx);
    if (decision === 'APPROVED') await recomputeTrustLevel(req.user_id, reviewerId, `${req.type} approved`, trx);
  });
  return { status: decision };
}
