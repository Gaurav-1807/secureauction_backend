import { db, withTransaction } from '../config/database';
import { logger } from '../config/logger';
import { getSetting } from '../services/settings.service';
import { writeOutbox } from '../services/outbox.service';
import { createOrderFromAuction } from '../services/order.service';
import { notify } from '../services/notification.service';
import { postJournal, userHeld, userAvailable } from '../services/ledger.service';

const AUCTIONS_QUEUE = 'auctions';

/** Enqueue start + close jobs for a scheduled auction. Deterministic ids make them idempotent. */
export async function scheduleAuction(auctionId: number, startAt: Date, endAt: Date, closeVersion: number): Promise<void> {
  const { getQueue } = await import('../config/bullmq');
  const q = getQueue(AUCTIONS_QUEUE);
  const now = Date.now();
  await q.add('start', { auctionId }, { delay: Math.max(0, startAt.getTime() - now), jobId: `auction-${auctionId}-start` });
  await q.add('close', { auctionId, closeVersion }, { delay: Math.max(0, endAt.getTime() - now), jobId: `auction-${auctionId}-close-${closeVersion}` });
}

/** SCHEDULED -> LIVE when start time passes. Idempotent: re-reads under lock. */
export async function startAuction(auctionId: number): Promise<void> {
  await withTransaction(async (trx) => {
    const a = await trx('auctions').where({ id: auctionId }).forUpdate().first();
    if (!a || a.status !== 'SCHEDULED') return;
    if (new Date(a.start_at).getTime() > Date.now() + 1000) return; // too early (clock skew guard)
    await trx('auctions').where({ id: auctionId }).update({ status: 'LIVE' });
    await trx('auction_events').insert({ auction_id: auctionId, type: 'started', payload: JSON.stringify({ at: new Date().toISOString() }) });
    await writeOutbox('auction', auctionId, 'auction.started', { auctionId: a.public_id, status: 'LIVE' }, trx);
    logger.info('[auction] started', { auctionId });
  });
}

/** LIVE -> CLOSED when end time passes; compute outcome. Idempotent. */
export async function closeAuction(auctionId: number, expectedCloseVersion?: number): Promise<void> {
  await withTransaction(async (trx) => {
    const a = await trx('auctions').where({ id: auctionId }).forUpdate().first();
    if (!a || a.status !== 'LIVE') return;
    if (expectedCloseVersion !== undefined && a.close_version !== expectedCloseVersion) return; // superseded by a newer close job
    if (new Date(a.end_at).getTime() > Date.now() + 1000) return;
    let outcome: string;
    let winnerId: number | null = null;
    let winningBidId: number | null = null;
    if (a.bid_count === 0 || !a.current_bid_id) {
      outcome = 'UNSOLD_NO_BIDS';
    } else if (a.reserve_price_minor && a.current_price_minor < a.reserve_price_minor) {
      outcome = 'UNSOLD_RESERVE';
    } else {
      outcome = 'SOLD';
      const bid = await trx('bids').where({ id: a.current_bid_id }).first();
      winnerId = bid?.bidder_id ?? null;
      winningBidId = a.current_bid_id;
    }
    await trx('auctions').where({ id: auctionId }).update({
      status: 'CLOSED', outcome, closed_at: new Date(), winner_id: winnerId, winning_bid_id: winningBidId,
    });
    await trx('auction_events').insert({ auction_id: auctionId, type: 'closed', payload: JSON.stringify({ outcome }) });
    await writeOutbox('auction', auctionId, 'auction.closed', { auctionId: a.public_id, outcome, winnerId: winnerId ?? undefined }, trx);
    if (outcome === 'SOLD' && winnerId) {
      // Settles the winner's wallet block into escrow (order opens PAID_HELD).
      await createOrderFromAuction(trx, { id: a.id, seller_id: a.seller_id, winner_id: winnerId, current_price_minor: a.current_price_minor, currency: a.currency });
      await notify(winnerId, 'auction.won', 'You won!', `You won the auction. ₹${(a.current_price_minor / 100).toLocaleString('en-IN')} was deducted from your wallet and is held safely until you receive the item.`, { auctionId: a.public_id }, trx);
    }
    // Release any remaining wallet blocks for this auction (deposits + non-winning bid blocks).
    // The winner's bid block was already settled into escrow by createOrderFromAuction.
    const openHolds = await trx('holds').whereIn('purpose', ['DEPOSIT', 'BID']).where({ auction_id: auctionId, status: 'ACTIVE' });
    for (const h of openHolds) {
      await postJournal(trx, 'RELEASE_HOLD', [
        { account: userHeld(h.user_id), direction: 'DEBIT', amountMinor: Number(h.amount_minor) },
        { account: userAvailable(h.user_id), direction: 'CREDIT', amountMinor: Number(h.amount_minor) },
      ], { referenceType: 'auction', referenceId: auctionId, description: 'Wallet block released at close' });
      await trx('holds').where({ id: h.id }).update({ status: 'RELEASED', released_at: new Date() });
    }
    logger.info('[auction] closed', { auctionId, outcome });
  });
}

/** Sweeper: catch auctions whose start/close job was missed (e.g. Redis outage). */
export async function sweepAuctions(): Promise<void> {
  const now = new Date();
  const toStart = await db('auctions').where({ status: 'SCHEDULED' }).where('start_at', '<=', now).pluck('id');
  for (const id of toStart) await startAuction(id as number);
  const toClose = await db('auctions').where({ status: 'LIVE' }).where('end_at', '<=', now).pluck('id');
  for (const id of toClose) await closeAuction(id as number);
  if (toStart.length || toClose.length) logger.info('[auction:sweep] caught up', { started: toStart.length, closed: toClose.length });
}


/** Enqueue a fresh close job after a soft-close extension (new closeVersion). */
export async function scheduleClose(auctionId: number, endAt: Date, closeVersion: number): Promise<void> {
  const { getQueue } = await import('../config/bullmq');
  const q = getQueue(AUCTIONS_QUEUE);
  await q.add('close', { auctionId, closeVersion }, { delay: Math.max(0, endAt.getTime() - Date.now()), jobId: `auction-${auctionId}-close-${closeVersion}` });
}

export const AUCTION_HIGH_VALUE_KEY = 'auction.high_value_threshold_minor';
export async function highValueThreshold(): Promise<number> {
  return getSetting<number>(AUCTION_HIGH_VALUE_KEY, 10_000_000);
}
export { AUCTIONS_QUEUE };
