import type { Knex } from 'knex';
import { db } from '../config/database';

export const roleRepository = {
  async roleIdByName(name: string, trx?: Knex.Transaction): Promise<number | undefined> {
    const row = await (trx ?? db)<{ id: number; name: string }>('roles').where({ name }).first();
    return row?.id;
  },
  async grant(userId: number, roleId: number, grantedBy: number | null, trx?: Knex.Transaction): Promise<void> {
    await (trx ?? db)('user_roles').insert({ user_id: userId, role_id: roleId, granted_by: grantedBy }).onConflict(['user_id', 'role_id']).ignore();
  },
  async rolesForUser(userId: number, trx?: Knex.Transaction): Promise<string[]> {
    const rows = await (trx ?? db)('user_roles as ur')
      .join('roles as r', 'r.id', 'ur.role_id')
      .where('ur.user_id', userId)
      .pluck('r.name');
    return rows as string[];
  },
  async permissionsForUser(userId: number, trx?: Knex.Transaction): Promise<string[]> {
    const rows = await (trx ?? db)('user_roles as ur')
      .join('role_permissions as rp', 'rp.role_id', 'ur.role_id')
      .join('permissions as p', 'p.id', 'rp.permission_id')
      .where('ur.user_id', userId)
      .distinct()
      .pluck('p.key');
    return rows as string[];
  },
};
