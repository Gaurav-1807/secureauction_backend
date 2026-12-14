import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db, closeDatabaseConnection } from '../src/config/database';
import { closeRedisConnection } from '../src/config/redis';
import { closeBullMQ } from '../src/config/bullmq';
import { publicId } from '../src/utils/ids';
import { createReview, publicProfile } from '../src/services/reputation.service';
import { notify, list, markRead } from '../src/services/notification.service';

let buyer: number; let seller: number; let sellerPid: string; let orderPid: string;
beforeAll(async () => {
  buyer = await db('users').insert({ public_id: publicId(), email: `rb${Date.now()}@ex.com`, status: 'ACTIVE' }).then((r) => r[0] as number);
  sellerPid = publicId();
  seller = await db('users').insert({ public_id: sellerPid, email: `rs${Date.now()}@ex.com`, status: 'ACTIVE', trust_level: 4 }).then((r) => r[0] as number);
  const catId = await db('categories').insert({ slug: `rc${Date.now()}`, name: 'R' }).then((r) => r[0] as number);
  const productId = await db('products').insert({ public_id: publicId(), seller_id: seller, category_id: catId, status: 'APPROVED' }).then((r) => r[0] as number);
  const versionId = await db('listing_versions').insert({ product_id: productId, version_no: 1, title: 'R', description: 'x', condition: 'USED', estimated_value_minor: 100, currency: 'INR', review_status: 'APPROVED' }).then((r) => r[0] as number);
  const auctionId = await db('auctions').insert({ public_id: publicId(), product_id: productId, listing_version_id: versionId, seller_id: seller, status: 'CLOSED', outcome: 'SOLD', currency: 'INR', start_price_minor: 100, current_price_minor: 100, winner_id: buyer, end_at: new Date() }).then((r) => r[0] as number);
  orderPid = publicId();
  await db('orders').insert({ public_id: orderPid, auction_id: auctionId, buyer_id: buyer, seller_id: seller, currency: 'INR', item_price_minor: 100, buyer_fee_minor: 0, seller_fee_minor: 0, total_payable_minor: 100, status: 'COMPLETED', completed_at: new Date() });
});
afterAll(async () => { await closeBullMQ(); await closeDatabaseConnection(); await closeRedisConnection(); });

describe('reputation & notifications', () => {
  it('lets a buyer review a completed order and updates the seller profile', async () => {
    await createReview(buyer, orderPid, { rating: 5, comment: 'Great seller' });
    const profile = await publicProfile(sellerPid);
    expect(profile.avgRating).toBe(5);
    expect(profile.reviewCount).toBe(1);
    expect(profile.completedOrders).toBe(1);
  });
  it('rejects a duplicate review', async () => {
    await expect(createReview(buyer, orderPid, { rating: 3 })).rejects.toMatchObject({ code: 'ALREADY_REVIEWED' });
  });
  it('delivers and reads a notification', async () => {
    await notify(buyer, 'test', 'Hello', 'A test notification');
    const { items } = await list(buyer);
    expect(items.length).toBeGreaterThan(0);
    const r = await markRead(buyer, items[0]!.id);
    expect(r.ok).toBe(true);
  });
});
