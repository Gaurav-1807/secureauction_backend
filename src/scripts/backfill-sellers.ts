/**
 * One-off backfill: every user who already created a product (before seller onboarding existed)
 * gets an APPROVED seller_profile and the SELLER role, so the new seller gate does not lock them out.
 * Idempotent — safe to run repeatedly.
 */
import { db, closeDatabaseConnection } from '../config/database';
import { logger } from '../config/logger';
import { publicId } from '../utils/ids';
import { roleRepository } from '../repositories/role.repository';

async function main() {
  const sellerRoleId = await roleRepository.roleIdByName('SELLER');
  const rows = (await db('products').distinct('seller_id').pluck('seller_id')) as number[];
  let created = 0;
  for (const userId of rows) {
    const user = await db('users').where({ id: userId }).first();
    if (!user) continue;
    if (sellerRoleId) await roleRepository.grant(userId, sellerRoleId, null);
    const exists = await db('seller_profiles').where({ user_id: userId }).first();
    if (exists) continue;
    const name = (user.email as string).split('@')[0];
    await db('seller_profiles').insert({
      public_id: publicId(),
      user_id: userId,
      display_name: name,
      legal_name: `${name} (legacy seller)`,
      business_type: 'INDIVIDUAL',
      status: 'APPROVED',
      country: 'IN',
      contact_email: user.email,
      submitted_at: new Date(),
      reviewed_at: new Date(),
      decision_reason: 'Backfilled — active seller prior to onboarding',
    });
    created++;
  }
  logger.info('[backfill-sellers] done', { sellers: rows.length, profilesCreated: created });
  await closeDatabaseConnection();
}
main().catch(async (e) => {
  logger.error('[backfill-sellers] failed', { error: e instanceof Error ? e.message : String(e) });
  await closeDatabaseConnection();
  process.exit(1);
});
