import type { Knex } from 'knex';
import { db, withTransaction } from '../config/database';
import { ApiError } from '../common/problem';
import { publicId } from '../utils/ids';
import { feeMinor } from '../utils/money';
import { postJournal, getBalance, userAvailable, userHeld, orderEscrow, platformFees } from './ledger.service';
import { writeAudit } from './audit.service';
import { scheduleOrderDeadline } from '../jobs/order.jobs';
import { notify } from './notification.service';
import { activeRestrictions } from './restriction.service';
import { writeOutbox, flushOutbox } from './outbox.service';

async function settingTrx<T>(trx: Knex.Transaction, key: string, fallback: T): Promise<T> {
  const row = await trx('system_settings').where({ key }).first();
  if (!row) return fallback;
  const v = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
  return v as T;
}

/**
 * Create the order at auction close (SOLD). Runs inside the close transaction; idempotent on auction_id.
 * The winner's bid funds were blocked (HELD) when they led; here we settle them automatically:
 * the price moves into escrow, the excess block is released, and the order opens already PAID_HELD.
 * If for any reason no block exists, we fall back to the manual AWAITING_PAYMENT flow.
 */
export async function createOrderFromAuction(trx: Knex.Transaction, auction: { id: number; seller_id: number; winner_id: number; current_price_minor: number; currency: string }): Promise<number | null> {
  const existing = await trx('orders').where({ auction_id: auction.id }).first();
  if (existing) return existing.id;
  const sellerBps = await settingTrx<number>(trx, 'fee.seller_bps', 500);
  const buyerBps = await settingTrx<number>(trx, 'fee.buyer_bps', 0);
  const itemPrice = Number(auction.current_price_minor);
  const buyerFee = feeMinor(itemPrice, buyerBps);
  const sellerFee = feeMinor(itemPrice, sellerBps);
  const total = itemPrice + buyerFee;
  const pid = publicId();
  const orderId = await trx('orders').insert({
    public_id: pid, auction_id: auction.id, buyer_id: auction.winner_id, seller_id: auction.seller_id, currency: auction.currency,
    item_price_minor: itemPrice, buyer_fee_minor: buyerFee, seller_fee_minor: sellerFee, total_payable_minor: total,
    status: 'AWAITING_PAYMENT',
  }).then((r) => r[0] as number);
  await trx('order_events').insert({ order_id: orderId, type: 'created', to_status: 'AWAITING_PAYMENT', payload: JSON.stringify({ itemPrice }) });

  const bidHold = await trx('holds').where({ user_id: auction.winner_id, auction_id: auction.id, purpose: 'BID', status: 'ACTIVE' }).first();
  if (bidHold) {
    // Settle the block: HELD → ESCROW (price) + FEES (buyer fee) + refund any excess back to AVAILABLE.
    const held = Number(bidHold.amount_minor);
    const lines: { account: ReturnType<typeof userHeld>; direction: 'DEBIT' | 'CREDIT'; amountMinor: number }[] = [
      { account: userHeld(auction.winner_id), direction: 'DEBIT', amountMinor: held },
      { account: orderEscrow(orderId), direction: 'CREDIT', amountMinor: itemPrice },
    ];
    if (buyerFee > 0) lines.push({ account: platformFees(), direction: 'CREDIT', amountMinor: buyerFee });
    if (held > total) lines.push({ account: userAvailable(auction.winner_id), direction: 'CREDIT', amountMinor: held - total });
    else if (held < total) lines.push({ account: userAvailable(auction.winner_id), direction: 'DEBIT', amountMinor: total - held });
    const journalId = await postJournal(trx, 'PURCHASE_IN', lines, { referenceType: 'order', referenceId: orderId, description: 'Winning bid settled from wallet block', createdBy: auction.winner_id });
    await trx('holds').where({ id: bidHold.id }).update({ status: 'CAPTURED', released_at: new Date() });
    const purchaseHoldId = await trx('holds').insert({ public_id: publicId(), user_id: auction.winner_id, purpose: 'PURCHASE', amount_minor: itemPrice, currency: auction.currency, status: 'ACTIVE', order_id: orderId, auction_id: auction.id, journal_id: journalId }).then((r) => r[0] as number);
    const shipDeadline = new Date(Date.now() + 5 * 86400 * 1000);
    await trx('orders').where({ id: orderId }).update({ status: 'PAID_HELD', purchase_hold_id: purchaseHoldId, shipping_deadline_at: shipDeadline });
    await trx('order_events').insert({ order_id: orderId, type: 'paid', from_status: 'AWAITING_PAYMENT', to_status: 'PAID_HELD', actor_id: auction.winner_id, payload: JSON.stringify({ total, fromWalletBlock: true }) });
    await writeAudit({ actorUserId: auction.winner_id, action: 'order.paid', entityType: 'order', entityId: orderId, newValue: { total, source: 'bid_block' } }, trx);
  } else {
    // Fallback: no block found (e.g. legacy) — require manual payment.
    const deadlines = await settingTrx<{ paymentHours: number }>(trx, 'order.deadlines', { paymentHours: 48 });
    const paymentDeadline = new Date(Date.now() + (deadlines.paymentHours ?? 48) * 3600 * 1000);
    await trx('orders').where({ id: orderId }).update({ payment_deadline_at: paymentDeadline });
    await scheduleOrderDeadline(orderId, 'payment', paymentDeadline);
  }
  return orderId;
}

