import type { Knex } from 'knex';
import { db } from '../config/database';
import { writeAudit } from './audit.service';

/**
 * Derive trust level from verified facts:
 *  L0 registered · L1 email+phone · L2 identity approved · L3 +address+payment · L4 +enhanced.
 * Sets the exact computed level and records history on change.
 */
export async function recomputeTrustLevel(userId: number, changedBy?: number, reason = 'auto-recompute', trx?: Knex.Transaction): Promise<number> {
  const q = trx ?? db;
  const user = await q<{ id: number; trust_level: number; email_verified_at: Date | null; phone_verified_at: Date | null }>('users')
    .where({ id: userId })
    .first();
  if (!user) return 0;

  const approved = (await q('verification_requests')
    .where({ user_id: userId, status: 'APPROVED' })
    .pluck('type')) as string[];
  const has = (t: string) => approved.includes(t);

  let level = 0;
  if (user.email_verified_at && user.phone_verified_at) level = 1;
  if (level >= 1 && has('IDENTITY')) level = 2;
  if (level >= 2 && has('ADDRESS') && has('PAYMENT_METHOD')) level = 3;
  if (level >= 3 && has('ENHANCED')) level = 4;

  if (level !== user.trust_level) {
    await q('users').where({ id: userId }).update({ trust_level: level });
    await q('trust_level_history').insert({ user_id: userId, from_level: user.trust_level, to_level: level, reason, changed_by: changedBy ?? null });
    await writeAudit({ actorUserId: changedBy, action: 'user.trust_level_changed', entityType: 'user', entityId: userId, oldValue: user.trust_level, newValue: level, reason }, trx);
  }
  return level;
}
