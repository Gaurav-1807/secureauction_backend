import type { Knex } from 'knex';
import { db, withTransaction } from '../config/database';
import { ApiError } from '../common/problem';
import { publicId } from '../utils/ids';
import { incrementFor } from './auction.service';
import { activeRestrictions } from './restriction.service';
import { writeOutbox, flushOutbox } from './outbox.service';
import { scheduleClose } from '../jobs/auction.jobs';
import { postJournal, getBalance, userAvailable, userHeld } from './ledger.service';
import { writeAudit } from './audit.service';
import { onBidPlaced } from './risk.service';

const HARD_CAP_MINOR = 1_000_000_000_000; // ₹1000 crore sanity cap

interface BidCtx { ip?: string; userAgent?: string; idempotencyKey?: string }

export interface BidResult {
  accepted: boolean;
  currentPriceMinor: number;
  isLeading: boolean;
  endAt: string;
  version: number;
  bidCount: number;
}

/** Place a bid. Fully serialised per auction via SELECT … FOR UPDATE. */
export async function placeBid(
  auctionPid: string,
  bidderId: number,
  amountMinor: number,
  maxAmountMinor: number | undefined,
  ctx: BidCtx,
): Promise<BidResult> {
  const maxNew = maxAmountMinor ?? amountMinor;
  if (maxNew < amountMinor) throw ApiError.badRequest('BAD_MAX', 'Maximum bid cannot be below the bid amount');
  if (amountMinor <= 0 || amountMinor > HARD_CAP_MINOR) throw ApiError.badRequest('BID_ABOVE_CAP', 'Bid amount out of range');

  const result = await withTransaction(async (trx) => {
    const a = await trx('auctions').where({ public_id: auctionPid }).forUpdate().first();
    if (!a) throw ApiError.notFound('Auction not found');
    if (a.status !== 'LIVE') throw new ApiError(409, 'AUCTION_NOT_LIVE', 'Auction is not live');
    const now = Date.now();
    if (now < new Date(a.start_at).getTime()) throw new ApiError(409, 'AUCTION_NOT_LIVE', 'Auction has not started');
    if (now >= new Date(a.end_at).getTime()) throw new ApiError(409, 'AUCTION_ENDED', 'Auction has ended');
    if (a.seller_id === bidderId) throw ApiError.forbidden('Sellers cannot bid on their own auction');

    const bidder = await trx('users').where({ id: bidderId }).first();
    if (!bidder || bidder.status !== 'ACTIVE') throw ApiError.forbidden('Account is not active');
    if ((bidder.trust_level ?? 0) < 1) throw new ApiError(403, 'NOT_ELIGIBLE', 'Verify email and phone before bidding');
    if (a.is_high_value && (bidder.trust_level ?? 0) < 2) throw new ApiError(403, 'NOT_ELIGIBLE', 'Identity verification required for high-value bidding');
    if ((await activeRestrictions(bidderId, trx)).includes('NO_BID')) throw new ApiError(403, 'RESTRICTED', 'Bidding is restricted on your account');

    const inc = await incrementFor(a.current_price_minor, a.increment_rule_id, trx);
    const minAcceptable = a.bid_count > 0 ? a.current_price_minor + inc : a.start_price_minor;
    if (amountMinor < minAcceptable) throw new ApiError(400, 'BID_TOO_LOW', `Bid must be at least ${minAcceptable}`);

    // Wallet gate (Groww-style): you can only commit what your wallet can back.
    // The amount already blocked on THIS auction by your own leading bid counts toward it.
    const myHold = await trx('holds').where({ user_id: bidderId, auction_id: a.id, purpose: 'BID', status: 'ACTIVE' }).first();
    const availableExcl = (await getBalance(trx, userAvailable(bidderId), db)) + Number(myHold?.amount_minor ?? 0);
    if (availableExcl < maxNew) throw new ApiError(400, 'INSUFFICIENT_FUNDS', 'Add money to your wallet to place this bid');

    let nextSeq = ((await trx('bids').where({ auction_id: a.id }).max<{ m: number }[]>('sequence_no as m'))[0]?.m ?? 0) + 1;
    const insertBid = async (row: Record<string, unknown>) => {
      const id = await trx('bids').insert({ public_id: publicId(), auction_id: a.id, sequence_no: nextSeq++, placed_at: new Date(), ...row }).then((r) => r[0] as number);
      return id;
    };

    const leader = a.current_bid_id ? await trx('bids').where({ id: a.current_bid_id }).first() : null;
    let currentPrice: number;
    let currentBidId: number;
    let prevLeaderId: number | null = null;
    let bidderLeading: boolean;

    if (!leader) {
      currentBidId = await insertBid({ bidder_id: bidderId, amount_minor: amountMinor, max_amount_minor: maxNew, status: 'LEADING', ip: ctx.ip });
      currentPrice = amountMinor;
      bidderLeading = true;
    } else {
      const leaderMax = Number(leader.max_amount_minor ?? leader.amount_minor);
      if (maxNew > leaderMax) {
        const visible = Math.min(maxNew, leaderMax + inc);
        await trx('bids').where({ id: leader.id }).update({ status: 'OUTBID' });
        currentBidId = await insertBid({ bidder_id: bidderId, amount_minor: visible, max_amount_minor: maxNew, status: 'LEADING', ip: ctx.ip });
        currentPrice = visible;
        prevLeaderId = leader.bidder_id;
        bidderLeading = true;
      } else {
        const leaderVisible = Math.min(leaderMax, maxNew + inc);
        await trx('bids').where({ id: leader.id }).update({ status: 'OUTBID' });
        await insertBid({ bidder_id: bidderId, amount_minor: amountMinor, max_amount_minor: maxNew, status: 'OUTBID', ip: ctx.ip });
        currentBidId = await insertBid({ bidder_id: leader.bidder_id, amount_minor: leaderVisible, max_amount_minor: leaderMax, status: 'LEADING', is_auto: true });
        currentPrice = leaderVisible;
        bidderLeading = false;
      }
    }

    // Wallet holds: block the leader's committed max; release a displaced leader's block.
    if (bidderLeading) {
      if (myHold) {
        const delta = maxNew - Number(myHold.amount_minor);
        if (delta > 0) {
          await postJournal(trx, 'HOLD', [
            { account: userAvailable(bidderId), direction: 'DEBIT', amountMinor: delta },
            { account: userHeld(bidderId), direction: 'CREDIT', amountMinor: delta },
          ], { referenceType: 'auction', referenceId: a.id, description: 'Increase bid block', createdBy: bidderId });
        } else if (delta < 0) {
          await postJournal(trx, 'RELEASE_HOLD', [
            { account: userHeld(bidderId), direction: 'DEBIT', amountMinor: -delta },
            { account: userAvailable(bidderId), direction: 'CREDIT', amountMinor: -delta },
          ], { referenceType: 'auction', referenceId: a.id, description: 'Reduce bid block', createdBy: bidderId });
        }
        if (delta !== 0) await trx('holds').where({ id: myHold.id }).update({ amount_minor: maxNew });
      } else {
        const journalId = await postJournal(trx, 'HOLD', [
          { account: userAvailable(bidderId), direction: 'DEBIT', amountMinor: maxNew },
          { account: userHeld(bidderId), direction: 'CREDIT', amountMinor: maxNew },
        ], { referenceType: 'auction', referenceId: a.id, description: 'Bid block', createdBy: bidderId });
        await trx('holds').insert({ public_id: publicId(), user_id: bidderId, purpose: 'BID', amount_minor: maxNew, currency: a.currency, status: 'ACTIVE', auction_id: a.id, journal_id: journalId });
      }
    }
    // Release the displaced leader's block (never our own — that was adjusted above).
    if (prevLeaderId && prevLeaderId !== bidderId) {
      const ph = await trx('holds').where({ user_id: prevLeaderId, auction_id: a.id, purpose: 'BID', status: 'ACTIVE' }).first();
      if (ph) {
        await postJournal(trx, 'RELEASE_HOLD', [
          { account: userHeld(prevLeaderId), direction: 'DEBIT', amountMinor: Number(ph.amount_minor) },
          { account: userAvailable(prevLeaderId), direction: 'CREDIT', amountMinor: Number(ph.amount_minor) },
        ], { referenceType: 'auction', referenceId: a.id, description: 'Bid block released — outbid' });
        await trx('holds').where({ id: ph.id }).update({ status: 'RELEASED', released_at: new Date() });
      }
    }

    // soft close: a late bid extends the auction
    let endAt = new Date(a.end_at);
    let closeVersion = a.close_version;
    let extended = false;
    const msLeft = endAt.getTime() - now;
    if (msLeft < a.soft_close_window_sec * 1000 && a.extension_count < a.max_extensions) {
      const newEnd = new Date(now + a.soft_close_extend_sec * 1000);
      await trx('auction_extensions').insert({ auction_id: a.id, triggered_by_bid_id: currentBidId, old_end_at: endAt, new_end_at: newEnd });
      endAt = newEnd;
      closeVersion += 1;
      extended = true;
    }

    const uniqueBidders = Number((await trx('bids').where({ auction_id: a.id }).countDistinct<{ c: number }[]>('bidder_id as c'))[0]?.c ?? 0);
    await trx('auctions').where({ id: a.id }).update({
      current_price_minor: currentPrice, current_bid_id: currentBidId, bid_count: a.bid_count + 1,
      unique_bidders: uniqueBidders, end_at: endAt, close_version: closeVersion, extension_count: a.extension_count + (extended ? 1 : 0),
      version: a.version + 1,
    });

    const outboxIds: number[] = [];
    outboxIds.push(await writeOutbox('auction', a.id, 'auction.bid', {
      auctionId: auctionPid, priceMinor: currentPrice, bidCount: a.bid_count + 1, endAt: endAt.toISOString(),
      version: a.version + 1, prevLeaderId, leaderId: bidderLeading ? bidderId : leader?.bidder_id,
    }, trx));
    if (extended) {
      outboxIds.push(await writeOutbox('auction', a.id, 'auction.extended', { auctionId: auctionPid, endAt: endAt.toISOString(), version: a.version + 1 }, trx));
    }
    await writeAudit({ actorUserId: bidderId, action: 'bid.placed', entityType: 'auction', entityId: a.id, newValue: { amountMinor, leading: bidderLeading } }, trx);

    return { auctionInternalId: a.id, currentPrice, bidderLeading, endAt, closeVersion, extended, bidCount: a.bid_count + 1, version: a.version + 1, outboxIds, isHighValue: Boolean(a.is_high_value) };
  });

  // publish realtime events (targeted) + reschedule close on extension (after commit)
  await flushOutbox(result.outboxIds).catch(() => undefined);
  void onBidPlaced(bidderId, result.auctionInternalId, result.isHighValue).catch(() => undefined);
  if (result.extended) await scheduleClose(result.auctionInternalId, result.endAt, result.closeVersion).catch(() => undefined);

  return {
    accepted: true, currentPriceMinor: result.currentPrice, isLeading: result.bidderLeading,
    endAt: result.endAt.toISOString(), version: result.version, bidCount: result.bidCount,
  };
}