/**
 * Buy It Now — purchase an auction instantly at its buy_now price, ending it.
 * Wallet-gated and "deduct on win" like a normal close: the buyer's wallet is
 * blocked then settled AVAILABLE→ESCROW (order opens PAID_HELD), every other
 * bidder's block is released, and the auction closes SOLD to the buyer.
 */
export async function buyNow(auctionPid: string, buyerId: number): Promise<{ orderId: string }> {
  const result = await withTransaction(async (trx) => {
    const a = await trx('auctions').where({ public_id: auctionPid }).forUpdate().first();
    if (!a) throw ApiError.notFound('Auction not found');
    if (a.status !== 'LIVE') throw new ApiError(409, 'AUCTION_NOT_LIVE', 'Auction is not live');
    const now = Date.now();
    if (now < new Date(a.start_at).getTime()) throw new ApiError(409, 'AUCTION_NOT_LIVE', 'Auction has not started');
    if (now >= new Date(a.end_at).getTime()) throw new ApiError(409, 'AUCTION_ENDED', 'Auction has ended');
    if (a.seller_id === buyerId) throw ApiError.forbidden('Sellers cannot buy their own auction');
    const buyNowPrice = Number(a.buy_now_price_minor ?? 0);
    if (buyNowPrice <= 0) throw new ApiError(409, 'NO_BUY_NOW', 'Buy Now is not available for this auction');
    // Buy Now stays available only until bidding reaches the buy-now price.
    if (a.bid_count > 0 && Number(a.current_price_minor) >= buyNowPrice) throw new ApiError(409, 'BUY_NOW_UNAVAILABLE', 'Bidding has passed the Buy Now price');

    const buyer = await trx('users').where({ id: buyerId }).first();
    if (!buyer || buyer.status !== 'ACTIVE') throw ApiError.forbidden('Account is not active');
    if ((buyer.trust_level ?? 0) < 1) throw new ApiError(403, 'NOT_ELIGIBLE', 'Verify email and phone before buying');
    if (a.is_high_value && (buyer.trust_level ?? 0) < 2) throw new ApiError(403, 'NOT_ELIGIBLE', 'Identity verification required for high-value purchases');
    if ((await activeRestrictions(buyerId, trx)).includes('NO_BID')) throw new ApiError(403, 'RESTRICTED', 'Purchasing is restricted on your account');

    // Wallet gate: AVAILABLE (plus any block you already hold here) must cover price + buyer fee.
    const buyerBps = await settingTrx<number>(trx, 'fee.buyer_bps', 0);
    const total = buyNowPrice + feeMinor(buyNowPrice, buyerBps);
    const myHold = await trx('holds').where({ user_id: buyerId, auction_id: a.id, purpose: 'BID', status: 'ACTIVE' }).first();
    const availableExcl = (await getBalance(trx, userAvailable(buyerId), db)) + Number(myHold?.amount_minor ?? 0);
    if (availableExcl < total) throw new ApiError(400, 'INSUFFICIENT_FUNDS', 'Add money to your wallet to buy this item');

    // Ensure the buyer holds exactly buy_now_price as a BID block, so createOrderFromAuction settles it.
    if (myHold) {
      const delta = buyNowPrice - Number(myHold.amount_minor);
      if (delta > 0) {
        await postJournal(trx, 'HOLD', [
          { account: userAvailable(buyerId), direction: 'DEBIT', amountMinor: delta },
          { account: userHeld(buyerId), direction: 'CREDIT', amountMinor: delta },
        ], { referenceType: 'auction', referenceId: a.id, description: 'Buy Now block', createdBy: buyerId });
      } else if (delta < 0) {
        await postJournal(trx, 'RELEASE_HOLD', [
          { account: userHeld(buyerId), direction: 'DEBIT', amountMinor: -delta },
          { account: userAvailable(buyerId), direction: 'CREDIT', amountMinor: -delta },
        ], { referenceType: 'auction', referenceId: a.id, description: 'Buy Now block adjust', createdBy: buyerId });
      }
      if (delta !== 0) await trx('holds').where({ id: myHold.id }).update({ amount_minor: buyNowPrice });
    } else {
      const journalId = await postJournal(trx, 'HOLD', [
        { account: userAvailable(buyerId), direction: 'DEBIT', amountMinor: buyNowPrice },
        { account: userHeld(buyerId), direction: 'CREDIT', amountMinor: buyNowPrice },
      ], { referenceType: 'auction', referenceId: a.id, description: 'Buy Now block', createdBy: buyerId });
      await trx('holds').insert({ public_id: publicId(), user_id: buyerId, purpose: 'BID', amount_minor: buyNowPrice, currency: a.currency, status: 'ACTIVE', auction_id: a.id, journal_id: journalId });
    }

    // Close SOLD to the buyer at the buy-now price.
    await trx('auctions').where({ id: a.id }).update({
      status: 'CLOSED', outcome: 'SOLD', closed_at: new Date(), winner_id: buyerId,
      current_price_minor: buyNowPrice, version: a.version + 1,
    });
    await trx('auction_events').insert({ auction_id: a.id, type: 'closed', payload: JSON.stringify({ outcome: 'SOLD', via: 'buy_now' }) });
    const outboxId = await writeOutbox('auction', a.id, 'auction.closed', { auctionId: a.public_id, outcome: 'SOLD', winnerId: buyerId }, trx);

    const orderId = await createOrderFromAuction(trx, { id: a.id, seller_id: a.seller_id, winner_id: buyerId, current_price_minor: buyNowPrice, currency: a.currency });
    if (!orderId) throw new ApiError(500, 'ORDER_FAILED', 'Could not create the order');

    // Release every other still-active block on this auction (the buyer's was captured into escrow above).
    const openHolds = await trx('holds').whereIn('purpose', ['DEPOSIT', 'BID']).where({ auction_id: a.id, status: 'ACTIVE' });
    for (const h of openHolds) {
      await postJournal(trx, 'RELEASE_HOLD', [
        { account: userHeld(h.user_id), direction: 'DEBIT', amountMinor: Number(h.amount_minor) },
        { account: userAvailable(h.user_id), direction: 'CREDIT', amountMinor: Number(h.amount_minor) },
      ], { referenceType: 'auction', referenceId: a.id, description: 'Wallet block released — Buy Now ended auction' });
      await trx('holds').where({ id: h.id }).update({ status: 'RELEASED', released_at: new Date() });
    }

    await notify(buyerId, 'auction.won', 'Purchase confirmed', `You bought this item with Buy Now for ₹${(buyNowPrice / 100).toLocaleString('en-IN')}. It's held safely until you receive it.`, { auctionId: a.public_id }, trx);
    await notify(a.seller_id, 'order.completed', 'Item sold', `Your item sold via Buy Now for ₹${(buyNowPrice / 100).toLocaleString('en-IN')}. Please ship it.`, { auctionId: a.public_id }, trx);
    await writeAudit({ actorUserId: buyerId, action: 'auction.buy_now', entityType: 'auction', entityId: a.id, newValue: { buyNowPrice } }, trx);

    const orderPid = await trx('orders').where({ id: orderId }).first().then((r) => r!.public_id as string);
    return { orderPid, outboxId };
  });

  await flushOutbox([result.outboxId]).catch(() => undefined);
  return { orderId: result.orderPid };
}

