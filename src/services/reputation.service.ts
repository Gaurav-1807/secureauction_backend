import { db } from '../config/database';
import { ApiError } from '../common/problem';
import { writeAudit } from './audit.service';

/** Only participants of a COMPLETED order may review the counterpart. */
export async function createReview(reviewerId: number, orderPid: string, input: { rating: number; comment?: string }) {
  if (input.rating < 1 || input.rating > 5) throw ApiError.badRequest('BAD_RATING', 'Rating must be 1–5');
  const o = await db('orders').where({ public_id: orderPid }).first();
  if (!o) throw ApiError.notFound('Order not found');
  if (o.status !== 'COMPLETED') throw ApiError.badRequest('NOT_COMPLETED', 'You can only review a completed order');
  if (o.buyer_id !== reviewerId && o.seller_id !== reviewerId) throw ApiError.forbidden('Not your order');
  const revieweeId = reviewerId === o.buyer_id ? o.seller_id : o.buyer_id;
  const role = reviewerId === o.buyer_id ? 'AS_BUYER' : 'AS_SELLER';
  const existing = await db('reviews').where({ order_id: o.id, reviewer_id: reviewerId }).first();
  if (existing) throw ApiError.conflict('ALREADY_REVIEWED', 'You already reviewed this order');
  await db('reviews').insert({ order_id: o.id, reviewer_id: reviewerId, reviewee_id: revieweeId, role, rating: input.rating, comment: input.comment ?? null });
  await recomputeReputation(revieweeId);
  await writeAudit({ actorUserId: reviewerId, action: 'review.created', entityType: 'user', entityId: revieweeId, newValue: { rating: input.rating } });
  return { ok: true };
}

export async function recomputeReputation(userId: number) {
  const avgRow = await db('reviews').where({ reviewee_id: userId, status: 'PUBLISHED' }).avg<{ a: number | null }[]>('rating as a');
  const cntRow = await db('reviews').where({ reviewee_id: userId, status: 'PUBLISHED' }).count<{ c: number }[]>('* as c');
  const avg = Number(avgRow[0]?.a ?? 0);
  const reviewCount = Number(cntRow[0]?.c ?? 0);
  const completed = Number((await db('orders').where((b) => b.where('buyer_id', userId).orWhere('seller_id', userId)).where('status', 'COMPLETED').count<{ c: number }[]>('* as c'))[0]?.c ?? 0);
  const disputesLost = Number((await db('disputes as d').where('d.respondent_id', userId).where('d.status', 'RESOLVED').whereIn('d.resolution', ['REFUND_FULL', 'REFUND_PARTIAL']).count<{ c: number }[]>('* as c'))[0]?.c ?? 0);
  await db('reputation_snapshots').insert({ user_id: userId, completed_orders: completed, disputes_lost: disputesLost, avg_rating: avg, review_count: reviewCount, computed_at: new Date() })
    .onConflict('user_id').merge({ completed_orders: completed, disputes_lost: disputesLost, avg_rating: avg, review_count: reviewCount, computed_at: new Date() });
  // reputation score: rating-driven, lightly penalised by disputes lost (kept separate from risk)
  const reputation = Math.max(0, Math.min(100, Math.round(avg * 20 - disputesLost * 5)));
  await db('users').where({ id: userId }).update({ reputation_score: reputation });
  return { avgRating: avg, completedOrders: completed, reputation };
}

export async function publicProfile(userPid: string) {
  const u = await db<{ id: number; public_id: string; trust_level: number; created_at: Date }>('users').where({ public_id: userPid }).first();
  if (!u) throw ApiError.notFound('User not found');
  const snap = await db('reputation_snapshots').where({ user_id: u.id }).first();
  const badges: string[] = [];
  if (u.trust_level >= 2) badges.push('Identity verified');
  if (u.trust_level >= 4) badges.push('High-value seller approved');
  if ((snap?.completed_orders ?? 0) >= 10) badges.push('Established seller');
  const recent = await db('reviews').where({ reviewee_id: u.id, status: 'PUBLISHED' }).orderBy('id', 'desc').limit(10).select('rating', 'comment', 'role', 'created_at');
  return {
    id: u.public_id,
    memberSince: u.created_at,
    badges,
    avgRating: Number(snap?.avg_rating ?? 0),
    reviewCount: Number(snap?.review_count ?? 0),
    completedOrders: Number(snap?.completed_orders ?? 0),
    reviews: recent,
  };
}
