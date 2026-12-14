import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db, closeDatabaseConnection } from '../src/config/database';
import { closeRedisConnection } from '../src/config/redis';
import { publicId } from '../src/utils/ids';
import * as verification from '../src/services/verification.service';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

let buyerId: number;
let adminId: number;

beforeAll(async () => {
  // settings
  await db('system_settings')
    .insert({ key: 'trust.capabilities', value: JSON.stringify({ L1: ['BID_STANDARD'], L2: ['BID_HIGH_VALUE', 'SELL_STANDARD'] }) })
    .onConflict('key')
    .merge();
  // a buyer with email + phone already verified so IDENTITY approval lifts to L2
  buyerId = await db('users')
    .insert({
      public_id: publicId(), email: `v${Date.now()}@example.com`, status: 'ACTIVE',
      email_verified_at: new Date(), phone_verified_at: new Date(), trust_level: 1,
    })
    .then((r) => r[0] as number);
  adminId = await db('users')
    .insert({ public_id: publicId(), email: `admin${Date.now()}@example.com`, status: 'ACTIVE' })
    .then((r) => r[0] as number);
});

afterAll(async () => {
  await closeDatabaseConnection();
  await closeRedisConnection();
});

describe('verification & trust', () => {
  let requestPid: string;

  it('creates a request, accepts a document, and submits', async () => {
    const r = await verification.createRequest(buyerId, 'IDENTITY');
    requestPid = r.id;
    expect(r.status).toBe('DRAFT');

    const doc = await verification.addDocument({
      userId: buyerId, requestPid, docType: 'PAN', buffer: PNG, declaredMime: 'image/png', numberPlain: 'ABCDE1234F',
    });
    expect(doc.mime).toBe('image/png');

    const sub = await verification.submit(buyerId, requestPid);
    expect(sub.status).toBe('SUBMITTED');
  });

  it('rejects a document whose bytes are not a real image/pdf', async () => {
    const r = await verification.createRequest(buyerId, 'ADDRESS');
    await expect(
      verification.addDocument({ userId: buyerId, requestPid: r.id, docType: 'UTILITY', buffer: Buffer.from('not a real file'), declaredMime: 'image/png' }),
    ).rejects.toMatchObject({ code: 'UPLOAD_REJECTED' });
  });

  it('raises the trust level when an admin approves', async () => {
    const before = await verification.myStatus(buyerId);
    expect(before.trustLevel).toBe(1);

    await verification.adminReview(adminId, requestPid, 'APPROVED', 'documents verified');

    const after = await verification.myStatus(buyerId);
    expect(after.trustLevel).toBe(2);
    expect(after.capabilities).toContain('BID_HIGH_VALUE');
  });

  it('requires a reason to review', async () => {
    const r = await verification.createRequest(buyerId, 'BUSINESS');
    await verification.addDocument({ userId: buyerId, requestPid: r.id, docType: 'REG', buffer: PNG, declaredMime: 'image/png' });
    await verification.submit(buyerId, r.id);
    await expect(verification.adminReview(adminId, r.id, 'APPROVED', '')).rejects.toMatchObject({ code: 'REASON_REQUIRED' });
  });
});
