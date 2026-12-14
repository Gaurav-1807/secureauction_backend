import type { Knex } from 'knex';
import { db } from '../config/database';

export const tokenRepository = {
  insertEmailToken: (data: Record<string, unknown>, trx?: Knex.Transaction) => (trx ?? db)('email_tokens').insert(data),
  findEmailToken: (tokenHash: string, purpose: string, trx?: Knex.Transaction) =>
    (trx ?? db)('email_tokens').where({ token_hash: tokenHash, purpose }).whereNull('consumed_at').first(),
  consumeEmailToken: (id: number, trx?: Knex.Transaction) =>
    (trx ?? db)('email_tokens').where({ id }).update({ consumed_at: db.fn.now() }),

  insertOtp: (data: Record<string, unknown>, trx?: Knex.Transaction) => (trx ?? db)('otp_challenges').insert(data),
  latestOtp: (userId: number, purpose: string, trx?: Knex.Transaction) =>
    (trx ?? db)('otp_challenges').where({ user_id: userId, purpose }).whereNull('consumed_at').orderBy('id', 'desc').first(),
  bumpOtpAttempts: (id: number, trx?: Knex.Transaction) => (trx ?? db)('otp_challenges').where({ id }).increment('attempts', 1),
  consumeOtp: (id: number, trx?: Knex.Transaction) => (trx ?? db)('otp_challenges').where({ id }).update({ consumed_at: db.fn.now() }),
};
