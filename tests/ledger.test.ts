import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db, withTransaction, closeDatabaseConnection } from '../src/config/database';
import { closeRedisConnection } from '../src/config/redis';
import { closeBullMQ } from '../src/config/bullmq';
import { publicId } from '../src/utils/ids';
import { postJournal, getBalance, userAvailable, platformExternal } from '../src/services/ledger.service';
import { topUp } from '../src/services/wallet.service';
import { payOrder, releaseToSeller, refundOrder } from '../src/services/order.service';
import { checkLedger } from '../src/services/reconciliation.service';

let buyer: number;
let seller: number;

async function makeOrder(itemPrice: number): Promise<string> {
  const catId = await db('categories').insert({ slug: `lc${Date.now()}${Math.random()}`, name: 'L' }).then((r) => r[0] as number);
  const productId = await db('products').insert({ public_id: publicId(), seller_id: seller, category_id: catId, status: 'APPROVED' }).then((r) => r[0] as number);
  const versionId = await db('listing_versions').insert({ product_id: productId, version_no: 1, title: 'L', description: 'x', condition: 'USED', estimated_value_minor: itemPrice, currency: 'INR', review_status: 'APPROVED' }).then((r) => r[0] as number);
  const auctionId = await db('auctions').insert({ public_id: publicId(), product_id: productId, listing_version_id: versionId, seller_id: seller, status: 'CLOSED', outcome: 'SOLD', currency: 'INR', start_price_minor: itemPrice, current_price_minor: itemPrice, winner_id: buyer, end_at: new Date() }).then((r) => r[0] as number);
  const pid = publicId();
  await db('orders').insert({ public_id: pid, auction_id: auctionId, buyer_id: buyer, seller_id: seller, currency: 'INR', item_price_minor: itemPrice, buyer_fee_minor: 0, seller_fee_minor: Math.round(itemPrice * 0.05), total_payable_minor: itemPrice, status: 'AWAITING_PAYMENT' });
  return pid;
}

beforeAll(async () => {
  buyer = await db('users').insert({ public_id: publicId(), email: `lb${Date.now()}@ex.com`, status: 'ACTIVE', trust_level: 2, email_verified_at: new Date(), phone_verified_at: new Date() }).then((r) => r[0] as number);
  seller = await db('users').insert({ public_id: publicId(), email: `ls${Date.now()}@ex.com`, status: 'ACTIVE', trust_level: 4 }).then((r) => r[0] as number);
});
afterAll(async () => {
  await closeBullMQ();
  await closeDatabaseConnection();
  await closeRedisConnection();
});

describe('ledger & money flow', () => {
  it('rejects an unbalanced journal', async () => {
    await expect(
      withTransaction((trx) => postJournal(trx, 'TEST', [
        { account: platformExternal(), direction: 'DEBIT', amountMinor: 100 },
        { account: userAvailable(buyer), direction: 'CREDIT', amountMinor: 90 },
      ])),
    ).rejects.toMatchObject({ code: 'LEDGER_UNBALANCED' });
  });

  it('top-up credits available and keeps the ledger balanced', async () => {
    await topUp(buyer, 10_000_000);
    expect(await getBalance(undefined, userAvailable(buyer), db)).toBe(10_000_000);
    expect((await checkLedger()).balanced).toBe(true);
  });

  it('pay -> release moves escrow to the seller net of fee, still balanced', async () => {
    const order = await makeOrder(2_000_000); // fee 5% = 100000
    await payOrder(order, buyer);
    await releaseToSeller(order);
    // seller receives item price minus 5% fee
    expect(await getBalance(undefined, userAvailable(seller), db)).toBe(2_000_000 - 100_000);
    const recon = await checkLedger();
    expect(recon.balanced).toBe(true);
    expect(recon.sumBalanceMinor).toBe(0);
  });

  it('refund returns escrow to the buyer, still balanced', async () => {
    const availBefore = await getBalance(undefined, userAvailable(buyer), db);
    const order = await makeOrder(1_000_000);
    await payOrder(order, buyer);
    await refundOrder(order, 'item not as described');
    // buyer paid 1,000,000 then got it fully back
    expect(await getBalance(undefined, userAvailable(buyer), db)).toBe(availBefore);
    expect((await checkLedger()).balanced).toBe(true);
  });
});