async function ownedOrder(orderPid: string, userId: number, side: 'buyer' | 'seller' | 'any' = 'any') {
  const o = await db('orders').where({ public_id: orderPid }).first();
  if (!o) throw ApiError.notFound('Order not found');
  if (side === 'buyer' && o.buyer_id !== userId) throw ApiError.forbidden('Not your order');
  if (side === 'seller' && o.seller_id !== userId) throw ApiError.forbidden('Not your order');
  return o;
}

/** Buyer pays the winning amount into escrow (from available balance). */
export async function payOrder(orderPid: string, buyerId: number) {
  return withTransaction(async (trx) => {
    const o = await trx('orders').where({ public_id: orderPid }).forUpdate().first();
    if (!o) throw ApiError.notFound('Order not found');
    if (o.buyer_id !== buyerId) throw ApiError.forbidden('Not your order');
    if (o.status !== 'AWAITING_PAYMENT') throw ApiError.badRequest('NOT_PAYABLE', 'Order is not awaiting payment');
    const total = Number(o.total_payable_minor);
    const avail = await getBalance(trx, userAvailable(buyerId), db);
    if (avail < total) throw ApiError.badRequest('INSUFFICIENT_FUNDS', 'Top up your wallet to pay for this order');

    const lines = [
      { account: userAvailable(buyerId), direction: 'DEBIT' as const, amountMinor: total },
      { account: orderEscrow(o.id), direction: 'CREDIT' as const, amountMinor: Number(o.item_price_minor) },
    ];
    if (Number(o.buyer_fee_minor) > 0) lines.push({ account: platformFees(), direction: 'CREDIT' as const, amountMinor: Number(o.buyer_fee_minor) });
    const journalId = await postJournal(trx, 'PURCHASE_IN', lines, { referenceType: 'order', referenceId: o.id, description: 'Order payment into escrow', createdBy: buyerId });

    const holdId = await trx('holds').insert({ public_id: publicId(), user_id: buyerId, purpose: 'PURCHASE', amount_minor: Number(o.item_price_minor), currency: o.currency, status: 'ACTIVE', order_id: o.id, journal_id: journalId }).then((r) => r[0] as number);

    // release the bidding deposit hold, if any, back to available
    const depositHold = await trx('holds').where({ user_id: buyerId, auction_id: o.auction_id, purpose: 'DEPOSIT', status: 'ACTIVE' }).first();
    if (depositHold) {
      await postJournal(trx, 'RELEASE_HOLD', [
        { account: userHeld(buyerId), direction: 'DEBIT', amountMinor: Number(depositHold.amount_minor) },
        { account: userAvailable(buyerId), direction: 'CREDIT', amountMinor: Number(depositHold.amount_minor) },
      ], { referenceType: 'order', referenceId: o.id, description: 'Deposit released on payment' });
      await trx('holds').where({ id: depositHold.id }).update({ status: 'RELEASED', released_at: new Date() });
    }

    const shipDeadline = new Date(Date.now() + 5 * 86400 * 1000);
    await trx('orders').where({ id: o.id }).update({ status: 'PAID_HELD', purchase_hold_id: holdId, deposit_hold_id: depositHold?.id ?? null, shipping_deadline_at: shipDeadline, version: o.version + 1 });
    await trx('order_events').insert({ order_id: o.id, type: 'paid', from_status: 'AWAITING_PAYMENT', to_status: 'PAID_HELD', actor_id: buyerId });
    await writeAudit({ actorUserId: buyerId, action: 'order.paid', entityType: 'order', entityId: o.id, newValue: { total } }, trx);
    return { status: 'PAID_HELD', totalPaidMinor: total };
  });
}

