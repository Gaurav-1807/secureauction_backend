import { db } from '../config/database';
import { publicId } from '../utils/ids';
import { writeAudit } from './audit.service';
import { logger } from '../config/logger';

const FLAG_THRESHOLD = 50; // score at/above this opens a fraud flag for Trust & Safety

/** Record an explainable risk signal for a user, then recompute their score. */
export async function recordSignal(userId: number, ruleKey: string, opts: { auctionId?: number; details?: Record<string, unknown> } = {}): Promise<void> {
  const rule = await db<{ key: string; weight: number; decay_days: number; severity: string; enabled: number }>('risk_rules').where({ key: ruleKey }).first();
  if (!rule || !rule.enabled) return;
  const expiresAt = new Date(Date.now() + rule.decay_days * 86400 * 1000);
  await db('risk_signals').insert({ user_id: userId, auction_id: opts.auctionId ?? null, rule_key: ruleKey, points: rule.weight, details: opts.details ? JSON.stringify(opts.details) : null, expires_at: expiresAt });
  await recomputeRiskScore(userId);
}

/** Sum non-expired signal points (0..100), store history, and open a flag past the threshold. */
export async function recomputeRiskScore(userId: number): Promise<number> {
  const rows = await db('risk_signals').where({ user_id: userId }).where('expires_at', '>', new Date()).select('rule_key', 'points');
  const raw = rows.reduce((s, r) => s + Number(r.points), 0);
  const score = Math.max(0, Math.min(100, raw));
  const user = await db<{ id: number; risk_score: number }>('users').where({ id: userId }).first();
  if (user && Number(user.risk_score) !== score) {
    await db('users').where({ id: userId }).update({ risk_score: score });
    const reasons = rows.map((r) => ({ rule: r.rule_key, points: Number(r.points) }));
    await db('risk_score_history').insert({ user_id: userId, score, reasons: JSON.stringify(reasons) });
    if (score >= FLAG_THRESHOLD) await raiseFlag(userId, 'HIGH_RISK_SCORE', score >= 75 ? 'HIGH' : 'MEDIUM', score);
  }
  return score;
}

/** Open a fraud flag for review. Soft action only — hard actions always need a human. De-dupes open flags of a type. */
export async function raiseFlag(userId: number | null, type: string, severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL', score = 0, refs: { auctionId?: number; orderId?: number } = {}): Promise<void> {
  const open = await db('fraud_flags').where({ user_id: userId, type, status: 'OPEN' }).first();
  if (open) {
    await db('fraud_flags').where({ id: open.id }).update({ severity, score });
    return;
  }
  await db('fraud_flags').insert({ public_id: publicId(), user_id: userId, auction_id: refs.auctionId ?? null, order_id: refs.orderId ?? null, type, severity, score, status: 'OPEN' });
  logger.info('[risk] fraud flag raised', { userId, type, severity });
}

// --- detectors (called from domain flows, after commit) ---

export async function onBidPlaced(bidderId: number, auctionId: number, isHighValue: boolean): Promise<void> {
  try {
    const oneMinAgo = new Date(Date.now() - 60_000);
    const recent = Number((await db('bids').where({ bidder_id: bidderId }).where('placed_at', '>', oneMinAgo).count<{ c: number }[]>('* as c'))[0]?.c ?? 0);
    if (recent > 15) await recordSignal(bidderId, 'suspicious_bidding', { auctionId, details: { bidsLastMinute: recent } });
    if (isHighValue) {
      const user = await db<{ id: number; created_at: Date }>('users').where({ id: bidderId }).first();
      if (user && Date.now() - new Date(user.created_at).getTime() < 86400_000) {
        await recordSignal(bidderId, 'new_account_high_value', { auctionId });
      }
    }
  } catch (err) {
    logger.warn('[risk] onBidPlaced detector failed', { error: err instanceof Error ? err.message : String(err) });
  }
}

export async function onBuyerDefault(buyerId: number, orderId: number): Promise<void> {
  await recordSignal(buyerId, 'payment_default', { details: { orderId } });
}
export async function onSellerNonDelivery(sellerId: number, orderId: number): Promise<void> {
  await recordSignal(sellerId, 'seller_non_delivery', { details: { orderId } });
}

/** Recompute scores for users with signals so expired signals decay the score even without a new event. */
export async function decayRiskScores(): Promise<number> {
  const users = (await db('users').where('risk_score', '>', 0).pluck('id')) as number[];
  for (const uid of users) await recomputeRiskScore(uid);
  return users.length;
}

export async function listFlags(status = 'OPEN') {
  return db('fraud_flags as f').leftJoin('users as u', 'u.id', 'f.user_id')
    .where('f.status', status)
    .select('f.public_id as id', 'f.type', 'f.severity', 'f.score', 'f.status', 'u.email', 'f.created_at')
    .orderBy('f.score', 'desc').limit(100);
}

export async function reviewFlag(adminId: number, flagPid: string, decision: 'CONFIRMED' | 'DISMISSED', notes: string) {
  const flag = await db('fraud_flags').where({ public_id: flagPid }).first();
  if (!flag) return { ok: false };
  await db('fraud_flags').where({ id: flag.id }).update({ status: decision, resolved_by: adminId, resolved_at: new Date(), notes });
  await writeAudit({ actorUserId: adminId, permission: 'risk:review', action: 'fraud_flag.reviewed', entityType: 'fraud_flag', entityId: flag.id, newValue: { decision } });
  return { status: decision };
}

export async function userRiskProfile(userId: number) {
  const user = await db<{ id: number; risk_score: number; reputation_score: number }>('users').where({ id: userId }).first();
  const signals = await db('risk_signals').where({ user_id: userId }).where('expires_at', '>', new Date()).select('rule_key', 'points', 'created_at');
  return { riskScore: Number(user?.risk_score ?? 0), reputationScore: Number(user?.reputation_score ?? 0), signals };
}
