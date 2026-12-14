import { createHash } from 'node:crypto';
import type { Knex } from 'knex';
import { db, withTransaction } from '../config/database';
import { ApiError } from '../common/problem';
import { publicId } from '../utils/ids';
import { encryptField } from '../common/encryption';
import { sniffMime, ALLOWED_DOC_MIME, MAX_DOC_BYTES } from '../common/file-type';
import { storage } from './providers/storage';
import { gstProvider } from './providers/gst';
import { roleRepository } from '../repositories/role.repository';
import { recomputeTrustLevel } from './trust.service';
import { writeAudit } from './audit.service';
import { notify } from './notification.service';
import type { BusinessDetails } from '../validators/seller.validators';

// Documents a seller must supply before an application can be submitted for review.
const REQUIRED_DOCS = ['GST_CERTIFICATE', 'PAN_CARD'] as const;
const EDITABLE = ['DRAFT', 'REJECTED', 'RESUBMIT_REQUESTED'];

interface SellerProfileRow {
  id: number;
  public_id: string;
  user_id: number;
  display_name: string;
  legal_name: string;
  business_type: string;
  gstin: string | null;
  gst_legal_name: string | null;
  gst_status: string | null;
  gst_verified_at: Date | null;
  pan_masked: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  country: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  status: string;
  decision_reason: string | null;
  submitted_at: Date | null;
  reviewed_at: Date | null;
}

function publicView(p: SellerProfileRow, docs: { doc_type: string; uploaded_at: Date }[] = []) {
  return {
    id: p.public_id,
    displayName: p.display_name,
    legalName: p.legal_name,
    businessType: p.business_type,
    gstin: p.gstin,
    gstLegalName: p.gst_legal_name,
    gstStatus: p.gst_status,
    gstVerified: Boolean(p.gst_verified_at),
    panMasked: p.pan_masked,
    addressLine1: p.address_line1,
    addressLine2: p.address_line2,
    city: p.city,
    state: p.state,
    postalCode: p.postal_code,
    country: p.country ?? 'IN',
    contactEmail: p.contact_email,
    contactPhone: p.contact_phone,
    status: p.status,
    decisionReason: p.decision_reason,
    submittedAt: p.submitted_at,
    reviewedAt: p.reviewed_at,
    documents: docs.map((d) => ({ docType: d.doc_type, uploadedAt: d.uploaded_at })),
  };
}

async function findByUser(userId: number, q: Knex | Knex.Transaction = db) {
  return q<SellerProfileRow>('seller_profiles').where({ user_id: userId }).first();
}

/** True when the user may create listings/auctions (approved seller). */
export async function isApprovedSeller(userId: number): Promise<boolean> {
  const p = await db('seller_profiles').where({ user_id: userId, status: 'APPROVED' }).first();
  return Boolean(p);
}

export async function getMyProfile(userId: number) {
  const p = await findByUser(userId);
  if (!p) return { status: 'NONE' as const };
  const docs = await db('seller_documents').where({ seller_profile_id: p.id }).select('doc_type', 'uploaded_at');
  return publicView(p, docs);
}

/**
 * Create or update the structured business details (only while the application is editable).
 * When a GSTIN is present it is verified against the registry (simulated by default) and the
 * returned legal name/status are stored so a reviewer can compare them against the declared name.
 */