/** Release escrow to the seller (net of fee). Phase 6 gates this by inspection; here it is callable from PAID_HELD onward. */
export async function releaseToSeller(orderPid: string, actorId?: number) {
  return withTransaction(async (trx) => {
    const o = await trx('orders').where({ public_id: orderPid }).forUpdate().first();
    if (!o) throw ApiError.notFound('Order not found');
    if (!['PAID_HELD', 'DELIVERED', 'INSPECTION'].includes(o.status)) throw ApiError.badRequest('NOT_RELEASABLE', 'Order cannot be released now');
    const itemPrice = Number(o.item_price_minor);
    const sellerFee = Number(o.seller_fee_minor);
    const lines = [
      { account: orderEscrow(o.id), direction: 'DEBIT' as const, amountMinor: itemPrice },
      { account: userAvailable(o.seller_id), direction: 'CREDIT' as const, amountMinor: itemPrice - sellerFee },
    ];
    if (sellerFee > 0) lines.push({ account: platformFees(), direction: 'CREDIT' as const, amountMinor: sellerFee });
    await postJournal(trx, 'ESCROW_RELEASE', lines, { referenceType: 'order', referenceId: o.id, description: 'Release to seller', createdBy: actorId });
    if (o.purchase_hold_id) await trx('holds').where({ id: o.purchase_hold_id }).update({ status: 'CAPTURED', released_at: new Date() });
    await trx('orders').where({ id: o.id }).update({ status: 'COMPLETED', completed_at: new Date(), version: o.version + 1 });
    await trx('invoices').insert({ order_id: o.id, number: `INV-${o.id}-${Date.now().toString(36).toUpperCase()}`, issued_to_user_id: o.buyer_id, amounts: JSON.stringify({ itemPriceMinor: itemPrice, sellerFeeMinor: sellerFee, netToSellerMinor: itemPrice - sellerFee }) }).onConflict('number').ignore();
    await trx('order_events').insert({ order_id: o.id, type: 'released', to_status: 'COMPLETED', actor_id: actorId ?? null });
    await notify(o.seller_id, 'order.completed', 'Payment released', 'Your sale completed and funds were released.', { orderId: o.public_id }, trx);
    await notify(o.buyer_id, 'order.completed', 'Order completed', 'Your order is complete. You can leave a review.', { orderId: o.public_id }, trx);
    await writeAudit({ actorUserId: actorId, action: 'order.released', entityType: 'order', entityId: o.id, newValue: { toSeller: itemPrice - sellerFee, fee: sellerFee } }, trx);
    return { status: 'COMPLETED' };
  });
}

