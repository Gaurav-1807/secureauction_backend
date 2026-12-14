import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db, withTransaction, closeDatabaseConnection } from '../src/config/database';
import { closeRedisConnection } from '../src/config/redis';
import { closeBullMQ } from '../src/config/bullmq';
import { publicId } from '../src/utils/ids';
import { placeBid } from '../src/services/bidding.service';
import { closeAuction } from '../src/jobs/auction.jobs';
import { postJournal, getBalance, userAvailable, userHeld, orderEscrow, platformExternal } from '../src/services/ledger.service';

let auctionPid: string;
let X: number; let Y: number;
const FUND = 100_000; // ₹1000 each
const START = 40_000;

async function fund(userId: number, amount: number) {
  await withTransaction((trx) => postJournal(trx, 'DEPOSIT_IN', [
    { account: platformExternal(), direction: 'DEBIT', amountMinor: amount },
    { account: userAvailable(userId), direction: 'CREDIT', amountMinor: amount },
  ], { description: 'test funding' }));
}
const avail = (u: number) => getBalance(undefined, userAvailable(u), db);
const held = (u: number) => getBalance(undefined, userHeld(u), db);

beforeAll(async () => {
  let rule = await db('bid_increment_rules').where({ is_default: true }).first();
  if (!rule) {
    const ruleId = await db('bid_increment_rules').insert({ name: 'D', is_default: true }).then((r) => r[0]);
    await db('bid_increment_tiers').insert([{ rule_id: ruleId, from_minor: 0, to_minor: 100000, increment_minor: 5000 }, { rule_id: ruleId, from_minor: 100000, to_minor: null, increment_minor: 50000 }]);
    rule = await db('bid_increment_rules').where({ is_default: true }).first();
  }
  const seller = await db('users').insert({ public_id: publicId(), email: `ws${Date.now()}@ex.com`, status: 'ACTIVE', trust_level: 4 }).then((r) => r[0] as number);
  const catId = await db('categories').insert({ slug: `wc${Date.now()}`, name: 'C' }).then((r) => r[0] as number);
  const productId = await db('products').insert({ public_id: publicId(), seller_id: seller, category_id: catId, status: 'APPROVED' }).then((r) => r[0] as number);
  const versionId = await db('listing_versions').insert({ product_id: productId, version_no: 1, title: 'Wallet Lot', description: 'x', condition: 'USED', estimated_value_minor: 500000, currency: 'INR', review_status: 'APPROVED' }).then((r) => r[0] as number);
  await db('products').where({ id: productId }).update({ approved_version_id: versionId });
  auctionPid = publicId();
  await db('auctions').insert({
    public_id: auctionPid, product_id: productId, listing_version_id: versionId, seller_id: seller, status: 'LIVE',
    currency: 'INR', start_price_minor: START, increment_rule_id: rule.id, start_at: new Date(Date.now() - 60000),
    end_at: new Date(Date.now() + 3600_000), original_end_at: new Date(Date.now() + 3600_000), current_price_minor: START, soft_close_window_sec: 0,
  });
  X = await db('users').insert({ public_id: publicId(), email: `wx${Date.now()}@ex.com`, status: 'ACTIVE', trust_level: 1, email_verified_at: new Date(), phone_verified_at: new Date() }).then((r) => r[0] as number);
  Y = await db('users').insert({ public_id: publicId(), email: `wy${Date.now()}@ex.com`, status: 'ACTIVE', trust_level: 1, email_verified_at: new Date(), phone_verified_at: new Date() }).then((r) => r[0] as number);
  await fund(X, FUND); await fund(Y, FUND);
});

afterAll(async () => { await closeBullMQ(); await closeDatabaseConnection(); await closeRedisConnection(); });

describe('wallet-gated bidding (Groww-style block & settle)', () => {
  it('blocks the bid amount from the wallet when you lead', async () => {
    await placeBid(auctionPid, X, 50_000, undefined, {});
    expect(await held(X)).toBe(50_000);
    expect(await avail(X)).toBe(FUND - 50_000);
  });

  it('releases the block when you are outbid, and blocks the new leader', async () => {
    await placeBid(auctionPid, Y, 70_000, undefined, {});
    expect(await held(X)).toBe(0);
    expect(await avail(X)).toBe(FUND); // fully refunded
    expect(await held(Y)).toBe(70_000);
    expect(await avail(Y)).toBe(FUND - 70_000);
  });

  it('rejects a bid larger than the wallet balance', async () => {
    await expect(placeBid(auctionPid, X, 200_000, undefined, {})).rejects.toMatchObject({ code: 'INSUFFICIENT_FUNDS' });
  });

  it('settles the winning bid into escrow on close and refunds the excess block', async () => {
    const a = await db('auctions').where({ public_id: auctionPid }).first();
    await db('auctions').where({ id: a.id }).update({ end_at: new Date(Date.now() - 1000) });
    await closeAuction(a.id);
    const order = await db('orders').where({ auction_id: a.id }).first();
    const itemPrice = Number(order.item_price_minor);
    expect(order.status).toBe('PAID_HELD');
    expect(await getBalance(undefined, orderEscrow(order.id), db)).toBe(itemPrice);
    expect(await held(Y)).toBe(0);
    expect(await avail(Y)).toBe(FUND - itemPrice); // 70k block: itemPrice to escrow, rest refunded
  });

  it('keeps the global ledger balanced (Σ = 0)', async () => {
    const [{ s }] = await db('ledger_accounts').whereIn('kind', ['AVAILABLE', 'HELD', 'ESCROW', 'FEES', 'EXTERNAL']).sum('balance_minor as s');
    expect(Number(s)).toBe(0);
  });
});