/** Place the security deposit as a real ledger hold (available -> held), then mark the buyer eligible. */
export async function placeDeposit(auctionPid: string, buyerId: number): Promise<{ eligible: boolean; requiredDepositMinor: number }> {
  return withTransaction(async (trx) => {
    const a = await trx('auctions').where({ public_id: auctionPid }).first();
    if (!a) throw ApiError.notFound('Auction not found');
    const required = Number(a.deposit_required_minor);
    if (!a.is_high_value || required === 0) {
      await trx('bid_eligibility').insert({ auction_id: a.id, buyer_id: buyerId, required_deposit_minor: 0, eligible: true, evaluated_at: new Date() }).onConflict(['auction_id', 'buyer_id']).merge({ eligible: true, evaluated_at: new Date() });
      return { eligible: true, requiredDepositMinor: 0 };
    }
    let hold = await trx('holds').where({ user_id: buyerId, auction_id: a.id, purpose: 'DEPOSIT', status: 'ACTIVE' }).first();
    if (!hold) {
      const avail = await getBalance(trx, userAvailable(buyerId), db);
      if (avail < required) throw ApiError.badRequest('INSUFFICIENT_FUNDS', 'Top up your wallet to place the security deposit');
      const journalId = await postJournal(trx, 'HOLD', [
        { account: userAvailable(buyerId), direction: 'DEBIT', amountMinor: required },
        { account: userHeld(buyerId), direction: 'CREDIT', amountMinor: required },
      ], { referenceType: 'auction', referenceId: a.id, description: 'Bid security deposit', createdBy: buyerId });
      const holdId = await trx('holds').insert({ public_id: publicId(), user_id: buyerId, purpose: 'DEPOSIT', amount_minor: required, currency: a.currency, status: 'ACTIVE', auction_id: a.id, journal_id: journalId }).then((r) => r[0] as number);
      hold = { id: holdId };
    }
    await trx('bid_eligibility').insert({ auction_id: a.id, buyer_id: buyerId, required_deposit_minor: required, hold_id: hold.id, eligible: true, evaluated_at: new Date() }).onConflict(['auction_id', 'buyer_id']).merge({ eligible: true, hold_id: hold.id, evaluated_at: new Date() });
    return { eligible: true, requiredDepositMinor: required };
  });
}