/** Refund the buyer from escrow. */
export async function refundOrder(orderPid: string, reason: string, actorId?: number) {
  return withTransaction(async (trx) => {
    const o = await trx('orders').where({ public_id: orderPid }).forUpdate().first();
    if (!o) throw ApiError.notFound('Order not found');
    if (!['PAID_HELD', 'SHIPPED', 'DELIVERED', 'INSPECTION'].includes(o.status)) throw ApiError.badRequest('NOT_REFUNDABLE', 'Order cannot be refunded now (disputed orders are refunded via dispute resolution)');
    const itemPrice = Number(o.item_price_minor);
    const buyerFee = Number(o.buyer_fee_minor);
    const refundLines = [
      { account: orderEscrow(o.id), direction: 'DEBIT' as const, amountMinor: itemPrice },
      { account: userAvailable(o.buyer_id), direction: 'CREDIT' as const, amountMinor: itemPrice },
    ];
    if (buyerFee > 0) {
      refundLines.push({ account: platformFees(), direction: 'DEBIT' as const, amountMinor: buyerFee });
      refundLines.push({ account: userAvailable(o.buyer_id), direction: 'CREDIT' as const, amountMinor: buyerFee });
    }
    const journalId = await postJournal(trx, 'REFUND', refundLines, { referenceType: 'order', referenceId: o.id, description: 'Refund to buyer', createdBy: actorId });
    await trx('refunds').insert({ order_id: o.id, amount_minor: itemPrice, reason, status: 'DONE', journal_id: journalId, created_by: actorId ?? null });
    if (o.purchase_hold_id) await trx('holds').where({ id: o.purchase_hold_id }).update({ status: 'RELEASED', released_at: new Date() });
    await trx('orders').where({ id: o.id }).update({ status: 'REFUNDED', version: o.version + 1 });
    await trx('order_events').insert({ order_id: o.id, type: 'refunded', to_status: 'REFUNDED', actor_id: actorId ?? null, payload: JSON.stringify({ reason }) });
    await writeAudit({ actorUserId: actorId, action: 'order.refunded', entityType: 'order', entityId: o.id, reason }, trx);
    return { status: 'REFUNDED' };
  });
}

