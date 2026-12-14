import { db, withTransaction } from '../config/database';
import { ApiError } from '../common/problem';
import { publicId } from '../utils/ids';
import { assertAuctionTransition, type AuctionStatus } from '../models/state-machines';
import { writeAudit } from './audit.service';
import { getSetting } from './settings.service';
import { activeRestrictions } from './restriction.service';
import { scheduleAuction, highValueThreshold } from '../jobs/auction.jobs';
import { primaryImageUrls, productImageUrl } from './catalog.service';

/** Increment for a given current price from the auction's tier rule (fallback: 1%, min ₹100). */
export async function incrementFor(currentPriceMinor: number, ruleId: number | null, trx?: import('knex').Knex.Transaction): Promise<number> {
  if (ruleId) {
    const tier = await (trx ?? db)('bid_increment_tiers')
      .where({ rule_id: ruleId })
      .where('from_minor', '<=', currentPriceMinor)
      .andWhere((b) => b.whereNull('to_minor').orWhere('to_minor', '>', currentPriceMinor))
      .orderBy('from_minor', 'desc')
      .first();
    if (tier) return Number(tier.increment_minor);
  }
  return Math.max(10_000, Math.round(currentPriceMinor * 0.01)); // ₹100 or 1%
}

export async function createAuction(sellerId: number, input: {
  productId: string; startPriceMinor: number; reservePriceMinor?: number; buyNowPriceMinor?: number; startAt: string; endAt: string;
}) {
  const product = await db<{ id: number; public_id: string; seller_id: number; status: string; approved_version_id: number | null }>('products')
    .where({ public_id: input.productId })
    .first();
  if (!product || product.seller_id !== sellerId) throw ApiError.notFound('Product not found');
  if (product.status !== 'APPROVED' || !product.approved_version_id) throw ApiError.badRequest('NOT_APPROVED', 'Product must be approved before an auction');

  const seller = await db<{ id: number; trust_level: number }>('users').where({ id: sellerId }).first();
  if ((await activeRestrictions(sellerId)).includes('NO_SELL')) throw ApiError.forbidden('Selling is restricted on this account');

  const version = await db('listing_versions').where({ id: product.approved_version_id }).first();
  const threshold = await highValueThreshold();
  const isHighValue = Number(version.estimated_value_minor) >= threshold;
  if ((seller?.trust_level ?? 0) < 2) throw ApiError.forbidden('Seller must reach trust level 2 to list');
  if (isHighValue && (seller?.trust_level ?? 0) < 4) throw ApiError.forbidden('High-value listings require trust level 4');

  const start = new Date(input.startAt);
  const end = new Date(input.endAt);
  if (end <= start) throw ApiError.badRequest('BAD_WINDOW', 'End must be after start');

  const depositPercent = await getSetting<number>('deposit.default_percent', 5);
  const depositRequired = isHighValue ? Math.round((Number(version.estimated_value_minor) * depositPercent) / 100) : 0;
  const rule = await db<{ id: number; is_default: boolean }>('bid_increment_rules').where({ is_default: true }).first();

  const pid = publicId();
  await withTransaction(async (trx) => {
    const id = await trx('auctions').insert({
      public_id: pid, product_id: product.id, listing_version_id: product.approved_version_id, seller_id: sellerId,
      status: 'DRAFT', currency: version.currency, start_price_minor: input.startPriceMinor,
      reserve_price_minor: input.reservePriceMinor ?? null, buy_now_price_minor: input.buyNowPriceMinor ?? null,
      increment_rule_id: rule?.id ?? null, start_at: start, end_at: end, original_end_at: end,
      current_price_minor: input.startPriceMinor, is_high_value: isHighValue, deposit_required_minor: depositRequired,
    }).then((r) => r[0] as number);
    await writeAudit({ actorUserId: sellerId, action: 'auction.created', entityType: 'auction', entityId: id, newValue: { isHighValue } }, trx);
  });
  return { id: pid, status: 'DRAFT', isHighValue, depositRequiredMinor: depositRequired };
}

async function ownedAuction(sellerId: number, auctionPid: string) {
  const a = await db<{ id: number; public_id: string; seller_id: number; status: AuctionStatus }>('auctions').where({ public_id: auctionPid }).first();
  if (!a || a.seller_id !== sellerId) throw ApiError.notFound('Auction not found');
  return a;
}