/** The user's recent bids across auctions, each with a derived status (WINNING/OUTBID/WON/LOST). */
export async function listMyBids(userId: number) {
  const rows = await db('auctions as a')
    .join('listing_versions as lv', 'lv.id', 'a.listing_version_id')
    .leftJoin('bids as cb', 'cb.id', 'a.current_bid_id')
    .whereIn('a.id', db('bids').where({ bidder_id: userId }).distinct('auction_id'))
    .orderBy('a.id', 'desc')
    .limit(60)
    .select('a.id as internalId', 'a.public_id as id', 'lv.title', 'a.status as auctionStatus', 'a.outcome',
      'a.current_price_minor as currentPriceMinor', 'a.end_at as endAt', 'a.winner_id as winnerId', 'cb.bidder_id as leaderId');
  const maxRows = (await db('bids').where({ bidder_id: userId }).groupBy('auction_id').select('auction_id').max({ myMax: 'max_amount_minor' })) as unknown as { auction_id: number; myMax: number }[];
  const maxMap = new Map<number, number>(maxRows.map((r) => [Number(r.auction_id), Number(r.myMax)]));
  return rows.map((a) => {
    let status: 'WINNING' | 'OUTBID' | 'WON' | 'LOST';
    if (a.auctionStatus === 'LIVE' || a.auctionStatus === 'SCHEDULED') status = Number(a.leaderId) === userId ? 'WINNING' : 'OUTBID';
    else status = a.outcome === 'SOLD' && Number(a.winnerId) === userId ? 'WON' : 'LOST';
    return {
      id: a.id, title: a.title, auctionStatus: a.auctionStatus, status,
      currentPriceMinor: Number(a.currentPriceMinor), myMaxMinor: maxMap.get(a.internalId) ?? 0, endAt: a.endAt,
    };
  });
}

