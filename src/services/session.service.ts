import type { Knex } from 'knex';
import { randomToken, sha256 } from '../common/crypto';
import { publicId } from '../utils/ids';
import { env } from '../config/env';
import { sessionRepository, type SessionRow } from '../repositories/session.repository';
import { getRedis } from '../config/redis';

/** Invalidate all outstanding ACCESS tokens for a user (checked in `authenticate`). */
export async function revokeUserTokens(userId: number): Promise<void> {
  await getRedis().set(`revoke:user:${userId}`, String(Date.now()), 'EX', 86400);
}

export interface IssuedSession {
  refreshToken: string;
  sessionId: number;
  familyId: string;
  publicId: string;
}

/** Create a session row and return the raw refresh token (stored only as a hash). */
export async function issueSession(
  userId: number,
  ctx: { ip?: string; userAgent?: string; familyId?: string },
  trx?: Knex.Transaction,
): Promise<IssuedSession> {
  const refreshToken = randomToken(32);
  const familyId = ctx.familyId ?? publicId();
  const pid = publicId();
  const expiresAt = new Date(Date.now() + env.REFRESH_TTL_DAYS * 86400 * 1000);
  const sessionId = await sessionRepository.insert(
    {
      public_id: pid,
      user_id: userId,
      refresh_token_hash: sha256(refreshToken),
      family_id: familyId,
      ip: ctx.ip ?? null,
      user_agent: ctx.userAgent ?? null,
      last_used_at: new Date(),
      expires_at: expiresAt,
    },
    trx,
  );
  return { refreshToken, sessionId, familyId, publicId: pid };
}

/** Rotate: revoke the old session, issue a new one in the same family. */
export async function rotateSession(
  old: SessionRow,
  ctx: { ip?: string; userAgent?: string },
  trx?: Knex.Transaction,
): Promise<IssuedSession> {
  await sessionRepository.update(old.id, { revoked_at: new Date(), revoked_reason: 'rotated' }, trx);
  return issueSession(old.user_id, { ...ctx, familyId: old.family_id }, trx);
}