export async function submitAuction(sellerId: number, auctionPid: string) {
  const a = await ownedAuction(sellerId, auctionPid);
  assertAuctionTransition(a.status, 'PENDING_APPROVAL');
  const n = await db('auctions').where({ id: a.id, status: a.status }).update({ status: 'PENDING_APPROVAL' });
  if (n !== 1) throw ApiError.conflict('CONFLICT', 'Auction state changed; please retry');
  await writeAudit({ actorUserId: sellerId, action: 'auction.submitted', entityType: 'auction', entityId: a.id });
  return { status: 'PENDING_APPROVAL' };
}

export async function cancelAuction(sellerId: number, auctionPid: string) {
  const a = await ownedAuction(sellerId, auctionPid);
  assertAuctionTransition(a.status, 'CANCELLED');
  const n = await db('auctions').where({ id: a.id, status: a.status }).update({ status: 'CANCELLED', cancel_reason: 'seller-cancelled' });
  if (n !== 1) throw ApiError.conflict('CONFLICT', 'Auction state changed; please retry');
  await writeAudit({ actorUserId: sellerId, action: 'auction.cancelled', entityType: 'auction', entityId: a.id });
  return { status: 'CANCELLED' };
}

export async function adminApproveAuction(reviewerId: number, auctionPid: string) {
  const a = await db<{ id: number; public_id: string; status: AuctionStatus; start_at: Date; end_at: Date; close_version: number; start_price_minor: number }>('auctions').where({ public_id: auctionPid }).first();
  if (!a) throw ApiError.notFound('Auction not found');
  assertAuctionTransition(a.status, 'SCHEDULED');
  const n = await db('auctions').where({ id: a.id, status: a.status }).update({
    status: 'SCHEDULED', approved_by: reviewerId, approved_at: new Date(), original_end_at: a.end_at,
  });
  if (n !== 1) throw ApiError.conflict('CONFLICT', 'Auction state changed; please retry');
  await scheduleAuction(a.id, new Date(a.start_at), new Date(a.end_at), a.close_version);
  await db('auction_events').insert({ auction_id: a.id, type: 'approved', actor_id: reviewerId, payload: JSON.stringify({}) });
  await writeAudit({ actorUserId: reviewerId, permission: 'auction:manage', action: 'auction.approved', entityType: 'auction', entityId: a.id });
  return { status: 'SCHEDULED' };
}

export async function adminRejectAuction(reviewerId: number, auctionPid: string, reason: string) {
  const a = await db<{ id: number; public_id: string; status: AuctionStatus }>('auctions').where({ public_id: auctionPid }).first();
  if (!a) throw ApiError.notFound('Auction not found');
  assertAuctionTransition(a.status, 'REJECTED');
  const n = await db('auctions').where({ id: a.id, status: a.status }).update({ status: 'REJECTED', cancel_reason: reason });
  if (n !== 1) throw ApiError.conflict('CONFLICT', 'Auction state changed; please retry');
  await writeAudit({ actorUserId: reviewerId, permission: 'auction:manage', action: 'auction.rejected', entityType: 'auction', entityId: a.id, reason });
  return { status: 'REJECTED' };
}

export async function adminSuspendAuction(reviewerId: number, auctionPid: string, reason: string) {
  const a = await db<{ id: number; public_id: string; status: AuctionStatus }>('auctions').where({ public_id: auctionPid }).first();
  if (!a) throw ApiError.notFound('Auction not found');
  assertAuctionTransition(a.status, 'SUSPENDED');
  const n = await db('auctions').where({ id: a.id, status: a.status }).update({ status: 'SUSPENDED', cancel_reason: reason });
  if (n !== 1) throw ApiError.conflict('CONFLICT', 'Auction state changed; please retry');
  await writeAudit({ actorUserId: reviewerId, permission: 'auction:manage', action: 'auction.suspended', entityType: 'auction', entityId: a.id, reason });
  return { status: 'SUSPENDED' };
}