export async function saveBusinessDetails(userId: number, d: BusinessDetails, trx?: Knex.Transaction) {
  const run = async (t: Knex.Transaction) => {
    const existing = await findByUser(userId, t);
    if (existing && !EDITABLE.includes(existing.status)) {
      throw ApiError.badRequest('NOT_EDITABLE', 'This seller application can no longer be edited');
    }

    let gstFields: Record<string, unknown> = { gstin: null, gst_legal_name: null, gst_trade_name: null, gst_status: null, gst_state_code: null, gst_verified_at: null };
    if (d.gstin) {
      const v = await gstProvider.verify(d.gstin);
      if (!v.valid) throw ApiError.badRequest('GSTIN_INVALID', v.reason ?? 'GSTIN could not be verified');
      gstFields = {
        gstin: v.gstin,
        gst_legal_name: v.legalName ?? null,
        gst_trade_name: v.tradeName ?? null,
        gst_status: v.status ?? null,
        gst_state_code: v.stateCode ?? null,
        gst_verified_at: new Date(),
      };
    }

    const row = {
      display_name: d.displayName,
      legal_name: d.legalName,
      business_type: d.businessType,
      ...gstFields,
      pan_masked: `${d.pan.slice(0, 5)}••••${d.pan.slice(-1)}`,
      pan_enc: encryptField(d.pan),
      address_line1: d.addressLine1,
      address_line2: d.addressLine2 ?? null,
      city: d.city,
      state: d.state,
      postal_code: d.postalCode,
      country: d.country,
      contact_email: d.contactEmail,
      contact_phone: d.contactPhone,
      // Re-entering details after a rejection returns the application to DRAFT.
      status: 'DRAFT',
    };

    let profileId: number;
    if (existing) {
      await t('seller_profiles').where({ id: existing.id }).update(row);
      profileId = existing.id;
    } else {
      profileId = await t('seller_profiles').insert({ public_id: publicId(), user_id: userId, ...row }).then((r) => r[0] as number);
    }
    await writeAudit({ actorUserId: userId, action: 'seller.details_saved', entityType: 'seller_profile', entityId: profileId, newValue: { businessType: d.businessType, gstin: d.gstin ?? null } }, t);
    const saved = await t<SellerProfileRow>('seller_profiles').where({ id: profileId }).first();
    return publicView(saved!);
  };
  return trx ? run(trx) : withTransaction(run);
}

export async function addDocument(input: { userId: number; docType: string; buffer: Buffer; declaredMime: string }) {
  const p = await findByUser(input.userId);
  if (!p) throw ApiError.badRequest('NO_PROFILE', 'Save your business details before uploading documents');
  if (!EDITABLE.includes(p.status)) throw ApiError.badRequest('NOT_EDITABLE', 'This application cannot accept documents now');
  if (input.buffer.length > MAX_DOC_BYTES) throw ApiError.badRequest('FILE_TOO_LARGE', 'Document exceeds 20 MB');
  const sniffed = sniffMime(input.buffer);
  if (!sniffed || !ALLOWED_DOC_MIME.has(sniffed)) throw ApiError.badRequest('UPLOAD_REJECTED', 'Unsupported or mismatched file type');

  const sha256 = createHash('sha256').update(input.buffer).digest('hex');
  const fileId = publicId();
  const storageKey = `seller/${p.id}/${input.docType}/${fileId}`;
  await storage.put(storageKey, input.buffer);
  const scanStatus = 'CLEAN'; // real ClamAV would run before the file is visible

  await withTransaction(async (trx) => {
    await trx('files').insert({ storage_key: storageKey, owner_id: input.userId, purpose: 'seller', mime: sniffed, size: input.buffer.length, sha256, scan_status: scanStatus, is_public: false });
    // One current document per type: replace any prior upload of the same type.
    await trx('seller_documents').where({ seller_profile_id: p.id, doc_type: input.docType }).del();
    await trx('seller_documents').insert({ seller_profile_id: p.id, doc_type: input.docType, storage_key: storageKey, mime: sniffed, size: input.buffer.length, sha256, scan_status: scanStatus });
    await writeAudit({ actorUserId: input.userId, action: 'seller.document_added', entityType: 'seller_profile', entityId: p.id, newValue: { docType: input.docType, mime: sniffed } }, trx);
  });
  return { stored: true, docType: input.docType, mime: sniffed, size: input.buffer.length };
}

