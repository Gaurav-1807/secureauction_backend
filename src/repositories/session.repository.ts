import type { Knex } from 'knex';
import { db } from '../config/database';

export interface SessionRow {
  id: number;
  public_id: string;
  user_id: number;
  refresh_token_hash: string;
  family_id: string;
  device_label: string | null;
  ip: string | null;
  user_agent: string | null;
  last_used_at: Date | null;
  expires_at: Date;
  revoked_at: Date | null;
  revoked_reason: string | null;
  created_at: Date;
}

const q = (trx?: Knex.Transaction) => (trx ?? db)<SessionRow>('sessions');

export const sessionRepository = {
  findByHash: (hash: string, trx?: Knex.Transaction) => q(trx).where({ refresh_token_hash: hash }).first(),
  async insert(data: Partial<SessionRow>, trx?: Knex.Transaction): Promise<number> {
    const [id] = await q(trx).insert(data);
    return id as number;
  },
  update: (id: number, data: Partial<SessionRow>, trx?: Knex.Transaction) => q(trx).where({ id }).update(data),
  revokeFamily: (familyId: string, reason: string, trx?: Knex.Transaction) =>
    q(trx).where({ family_id: familyId }).whereNull('revoked_at').update({ revoked_at: db.fn.now(), revoked_reason: reason }),
  revokeAllForUser: (userId: number, reason: string, trx?: Knex.Transaction) =>
    q(trx).where({ user_id: userId }).whereNull('revoked_at').update({ revoked_at: db.fn.now(), revoked_reason: reason }),
  listActiveForUser: (userId: number, trx?: Knex.Transaction) =>
    q(trx).where({ user_id: userId }).whereNull('revoked_at').orderBy('last_used_at', 'desc'),
};
