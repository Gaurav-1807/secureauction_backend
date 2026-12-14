import type { Knex } from 'knex';
import { db } from '../config/database';

export interface UserRow {
  id: number;
  public_id: string;
  email: string;
  email_verified_at: Date | null;
  phone_e164: string | null;
  phone_verified_at: Date | null;
  password_hash: string | null;
  password_updated_at: Date | null;
  last_login_at: Date | null;
  status: string;
  trust_level: number;
  mfa_enabled: number;
  created_at: Date;
}

const q = (trx?: Knex.Transaction) => (trx ?? db)<UserRow>('users');

export const userRepository = {
  findByEmail: (email: string, trx?: Knex.Transaction) => q(trx).where({ email: email.toLowerCase() }).first(),
  findById: (id: number, trx?: Knex.Transaction) => q(trx).where({ id }).first(),
  findByPublicId: (publicId: string, trx?: Knex.Transaction) => q(trx).where({ public_id: publicId }).first(),
  async insert(data: Partial<UserRow>, trx?: Knex.Transaction): Promise<number> {
    const [id] = await q(trx).insert(data);
    return id as number;
  },
  update: (id: number, data: Partial<UserRow>, trx?: Knex.Transaction) => q(trx).where({ id }).update(data),
};
