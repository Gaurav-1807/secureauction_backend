import { authenticator } from 'otplib';
import { db, withTransaction } from '../config/database';
import { encryptField, decryptField } from '../common/encryption';
import { randomToken, sha256 } from '../common/crypto';
import { userRepository } from '../repositories/user.repository';
import { ApiError } from '../common/problem';
import { writeAudit } from './audit.service';

export interface MfaEnrollment {
  otpauthUri: string;
  secret: string;
}

/** Begin enrolment: generate a secret and the otpauth URI (frontend renders the QR). */
export async function enrollMfa(userId: number, email: string): Promise<MfaEnrollment> {
  const secret = authenticator.generateSecret();
  await db('mfa_secrets')
    .insert({ user_id: userId, secret_enc: encryptField(secret) })
    .onConflict('user_id')
    .merge({ secret_enc: encryptField(secret), enabled_at: null });
  const otpauthUri = authenticator.keyuri(email, 'Secure Auction', secret);
  return { otpauthUri, secret };
}

/** Confirm enrolment with a code, enable MFA, and return one-time recovery codes. */
export async function confirmMfa(userId: number, code: string): Promise<string[]> {
  const row = await db<{ user_id: number; secret_enc: string }>('mfa_secrets').where({ user_id: userId }).first();
  if (!row) throw ApiError.badRequest('MFA_NOT_STARTED', 'Start MFA enrolment first');
  const secret = decryptField(row.secret_enc);
  if (!authenticator.verify({ token: code, secret })) throw ApiError.badRequest('MFA_INVALID', 'Invalid code');

  const codes = Array.from({ length: 10 }, () => randomToken(6).slice(0, 10).toUpperCase());
  await withTransaction(async (trx) => {
    await trx('mfa_secrets').where({ user_id: userId }).update({ enabled_at: new Date() });
    await userRepository.update(userId, { mfa_enabled: 1 }, trx);
    await trx('mfa_recovery_codes').where({ user_id: userId }).del();
    await trx('mfa_recovery_codes').insert(codes.map((c) => ({ user_id: userId, code_hash: sha256(c) })));
    await writeAudit({ actorUserId: userId, action: 'mfa.enabled', entityType: 'user', entityId: userId }, trx);
  });
  return codes;
}

/** Disable MFA — requires a valid current TOTP or recovery code so a hijacked
 *  session (with no authenticator) can't silently turn two-factor off. */
export async function disableMfa(userId: number, code: string): Promise<void> {
  const ok = await verifyMfa(userId, code);
  if (!ok) throw ApiError.badRequest('MFA_INVALID', 'Enter a valid authenticator or recovery code to turn off two-factor authentication');
  await withTransaction(async (trx) => {
    await trx('mfa_secrets').where({ user_id: userId }).del();
    await trx('mfa_recovery_codes').where({ user_id: userId }).del();
    await userRepository.update(userId, { mfa_enabled: 0 }, trx);
    await writeAudit({ actorUserId: userId, action: 'mfa.disabled', entityType: 'user', entityId: userId }, trx);
  });
}

/** Verify a TOTP code or consume a recovery code. */
export async function verifyMfa(userId: number, code: string): Promise<boolean> {
  const row = await db<{ user_id: number; secret_enc: string; enabled_at: Date | null }>('mfa_secrets').where({ user_id: userId }).first();
  if (!row?.enabled_at) return false;
  const secret = decryptField(row.secret_enc);
  if (authenticator.verify({ token: code, secret })) return true;
  // recovery code fallback
  const rc = await db<{ id: number; user_id: number; code_hash: string }>('mfa_recovery_codes')
    .where({ user_id: userId, code_hash: sha256(code.toUpperCase()) })
    .whereNull('used_at')
    .first();
  if (rc) {
    await db('mfa_recovery_codes').where({ id: rc.id }).update({ used_at: new Date() });
    return true;
  }
  return false;
}
