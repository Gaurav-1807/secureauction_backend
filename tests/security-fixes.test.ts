import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db, withTransaction, closeDatabaseConnection } from '../src/config/database';
import { closeRedisConnection } from '../src/config/redis';
import { closeBullMQ } from '../src/config/bullmq';
import { publicId } from '../src/utils/ids';
import { topUp } from '../src/services/wallet.service';
import { payOrder, refundOrder } from '../src/services/order.service';
import { postJournal, getBalance, userAvailable, userHeld, orderEscrow, platformExternal, platformFees } from '../src/services/ledger.service';
import { openDispute, adminResolve } from '../src/services/dispute.service';
import { decideDefault } from '../src/services/fulfilment.service';
import { checkLedger } from '../src/services/reconciliation.service';

let buyer: number; let seller: number; let admin: number;

async function orderRow(itemPrice: number, buyerFee = 0, status = 'AWAITING_PAYMENT'): Promise<{ pid: string; id: number; auctionId: number }> {
  const catId = await db('categories').insert({ slug: `sf${Date.now()}${Math.random()}`, name: 'S' }).then((r) => r[0] as number);
  const productId = await db('products').insert({ public_id: publicId(), seller_id: seller, category_id: catId, status: 'APPROVED' }).then((r) => r[0] as number);
  const versionId = await db('listing_versions').insert({ product_id: productId, version_no: 1, title: 'S', description: 'x', condition: 'USED', estimated_value_minor: itemPrice, currency: 'INR', review_status: 'APPROVED' }).then((r) => r[0] as number);
  const auctionId = await db('auctions').insert({ public_id: publicId(), product_id: productId, listing_version_id: versionId, seller_id: seller, status: 'CLOSED', outcome: 'SOLD', currency: 'INR', start_price_minor: itemPrice, current_price_minor: itemPrice, winner_id: buyer, is_high_value: true, deposit_required_minor: 100000, end_at: new Date() }).then((r) => r[0] as number);
  const pid = publicId();
  const id = await db('orders').insert({ public_id: pid, auction_id: auctionId, buyer_id: buyer, seller_id: seller, currency: 'INR', item_price_minor: itemPrice, buyer_fee_minor: buyerFee, seller_fee_minor: Math.round(itemPrice * 0.05), total_payable_minor: itemPrice + buyerFee, status }).then((r) => r[0] as number);
  return { pid, id, auctionId };
}

beforeAll(async () => {
  buyer = await db('users').insert({ public_id: publicId(), email: `sfb${Date.now()}@ex.com`, status: 'ACTIVE', trust_level: 2, email_verified_at: new Date(), phone_verified_at: new Date() }).then((r) => r[0] as number);
  seller = await db('users').insert({ public_id: publicId(), email: `sfs${Date.now()}@ex.com`, status: 'ACTIVE', trust_level: 4 }).then((r) => r[0] as number);
  admin = await db('users').insert({ public_id: publicId(), email: `sfa${Date.now()}@ex.com`, status: 'ACTIVE' }).then((r) => r[0] as number);
  await topUp(buyer, 100_000_000);
});
afterAll(async () => { await closeBullMQ(); await closeDatabaseConnection(); await closeRedisConnection(); });

describe('security & correctness fixes', () => {
  it('ledger invariant blocks a debit that would make a value account negative', async () => {
    await expect(
      withTransaction((trx) => postJournal(trx, 'TEST_OVERDRAW', [
        { account: userAvailable(seller), direction: 'DEBIT', amountMinor: 1 }, // seller has 0 available
        { account: platformExternal(), direction: 'CREDIT', amountMinor: 1 },
      ])),
    ).rejects.toMatchObject({ code: 'LEDGER_INSUFFICIENT' });
  });

  it('a resolved dispute cannot be resolved again (no double payout), escrow never negative', async () => {
    const { pid, id } = await orderRow(2_000_000);
    await payOrder(pid, buyer);
    const d = await openDispute(buyer, pid, { reason: 'NOT_AS_DESCRIBED', description: 'Item is wrong, refund please.' });
    await adminResolve(admin, d.id, 'REFUND_FULL', { reason: 'buyer is right' });
    await expect(adminResolve(admin, d.id, 'REFUND_FULL', { reason: 'again' })).rejects.toMatchObject({ code: 'ALREADY_RESOLVED' });
    expect(await getBalance(undefined, orderEscrow(id), db)).toBe(0);
    const recon = await checkLedger();
    expect(recon.balanced).toBe(true);
    expect(recon.negativeAccounts.length).toBe(0);
  });

  it('a disputed order cannot be drained by the direct refund route', async () => {
    const { pid } = await orderRow(1_000_000);
    await payOrder(pid, buyer);
    await openDispute(buyer, pid, { reason: 'DAMAGED', description: 'Arrived damaged, opening a dispute.' });
    await expect(refundOrder(pid, 'direct')).rejects.toMatchObject({ code: 'NOT_REFUNDABLE' });
  });

  it('deposit forfeiture on default moves held funds to platform fees', async () => {
    const { pid, id, auctionId } = await orderRow(1_000_000, 0, 'DEFAULT_REVIEW');
    // simulate the buyer's active deposit hold (available -> held) for this auction
    const deposit = 100_000;
    await withTransaction((trx) => postJournal(trx, 'HOLD', [
      { account: userAvailable(buyer), direction: 'DEBIT', amountMinor: deposit },
      { account: userHeld(buyer), direction: 'CREDIT', amountMinor: deposit },
    ]));
    await db('holds').insert({ public_id: publicId(), user_id: buyer, purpose: 'DEPOSIT', amount_minor: deposit, currency: 'INR', status: 'ACTIVE', auction_id: auctionId });
    await db('default_reviews').insert({ order_id: id, buyer_id: buyer, claimed_reason: 'x', status: 'OPEN' });
    const heldBefore = await getBalance(undefined, userHeld(buyer), db);
    const feesBefore = await getBalance(undefined, platformFees(), db);
    await decideDefault(admin, pid, 'DEPOSIT_FORFEITED', 'no valid reason to default');
    expect(await getBalance(undefined, userHeld(buyer), db)).toBe(heldBefore - deposit);
    expect(await getBalance(undefined, platformFees(), db)).toBe(feesBefore + deposit);
    const hold = await db('holds').where({ auction_id: auctionId, purpose: 'DEPOSIT' }).first();
    expect(hold.status).toBe('FORFEITED');
    expect((await checkLedger()).balanced).toBe(true);
  });

  it('a full refund returns the buyer fee too', async () => {
    const { pid } = await orderRow(1_000_000, 50_000); // 50,000 buyer fee
    const before = await getBalance(undefined, userAvailable(buyer), db);
    await payOrder(pid, buyer); // debits 1,050,000; escrow 1,000,000; fees +50,000
    await refundOrder(pid, 'changed mind');
    expect(await getBalance(undefined, userAvailable(buyer), db)).toBe(before); // fully whole
    expect((await checkLedger()).balanced).toBe(true);
  });
});
