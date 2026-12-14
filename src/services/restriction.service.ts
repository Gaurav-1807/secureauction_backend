import { db, withTransaction } from '../config/database';
import { writeAudit } from './audit.service';

export async function addRestriction(input: {
  userId: number; type: string; reason: string; endsAt?: Date | null; createdBy: number;
}, existingTrx?: import('knex').Knex.Transaction) {
  const run = async (trx: import('knex').Knex.Transaction) => {
    await trx('account_restrictions').insert({
      user_id: input.userId, type: input.type, reason: input.reason, ends_at: input.endsAt ?? null, created_by: input.createdBy,
    });
    if (input.type === 'FULL_SUSPENSION') {
      await trx('users').where({ id: input.userId }).update({ status: 'SUSPENDED' });
    }
    await writeAudit({ actorUserId: input.createdBy, permission: 'user:restrict', action: 'user.restricted', entityType: 'user', entityId: input.userId, newValue: input.type, reason: input.reason }, trx);
  };
  if (existingTrx) { await run(existingTrx); return; }
  await withTransaction(run);
}

export async function liftRestriction(restrictionId: number, liftedBy: number, reason: string) {
  await withTransaction(async (trx) => {
    const r = await trx<{ id: number; user_id: number; type: string }>('account_restrictions').where({ id: restrictionId }).first();
    if (!r) return;
    await trx('account_restrictions').where({ id: restrictionId }).update({ lifted_by: liftedBy, lifted_at: new Date() });
    if (r.type === 'FULL_SUSPENSION') {
      const others = await trx('account_restrictions')
        .where({ user_id: r.user_id, type: 'FULL_SUSPENSION' })
        .whereNull('lifted_at')
        .whereNot({ id: restrictionId })
        .first();
      if (!others) await trx('users').where({ id: r.user_id }).update({ status: 'ACTIVE' });
    }
    await writeAudit({ actorUserId: liftedBy, permission: 'user:restrict', action: 'user.restriction_lifted', entityType: 'user', entityId: r.user_id, reason }, trx);
  });
}

export async function activeRestrictions(userId: number, trx?: import('knex').Knex.Transaction): Promise<string[]> {
  const rows = await (trx ?? db)('account_restrictions')
    .where({ user_id: userId })
    .whereNull('lifted_at')
    .andWhere((b) => b.whereNull('ends_at').orWhere('ends_at', '>', new Date()))
    .pluck('type');
  return rows as string[];
}

export async function hasRestriction(userId: number, type: string): Promise<boolean> {
  return (await activeRestrictions(userId)).includes(type);
}