export async function submit(userId: number) {
  const p = await findByUser(userId);
  if (!p) throw ApiError.badRequest('NO_PROFILE', 'Save your business details first');
  if (!EDITABLE.includes(p.status)) throw ApiError.badRequest('NOT_SUBMITTABLE', 'This application cannot be submitted now');
  if (p.business_type !== 'INDIVIDUAL' && !p.gstin) throw ApiError.badRequest('GSTIN_REQUIRED', 'A GSTIN is required for registered businesses');

  const docs = (await db('seller_documents').where({ seller_profile_id: p.id }).pluck('doc_type')) as string[];
  const missing = REQUIRED_DOCS.filter((d) => !docs.includes(d));
  if (missing.length) throw ApiError.badRequest('DOCS_REQUIRED', `Upload required documents: ${missing.join(', ')}`);

  await withTransaction(async (trx) => {
    await trx('seller_profiles').where({ id: p.id }).update({ status: 'PENDING_REVIEW', submitted_at: new Date(), decision_reason: null });
    await writeAudit({ actorUserId: userId, action: 'seller.submitted', entityType: 'seller_profile', entityId: p.id }, trx);
  });
  return { status: 'PENDING_REVIEW' };
}

// ---- Admin review ----

export async function adminList(status?: string) {
  const q = db('seller_profiles as sp')
    .join('users as u', 'u.id', 'sp.user_id')
    .select('sp.public_id as id', 'sp.display_name as displayName', 'sp.legal_name as legalName', 'sp.business_type as businessType', 'sp.gstin', 'sp.gst_legal_name as gstLegalName', 'sp.status', 'sp.submitted_at as submittedAt', 'u.email', 'u.public_id as userId')
    .orderBy('sp.submitted_at', 'desc')
    .limit(200);
  if (status) q.where('sp.status', status);
  return q;
}

export async function adminGet(profilePid: string) {
  const p = await db<SellerProfileRow>('seller_profiles').where({ public_id: profilePid }).first();
  if (!p) throw ApiError.notFound('Seller application not found');
  const docs = await db('seller_documents').where({ seller_profile_id: p.id }).select('doc_type', 'uploaded_at', 'mime', 'size');
  return { ...publicView(p, docs) };
}

export async function adminReview(reviewerId: number, profilePid: string, decision: 'APPROVED' | 'REJECTED' | 'RESUBMIT_REQUESTED', reason: string) {
  if (!reason || reason.trim().length < 3) throw ApiError.badRequest('REASON_REQUIRED', 'A decision reason is required');
  const p = await db<SellerProfileRow>('seller_profiles').where({ public_id: profilePid }).first();
  if (!p) throw ApiError.notFound('Seller application not found');
  if (p.status !== 'PENDING_REVIEW') throw ApiError.badRequest('NOT_REVIEWABLE', 'This application is not awaiting review');

  await withTransaction(async (trx) => {
    await trx('seller_profiles').where({ id: p.id }).update({ status: decision, reviewed_by: reviewerId, reviewed_at: new Date(), decision_reason: reason });
    await writeAudit({ actorUserId: reviewerId, permission: 'verification:review', action: `seller.${decision.toLowerCase()}`, entityType: 'seller_profile', entityId: p.id, newValue: { decision }, reason }, trx);
    if (decision === 'APPROVED') {
      const roleId = await roleRepository.roleIdByName('SELLER', trx);
      if (roleId) await roleRepository.grant(p.user_id, roleId, reviewerId, trx);
      // A verified seller is at least identity-trusted; keep the trust level in step.
      await recomputeTrustLevel(p.user_id, reviewerId, 'seller verification approved', trx);
      await notify(p.user_id, 'SELLER_APPROVED', 'You are now a verified seller', 'Your business has been verified. You can now create listings and auctions.', { profileId: p.public_id }, trx);
    } else {
      await notify(p.user_id, `SELLER_${decision}`, 'Update on your seller application', reason, { profileId: p.public_id }, trx);
    }
  });
  return { status: decision };
}