export async function listMyOrders(userId: number) {
  return db('orders')
    .where({ buyer_id: userId }).orWhere({ seller_id: userId })
    .orderBy('id', 'desc')
    .select('public_id as id', 'status', 'item_price_minor as itemPriceMinor', 'total_payable_minor as totalPayableMinor', 'currency', 'payment_deadline_at as paymentDeadlineAt', 'created_at as createdAt');
}
export async function getOrder(orderPid: string, userId: number) {
  const o = await ownedOrder(orderPid, userId, 'any');
  if (o.buyer_id !== userId && o.seller_id !== userId) throw ApiError.forbidden('Not your order');
  const events = await db('order_events').where({ order_id: o.id }).orderBy('id').select('type', 'from_status', 'to_status', 'created_at');
  const reviewed = Boolean(await db('reviews').where({ order_id: o.id, reviewer_id: userId }).first());
  const dispute = await db('disputes').where({ order_id: o.id }).orderBy('id', 'desc').first();
  return {
    id: o.public_id, status: o.status, itemPriceMinor: Number(o.item_price_minor), totalPayableMinor: Number(o.total_payable_minor),
    currency: o.currency, events, role: o.buyer_id === userId ? 'buyer' : 'seller',
    reviewed, canReview: o.status === 'COMPLETED' && !reviewed,
    disputeId: dispute?.public_id ?? null, disputeStatus: dispute?.status ?? null,
    canDispute: ['PAID_HELD', 'SHIPPED', 'INSPECTION'].includes(o.status) && !dispute,
  };
}

/** Orders where the user is the seller (their sales), newest first. */
export async function listSellerOrders(sellerId: number) {
  return db('orders as o')
    .where({ 'o.seller_id': sellerId })
    .leftJoin('auctions as a', 'a.id', 'o.auction_id')
    .leftJoin('listing_versions as lv', 'lv.id', 'a.listing_version_id')
    .orderBy('o.id', 'desc')
    .limit(100)
    .select('o.public_id as id', 'o.status', 'o.item_price_minor as itemPriceMinor', 'o.seller_fee_minor as sellerFeeMinor', 'lv.title', 'o.created_at as createdAt');
}