export async function listAuctions(opts: { status?: string; cursor?: string; limit?: number; category?: string; q?: string }) {
  const limit = Math.min(opts.limit ?? 20, 100);
  const statuses = opts.status ? [opts.status] : ['LIVE', 'SCHEDULED'];
  const q = db('auctions as a')
    .join('listing_versions as lv', 'lv.id', 'a.listing_version_id')
    .whereIn('a.status', statuses)
    .select('a.public_id as id', 'a.product_id as productId', 'a.status', 'a.current_price_minor as currentPriceMinor', 'a.currency', 'a.end_at as endAt', 'a.bid_count as bidCount', 'a.is_high_value as isHighValue', 'lv.title')
    .orderBy('a.id', 'desc')
    .limit(limit + 1);
  if (opts.category) {
    q.join('products as p', 'p.id', 'a.product_id').join('categories as c', 'c.id', 'p.category_id').where('c.slug', opts.category);
  }
  if (opts.q && opts.q.trim().length >= 2) {
    q.whereRaw('MATCH(lv.title, lv.description) AGAINST (? IN NATURAL LANGUAGE MODE)', [opts.q.trim()]);
  }
  if (opts.cursor) q.where('a.id', '<', Number(opts.cursor));
  const rows = await q;
  const sliced = rows.slice(0, limit);
  const imageMap = await primaryImageUrls(sliced.map((r) => r.productId));
  const items = sliced.map(({ productId, ...r }) => ({ ...r, imageUrl: imageMap.get(productId) ?? null }));
  const lastId = items.length ? await db('auctions').where({ public_id: items[items.length - 1]!.id }).first().then((r) => r?.id) : null;
  return { items, nextCursor: rows.length > limit && lastId ? String(lastId) : null, serverTime: new Date().toISOString() };
}

export async function getPublicAuction(auctionPid: string, viewerId?: number) {
  const a = await db('auctions as a')
    .join('listing_versions as lv', 'lv.id', 'a.listing_version_id')
    .join('users as s', 's.id', 'a.seller_id')
    .where('a.public_id', auctionPid)
    .select(
      'a.public_id as id', 'a.status', 'a.outcome', 'a.currency', 'a.start_price_minor as startPriceMinor',
      'a.current_price_minor as currentPriceMinor', 'a.reserve_price_minor as reservePriceMinor', 'a.buy_now_price_minor as buyNowPriceMinor',
      'a.start_at as startAt', 'a.end_at as endAt', 'a.bid_count as bidCount', 'a.unique_bidders as uniqueBidders',
      'a.is_high_value as isHighValue', 'a.deposit_required_minor as depositRequiredMinor', 'a.increment_rule_id',
      'a.id as internalId', 'a.seller_id', 'a.product_id',
      'lv.title', 'lv.description', 'lv.condition', 'lv.estimated_value_minor as estimatedValueMinor', 'lv.attributes',
      's.public_id as sellerId', 's.trust_level as sellerTrustLevel',
    )
    .first();
  if (!a) throw ApiError.notFound('Auction not found');

  const minNext = a.bidCount > 0
    ? a.currentPriceMinor + (await incrementFor(a.currentPriceMinor, a.increment_rule_id))
    : a.startPriceMinor;
  const sellerBadges: string[] = [];
  if (a.sellerTrustLevel >= 2) sellerBadges.push('Identity verified');
  if (a.sellerTrustLevel >= 4) sellerBadges.push('High-value seller approved');

  let eligibility: { canBid: boolean; reasons: string[] } | undefined;
  if (viewerId) {
    const reasons: string[] = [];
    const viewer = await db<{ id: number; status: string; trust_level: number }>('users').where({ id: viewerId }).first();
    if (viewer?.id === a.seller_id) reasons.push('You are the seller');
    if ((viewer?.trust_level ?? 0) < 1) reasons.push('Verify email and phone to bid');
    if (a.isHighValue && (viewer?.trust_level ?? 0) < 2) reasons.push('Identity verification required for high-value bidding');
    if ((await activeRestrictions(viewerId)).includes('NO_BID')) reasons.push('Bidding is restricted on your account');
    // Wallet balance is checked at bid time (Groww-style block), not here.
    eligibility = { canBid: reasons.length === 0, reasons };
  }

  const imgs = await db('product_images').where({ product_id: a.product_id }).orderBy('sort_order').select('storage_key', 'is_primary');
  const images = imgs.map((i) => productImageUrl(i.storage_key));
  const primary = imgs.find((i) => i.is_primary) ?? imgs[0];
  const watching = viewerId ? Boolean(await db('watchlists').where({ user_id: viewerId, auction_id: a.internalId }).first()) : false;
  const snap = await db('reputation_snapshots').where({ user_id: a.seller_id }).first();
  const sellerRating = { avg: Number(snap?.avg_rating ?? 0), count: Number(snap?.review_count ?? 0) };
  const { seller_id, product_id, increment_rule_id, internalId, ...pub } = a;
  void seller_id; void product_id; void increment_rule_id; void internalId;
  return { ...pub, imageUrl: primary ? productImageUrl(primary.storage_key) : null, images, watching, sellerRating, minNextBidMinor: minNext, sellerBadges, eligibility, serverTime: new Date().toISOString() };
}

