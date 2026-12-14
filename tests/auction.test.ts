import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db, closeDatabaseConnection } from '../src/config/database';
import { closeRedisConnection } from '../src/config/redis';
import { closeBullMQ } from '../src/config/bullmq';
import { publicId } from '../src/utils/ids';
import * as catalog from '../src/services/catalog.service';
import * as auctions from '../src/services/auction.service';
import { startAuction, closeAuction } from '../src/jobs/auction.jobs';

let sellerId: number;
let adminId: number;

beforeAll(async () => {
  await db('system_settings').insert({ key: 'auction.high_value_threshold_minor', value: JSON.stringify(10000000) }).onConflict('key').merge();
  await db('system_settings').insert({ key: 'deposit.default_percent', value: JSON.stringify(5) }).onConflict('key').merge();
  await db('categories').insert({ slug: 'test-cat', name: 'Test' }).onConflict('slug').ignore();
  sellerId = await db('users').insert({ public_id: publicId(), email: `s${Date.now()}@ex.com`, status: 'ACTIVE', trust_level: 2, email_verified_at: new Date(), phone_verified_at: new Date() }).then((r) => r[0] as number);
  adminId = await db('users').insert({ public_id: publicId(), email: `a${Date.now()}@ex.com`, status: 'ACTIVE' }).then((r) => r[0] as number);
});
afterAll(async () => {
  await closeBullMQ();
  await closeDatabaseConnection();
  await closeRedisConnection();
});

describe('catalog + auction lifecycle', () => {
  let productId: string;
  let auctionId: string;

  it('creates a product, approves the listing, and blocks an auction until approved', async () => {
    const p = await catalog.createProduct(sellerId, { title: 'Test Camera body', description: 'A test camera listing.', condition: 'USED', estimatedValueMinor: 5_000_000, currency: 'INR' });
    productId = p.id;
    await expect(
      auctions.createAuction(sellerId, { productId, startPriceMinor: 100_000, startAt: new Date(Date.now() + 1000).toISOString(), endAt: new Date(Date.now() + 5000).toISOString() }),
    ).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    await catalog.submitProduct(sellerId, productId);
    const r = await catalog.adminReviewListing(adminId, productId, 'APPROVED', 'looks good');
    expect(r.status).toBe('APPROVED');
  });

  it('runs the auction through SCHEDULED -> LIVE -> CLOSED via the job handlers', async () => {
    const a = await auctions.createAuction(sellerId, { productId, startPriceMinor: 100_000, reservePriceMinor: 200_000, startAt: new Date(Date.now() - 2000).toISOString(), endAt: new Date(Date.now() - 1000).toISOString() });
    auctionId = a.id;
    expect(a.isHighValue).toBe(false);
    await auctions.submitAuction(sellerId, auctionId);
    await auctions.adminApproveAuction(adminId, auctionId);
    let row = await db('auctions').where({ public_id: auctionId }).first();
    expect(row.status).toBe('SCHEDULED');

    // start/close times are in the past, so the handlers advance immediately
    await startAuction(row.id);
    row = await db('auctions').where({ public_id: auctionId }).first();
    expect(row.status).toBe('LIVE');
    await closeAuction(row.id);
    row = await db('auctions').where({ public_id: auctionId }).first();
    expect(row.status).toBe('CLOSED');
    expect(row.outcome).toBe('UNSOLD_NO_BIDS');
  });

  it('rejects an invalid state transition', async () => {
    const row = await db('auctions').where({ public_id: auctionId }).first();
    await expect(auctions.adminApproveAuction(adminId, auctionId)).rejects.toMatchObject({ code: 'INVALID_TRANSITION' });
    expect(row.status).toBe('CLOSED');
  });
});
