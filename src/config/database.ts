import knexFactory, { Knex } from 'knex';
import { env } from './env';
import { logger } from './logger';

// knexfile.js is plain JS (shared with the Knex CLI); type it as a config map.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const knexConfig = require('../../knexfile') as Record<string, Knex.Config>;
const config: Knex.Config =
  knexConfig[env.NODE_ENV] ?? knexConfig.development ?? { client: 'mysql2', connection: env.DATABASE_URL };

/** Shared query builder / connection pool (mysql2 under the hood). */
export const db: Knex = knexFactory(config);

export async function testDatabaseConnection(): Promise<boolean> {
  try {
    await db.raw('SELECT 1');
    logger.info('[db] connection ok');
    return true;
  } catch (err) {
    logger.error('[db] connection failed', { error: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

export async function closeDatabaseConnection(): Promise<void> {
  await db.destroy();
}

/**
 * Run `fn` inside a transaction. Services own transactions through this helper;
 * repositories receive the `trx` handle and never open their own.
 */
export async function withTransaction<T>(fn: (trx: Knex.Transaction) => Promise<T>): Promise<T> {
  return db.transaction(fn);
}
