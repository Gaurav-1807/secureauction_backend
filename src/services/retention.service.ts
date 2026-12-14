import { db } from '../config/database';
import { storage } from './providers/storage';
import { getSetting } from './settings.service';
import { logger } from '../config/logger';

/** Purge KYC document bytes past the retention window (default 180 days after decision). */
export async function purgeExpiredKyc(): Promise<number> {
  const days = await getSetting<number>('retention.kyc_days', 180);
  const cutoff = new Date(Date.now() - days * 86400 * 1000);
  const docs = await db('kyc_documents').whereNull('purged_at').where('uploaded_at', '<', cutoff).select('id', 'storage_key');
  for (const d of docs) {
    await storage.remove(d.storage_key);
    await db('kyc_documents').where({ id: d.id }).update({ purged_at: new Date(), number_enc: null });
  }
  if (docs.length) logger.info('[retention] purged KYC documents', { count: docs.length });
  return docs.length;
}

/** Pseudonymise a user on erasure request while keeping financial/audit records for statutory periods. */
export async function anonymiseUser(userId: number): Promise<void> {
  await db('users').where({ id: userId }).update({ email: `deleted-${userId}@anon.invalid`, phone_e164: null, status: 'DELETED', deleted_at: new Date() });
  await db('user_profiles').where({ user_id: userId }).update({ display_name: 'Deleted user', legal_name_enc: null, avatar_key: null, bio: null });
  logger.info('[retention] user anonymised', { userId });
}
