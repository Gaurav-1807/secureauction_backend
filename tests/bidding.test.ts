import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db, withTransaction, closeDatabaseConnection } from '../src/config/database';
import { closeRedisConnection } from '../src/config/redis';
import { closeBullMQ } from '../src/config/bullmq';
import { publicId } from '../src/utils/ids';
import { placeBid } from '../src/services/bidding.service';
import { postJournal, userAvailable, platformExternal } from '../src/services/ledger.service';

const N = 120;
const START = 1_000_000;
let auctionPid: string;
let bidderIds: number[] = [];

beforeAll(async () => {
  // default increment rule + tiers
  let rule = await db('bid_increment_rules').where({ is_default: true }).first();
  if (!rule) {
    const ruleId = await db('bid_increment_rules').insert({ name: 'Default', is_default: true }).then((r) => r[0]);
    await db('bid_increment_tiers').insert([
      { rule_id: ruleId, from_minor: 0, to_minor: 100000, increment_minor: 5000 },
      { rule_id: ruleId, from_minor: 100000, to_minor: 10000000, increment_minor: 50000 },
      { rule_id: ruleId, from_minor: 10000000, to_minor: null, increment_minor: 100000 },
    ]);
    rule = await db('bid_increment_rules').where({ is_default: true }).first();
  }
  const seller = await db('users').insert({ public_id: publicId(), email: `sc${Date.now()}@ex.com`, status: 'ACTIVE', trust_level: 4, email_verified_at: new Date(), phone_verified_at: new Date() }).then((r) => r[0] as number);
  // a fresh category+product+listing not strictly needed; insert auction directly as LIVE
  const catId = await db('categories').insert({ slug: `c${Date.now()}`, name: 'C' }).then((r) => r[0] as number);
  const productId = await db('products').insert({ public_id: publicId(), seller_id: seller, category_id: catId, status: 'APPROVED' }).then((r) => r[0] as number);
  const versionId = await db('listing_versions').insert({ product_id: productId, version_no: 1, title: 'Concurrency Lot', description: 'x', condition: 'USED', estimated_value_minor: 5_000_000, currency: 'INR', review_status: 'APPROVED' }).then((r) => r[0] as number);
  await db('products').where({ id: productId }).update({ approved_version_id: versionId });
  auctionPid = publicId();
  await db('auctions').insert({
    public_id: auctionPid, product_id: productId, listing_version_id: versionId, seller_id: seller, status: 'LIVE',
    currency: 'INR', start_price_minor: START, increment_rule_id: rule.id, start_at: new Date(Date.now() - 60000),
    end_at: new Date(Date.now() + 3600_000), original_end_at: new Date(Date.now() + 3600_000), current_price_minor: START,
    soft_close_window_sec: 0, // disable soft-close so the window doesn't extend during the test
  });
  // N bidders
  const rows = Array.from({ length: N }, (_, i) => ({ public_id: publicId(), email: `b${i}_${Date.now()}@ex.com`, status: 'ACTIVE', trust_level: 1, email_verified_at: new Date(), phone_verified_at: new Date() }));
  await db('users').insert(rows);
  bidderIds = (await db('users').whereIn('email', rows.map((r) => r.email)).pluck('id')) as number[];
  // Fund each bidder's wallet — bidding now blocks the bid amount against wallet balance.
  const FUND = 20_000_000;
  await withTransaction((trx) => postJournal(trx, 'DEPOSIT_IN', [
    { account: platformExternal(), direction: 'DEBIT', amountMinor: FUND * bidderIds.length },
    ...bidderIds.map((id) => ({ account: userAvailable(id), direction: 'CREDIT' as const, amountMinor: FUND })),
  ], { description: 'Test wallet funding' }));
});

afterAll(async () => {
  await closeBullMQ();
  await closeDatabaseConnection();
  await closeRedisConnection();
});

describe('bidding engine — concurrency & integrity', () => {
  it(`serialises ${N} concurrent bids with no lost updates`, async () => {
    const results = await Promise.allSettled(
      bidderIds.map((uid, i) => placeBid(auctionPid, uid, START + (i + 1) * 50_000, undefined, {})),
    );
    // Only BID_TOO_LOW rejections are acceptable (out-of-order arrival vs rising price)
    for (const r of results) {
      if (r.status === 'rejected') expect(r.reason?.code).toBe('BID_TOO_LOW');
    }
    const accepted = results.filter((r) => r.status === 'fulfilled').length;
    expect(accepted).toBeGreaterThan(0);

    const bids = await db('bids as b').join('auctions as a', 'a.id', 'b.auction_id').where('a.public_id', auctionPid).orderBy('b.sequence_no').select('b.sequence_no', 'b.status', 'b.amount_minor', 'b.id');
    // sequence numbers are contiguous 1..K and unique (proves the lock serialised assignment)
    const seqs = bids.map((b) => b.sequence_no);
    expect(seqs).toEqual(Array.from({ length: bids.length }, (_, i) => i + 1));
    // exactly one leader, and the auction points at it with a consistent price
    const leaders = bids.filter((b) => b.status === 'LEADING');
    expect(leaders.length).toBe(1);
    const auction = await db('auctions').where({ public_id: auctionPid }).first();
    expect(auction.current_bid_id).toBe(leaders[0]!.id);
    expect(auction.current_price_minor).toBe(leaders[0]!.amount_minor);
  }, 60000);
});
