import { db, closeDatabaseConnection } from '../config/database';
import { logger } from '../config/logger';

/**
 * Refresh demo data so the marketplace looks alive and shows off Buy It Now.
 *  1. Revives up to N unsold, order-free CLOSED auctions back to LIVE with a fresh
 *     future end time (the running sweeper will close them again when they expire).
 *  2. Gives every LIVE auction that lacks one a Buy It Now price (~2× the going price).
 * Idempotent: re-running simply tops the pool back up.
 *
 * Usage: tsx src/scripts/refresh-demo.ts [reviveCount=12]
 */
async function main() {
  const reviveCount = Number(process.argv[2] ?? 12);
  const now = Date.now();

  // 1) Revive unsold, order-free closed auctions.
  const revivable = await db('auctions as a')
    .where('a.status', 'CLOSED')
    .whereIn('a.outcome', ['UNSOLD_NO_BIDS', 'UNSOLD_RESERVE'])
    .whereNotExists(function () { this.select('*').from('orders as o').whereRaw('o.auction_id = a.id'); })
    .orderBy('a.closed_at', 'desc')
    .limit(reviveCount)
    .select('a.id', 'a.start_price_minor', 'a.current_price_minor');

  let revived = 0;
  for (const a of revivable) {
    const endAt = new Date(now + (1 + Math.floor(Math.random() * 6)) * 86_400_000 + Math.floor(Math.random() * 12) * 3_600_000);
    await db('auctions').where({ id: a.id }).update({
      status: 'LIVE',
      outcome: null,
      winner_id: null,
      winning_bid_id: null,
      closed_at: null,
      start_at: new Date(now - 3_600_000),
      end_at: endAt,
      close_version: db.raw('close_version + 1'),
    });
    revived++;
  }

  // 2) Seed Buy It Now on LIVE auctions missing one (~2× the current/start price, rounded to ₹100).
  const liveNoBuyNow = await db('auctions')
    .where({ status: 'LIVE' })
    .andWhere((q) => q.whereNull('buy_now_price_minor').orWhere('buy_now_price_minor', 0))
    .select('id', 'start_price_minor', 'current_price_minor', 'bid_count');

  let priced = 0;
  for (const a of liveNoBuyNow) {
    const base = a.bid_count > 0 ? Number(a.current_price_minor) : Number(a.start_price_minor);
    const buyNow = Math.max(base * 2, base + 100_00); // at least ₹100 above, else 2×
    const rounded = Math.ceil(buyNow / 10_000) * 10_000; // round to nearest ₹100
    await db('auctions').where({ id: a.id }).update({ buy_now_price_minor: rounded });
    priced++;
  }

  logger.info('[refresh-demo] done', { revived, buyNowPriced: priced });
  await closeDatabaseConnection();
}

main().catch(async (e) => {
  logger.error('[refresh-demo] failed', { error: (e as Error).message });
  await closeDatabaseConnection();
  process.exit(1);
});
