import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db, closeDatabaseConnection } from '../src/config/database';
import { closeRedisConnection } from '../src/config/redis';
import { closeBullMQ } from '../src/config/bullmq';
import { publicId } from '../src/utils/ids';
import { topUp } from '../src/services/wallet.service';
import { payOrder } from '../src/services/order.service';
import { getBalance, userAvailable } from '../src/services/ledger.service';
import { openDispute, adminResolve } from '../src/services/dispute.service';
import { checkLedger } from '../src/services/reconciliation.service';

let buyer: number; let seller: number; let admin: number;

async function paidOrder(itemPrice: number): Promise<string> {
  const catId = await db('categories').insert({ slug: `dc${Date.now()}${Math.random()}`, name: 'D' }).then((r) => r[0] as number);
  const productId = await db('products').insert({ public_id: publicId(), seller_id: seller, category_id: catId, status: 'APPROVED' }).then((r) => r[0] as number);
  const versionId = await db('listing_versions').insert({ product_id: productId, version_no: 1, title: 'D', description: 'x', condition: 'USED', estimated_value_minor: itemPrice, currency: 'INR', review_status: 'APPROVED' }).then((r) => r[0] as number);
  const auctionId = await db('auctions').insert({ public_id: publicId(), product_id: productId, listing_version_id: versionId, seller_id: seller, status: 'CLOSED', outcome: 'SOLD', currency: 'INR', start_price_minor: itemPrice, current_price_minor: itemPrice, winner_id: buyer, end_at: new Date() }).then((r) => r[0] as number);
  const pid = publicId();
  await db('orders').insert({ public_id: pid, auction_id: auctionId, buyer_id: buyer, seller_id: seller, currency: 'INR', item_price_minor: itemPrice, buyer_fee_minor: 0, seller_fee_minor: Math.round(itemPrice * 0.05), total_payable_minor: itemPrice, status: 'AWAITING_PAYMENT' });
  await payOrder(pid, buyer);
  return pid;
}

beforeAll(async () => {
  buyer = await db('users').insert({ public_id: publicId(), email: `db${Date.now()}@ex.com`, status: 'ACTIVE', trust_level: 2, email_verified_at: new Date(), phone_verified_at: new Date() }).then((r) => r[0] as number);
  seller = await db('users').insert({ public_id: publicId(), email: `ds${Date.now()}@ex.com`, status: 'ACTIVE', trust_level: 4 }).then((r) => r[0] as number);
  admin = await db('users').insert({ public_id: publicId(), email: `da${Date.now()}@ex.com`, status: 'ACTIVE' }).then((r) => r[0] as number);
  await topUp(buyer, 50_000_000);
});
afterAll(async () => { await closeBullMQ(); await closeDatabaseConnection(); await closeRedisConnection(); });

describe('disputes', () => {
  it('full refund returns the item price to the buyer, ledger balanced', async () => {
    const order = await paidOrder(2_000_000);
    const before = await getBalance(undefined, userAvailable(buyer), db);
    const d = await openDispute(buyer, order, { reason: 'NOT_AS_DESCRIBED', description: 'The item is not as described at all.' });
    expect(d.status).toBe('AWAITING_SELLER');
    await adminResolve(admin, d.id, 'REFUND_FULL', { reason: 'buyer evidence is convincing' });
    expect(await getBalance(undefined, userAvailable(buyer), db)).toBe(before + 2_000_000);
    expect((await checkLedger()).balanced).toBe(true);
  });

  it('partial refund splits escrow between buyer and seller, ledger balanced', async () => {
    const order = await paidOrder(2_000_000);
    const bBefore = await getBalance(undefined, userAvailable(buyer), db);
    const sBefore = await getBalance(undefined, userAvailable(seller), db);
    const d = await openDispute(buyer, order, { reason: 'DAMAGED', description: 'Arrived with a small dent, want partial.' });
    await adminResolve(admin, d.id, 'REFUND_PARTIAL', { amountMinor: 500_000, reason: 'minor damage, 25% back' });
    expect(await getBalance(undefined, userAvailable(buyer), db)).toBe(bBefore + 500_000);
    // seller gets (2,000,000 - 500,000) minus 5% fee on 1,500,000 = 1,425,000
    expect(await getBalance(undefined, userAvailable(seller), db)).toBe(sBefore + 1_425_000);
    expect((await checkLedger()).balanced).toBe(true);
  });

  it('release to seller pays the seller net of fee, ledger balanced', async () => {
    const order = await paidOrder(1_000_000);
    const sBefore = await getBalance(undefined, userAvailable(seller), db);
    const d = await openDispute(buyer, order, { reason: 'OTHER', description: 'Changed my mind, but seller is fine.' });
    await adminResolve(admin, d.id, 'RELEASE_SELLER', { reason: 'no seller fault' });
    expect(await getBalance(undefined, userAvailable(seller), db)).toBe(sBefore + 950_000); // 1,000,000 - 5%
    expect((await checkLedger()).balanced).toBe(true);
  });
});