export async function getEligibility(auctionPid: string, buyerId: number) {
  const a = await db<{ id: number; public_id: string; is_high_value: boolean; seller_id: number }>('auctions').where({ public_id: auctionPid }).first();
  if (!a) throw ApiError.notFound('Auction not found');
  const reasons: string[] = [];
  const buyer = await db<{ id: number; status: string; trust_level: number }>('users').where({ id: buyerId }).first();
  if (a.seller_id === buyerId) reasons.push('You are the seller');
  if (buyer?.status !== 'ACTIVE') reasons.push('Account is not active');
  if ((buyer?.trust_level ?? 0) < 1) reasons.push('Verify email and phone');
  if (a.is_high_value && (buyer?.trust_level ?? 0) < 2) reasons.push('Identity verification required for high-value bidding');
  if ((await activeRestrictions(buyerId)).includes('NO_BID')) reasons.push('Bidding restricted');
  // Wallet-backed bidding: how much is available to commit, and how much you already have blocked here.
  const availableMinor = await getBalance(undefined, userAvailable(buyerId), db);
  const myHold = await db('holds').where({ user_id: buyerId, auction_id: a.id, purpose: 'BID', status: 'ACTIVE' }).first();
  const blockedHereMinor = Number(myHold?.amount_minor ?? 0);
  return {
    canBid: reasons.length === 0,
    reasons,
    availableMinor,
    blockedHereMinor,
    spendableMinor: availableMinor + blockedHereMinor,
    isHighValue: Boolean(a.is_high_value),
  };
}
