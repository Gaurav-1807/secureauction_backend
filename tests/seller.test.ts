import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db, closeDatabaseConnection } from '../src/config/database';
import { closeRedisConnection } from '../src/config/redis';
import { publicId } from '../src/utils/ids';
import * as seller from '../src/services/seller.service';
import { isStructurallyValidGstin, gstinCheckDigit } from '../src/services/providers/gst';
import type { BusinessDetails } from '../src/validators/seller.validators';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

// A structurally valid GSTIN (checksum-correct) with PAN ABCDE1234F embedded.
const VALID_GSTIN = `27ABCDE1234F1Z${gstinCheckDigit('27ABCDE1234F1Z')}`;

const details: BusinessDetails = {
  displayName: 'Test Store', legalName: 'Test Store Private Limited', businessType: 'PRIVATE_LIMITED',
  gstin: VALID_GSTIN, pan: 'ABCDE1234F', addressLine1: '1 Test Road', city: 'Pune', state: 'Maharashtra',
  postalCode: '411001', country: 'IN', contactEmail: 'ops@test.example.com', contactPhone: '+919812345678',
};

let userId: number;
let adminId: number;

beforeAll(async () => {
  await db('roles').insert({ name: 'SELLER' }).onConflict('name').ignore();
  userId = await db('users').insert({ public_id: publicId(), email: `sel${Date.now()}@example.com`, status: 'ACTIVE', email_verified_at: new Date(), phone_verified_at: new Date(), trust_level: 1 }).then((r) => r[0] as number);
  adminId = await db('users').insert({ public_id: publicId(), email: `adm${Date.now()}@example.com`, status: 'ACTIVE' }).then((r) => r[0] as number);
});

afterAll(async () => {
  await closeDatabaseConnection();
  await closeRedisConnection();
});

describe('seller onboarding', () => {
  it('validates GSTIN format + checksum', () => {
    expect(isStructurallyValidGstin(VALID_GSTIN)).toBe(true);
    expect(isStructurallyValidGstin('27ABCDE1234F1Z9')).toBe(false); // wrong checksum
    expect(isStructurallyValidGstin('NOTAGSTIN')).toBe(false);
  });

  it('saves business details, verifies the GSTIN, and encrypts the PAN', async () => {
    const p = await seller.saveBusinessDetails(userId, details);
    expect(p.status).toBe('DRAFT');
    expect(p.gstVerified).toBe(true);
    expect(p.gstLegalName).toBeTruthy();
    expect(p.panMasked).toBe('ABCDE••••F');
    const row = await db('seller_profiles').where({ user_id: userId }).first();
    expect(row.pan_enc).toBeTruthy();
    expect(row.pan_enc).not.toContain('ABCDE1234F'); // stored encrypted, not plain
  });

  it('rejects an invalid GSTIN', async () => {
    await expect(seller.saveBusinessDetails(userId, { ...details, gstin: '27ABCDE1234F1Z9' }))
      .rejects.toMatchObject({ code: 'GSTIN_INVALID' });
  });

  it('refuses to submit before required documents are uploaded', async () => {
    await expect(seller.submit(userId)).rejects.toMatchObject({ code: 'DOCS_REQUIRED' });
  });

  it('submits once GST certificate and PAN are uploaded', async () => {
    await seller.addDocument({ userId, docType: 'GST_CERTIFICATE', buffer: PNG, declaredMime: 'image/png' });
    await seller.addDocument({ userId, docType: 'PAN_CARD', buffer: PNG, declaredMime: 'image/png' });
    const r = await seller.submit(userId);
    expect(r.status).toBe('PENDING_REVIEW');
  });

  it('admin approval grants the SELLER role and opens the gate', async () => {
    expect(await seller.isApprovedSeller(userId)).toBe(false);
    const profile = await db('seller_profiles').where({ user_id: userId }).first();
    const r = await seller.adminReview(adminId, profile.public_id, 'APPROVED', 'business verified');
    expect(r.status).toBe('APPROVED');
    expect(await seller.isApprovedSeller(userId)).toBe(true);
    const roleName = await db('user_roles as ur').join('roles as r', 'r.id', 'ur.role_id').where({ 'ur.user_id': userId, 'r.name': 'SELLER' }).first();
    expect(roleName).toBeTruthy();
  });
});
