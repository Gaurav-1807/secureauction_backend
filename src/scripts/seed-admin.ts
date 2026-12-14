import { db, closeDatabaseConnection } from '../config/database';
import { logger } from '../config/logger';
import { publicId } from '../utils/ids';
import { hashPassword } from '../common/password';
import { roleRepository } from '../repositories/role.repository';

/** Bootstrap a SUPER_ADMIN. Usage: tsx src/scripts/seed-admin.ts <email> <password> */
async function main() {
  const email = (process.argv[2] ?? 'admin@secureauction.local').toLowerCase();
  const password = process.argv[3] ?? 'ChangeMeNow!2026';
  const existing = await db('users').where({ email }).first();
  if (existing) {
    logger.info('[seed-admin] admin already exists', { email });
    await closeDatabaseConnection();
    return;
  }
  const userId = await db('users').insert({
    public_id: publicId(),
    email,
    password_hash: await hashPassword(password),
    status: 'ACTIVE',
    email_verified_at: new Date(),
    trust_level: 4,
  }).then((r) => r[0] as number);
  await db('user_profiles').insert({ user_id: userId, display_name: 'Platform Admin' });
  const roleId = await roleRepository.roleIdByName('SUPER_ADMIN');
  if (roleId) await roleRepository.grant(userId, roleId, null);
  // grant every permission to SUPER_ADMIN if not already mapped
  const perms = await db('permissions').pluck('id');
  if (roleId) {
    await db('role_permissions')
      .insert(perms.map((pid: number) => ({ role_id: roleId, permission_id: pid })))
      .onConflict(['role_id', 'permission_id'])
      .ignore();
  }
  logger.info('[seed-admin] created SUPER_ADMIN', { email });
  await closeDatabaseConnection();
}
main().catch(async (e) => {
  logger.error('[seed-admin] failed', { error: e instanceof Error ? e.message : String(e) });
  await closeDatabaseConnection();
  process.exit(1);
});