export async function searchAuctions(term: string, limit = 20) {
  if (!term || term.length < 2) return { items: [] };
  const rows = await db('auctions as a')
    .join('listing_versions as lv', 'lv.id', 'a.listing_version_id')
    .whereIn('a.status', ['LIVE', 'SCHEDULED'])
    .whereRaw('MATCH(lv.title, lv.description) AGAINST (? IN NATURAL LANGUAGE MODE)', [term])
    .select('a.public_id as id', 'a.status', 'a.current_price_minor as currentPriceMinor', 'a.end_at as endAt', 'lv.title')
    .limit(Math.min(limit, 50));
  return { items: rows };
}

export async function addWatch(userId: number, auctionPid: string) {
  const a = await db<{ id: number; public_id: string }>('auctions').where({ public_id: auctionPid }).first();
  if (!a) throw ApiError.notFound('Auction not found');
  await db('watchlists').insert({ user_id: userId, auction_id: a.id }).onConflict(['user_id', 'auction_id']).ignore();
  return { watching: true };
}
export async function removeWatch(userId: number, auctionPid: string) {
  const a = await db<{ id: number; public_id: string }>('auctions').where({ public_id: auctionPid }).first();
  if (a) await db('watchlists').where({ user_id: userId, auction_id: a.id }).del();
  return { watching: false };
}
export async function listWatch(userId: number) {
  const rows = await db('watchlists as w')
    .join('auctions as a', 'a.id', 'w.auction_id')
    .join('listing_versions as lv', 'lv.id', 'a.listing_version_id')
    .where('w.user_id', userId)
    .orderBy('w.created_at', 'desc')
    .select('a.public_id as id', 'a.product_id as productId', 'a.status', 'a.current_price_minor as currentPriceMinor', 'a.end_at as endAt', 'lv.title');
  const imageMap = await primaryImageUrls(rows.map((r) => r.productId));
  return rows.map(({ productId, ...r }) => ({ ...r, imageUrl: imageMap.get(productId) ?? null }));
}

/**
 * Public bid history for an auction: most-recent bids with an anonymized bidder
 * label (stable per auction — "Bidder 1", "Bidder 2"…, ordered by first appearance;
 * the viewer's own bids are labelled "You"). Amounts and times only — never identities.
 */
export async function listAuctionBids(auctionPid: string, viewerId?: number, limit = 20) {
  const a = await db<{ id: number; public_id: string }>('auctions').where({ public_id: auctionPid }).first();
  if (!a) throw ApiError.notFound('Auction not found');
  const rows = await db('bids')
    .where({ auction_id: a.id })
    .orderBy('sequence_no', 'desc')
    .limit(Math.min(Math.max(limit, 1), 50))
    .select('public_id as id', 'bidder_id', 'amount_minor as amountMinor', 'is_auto as isAuto', 'placed_at as placedAt', 'status', 'sequence_no');
  // Stable anonymized label per bidder within this auction, numbered by first appearance
  // (bids come newest-first, so walk ascending to assign numbers, then keep display order).
  const order: number[] = [];
  for (const r of [...rows].reverse()) if (!order.includes(r.bidder_id)) order.push(r.bidder_id);
  const label = new Map(order.map((bid, i) => [bid, `Bidder ${i + 1}`]));
  return {
    items: rows.map((r) => ({
      id: r.id,
      amountMinor: r.amountMinor,
      isAuto: Boolean(r.isAuto),
      placedAt: r.placedAt,
      status: r.status,
      bidder: viewerId && r.bidder_id === viewerId ? 'You' : (label.get(r.bidder_id) ?? 'Bidder'),
      mine: Boolean(viewerId && r.bidder_id === viewerId),
    })),
  };
}

/** A seller's own auctions with title, status and live figures. */
export async function listMyAuctions(sellerId: number) {
  return db('auctions as a')
    .where({ 'a.seller_id': sellerId })
    .join('listing_versions as lv', 'lv.id', 'a.listing_version_id')
    .orderBy('a.id', 'desc')
    .limit(100)
    .select('a.public_id as id', 'a.status', 'a.outcome', 'lv.title', 'a.current_price_minor as currentPriceMinor', 'a.bid_count as bidCount', 'a.end_at as endAt');
}
