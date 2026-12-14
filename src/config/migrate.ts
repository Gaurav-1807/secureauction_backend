import { db } from './database';
import { logger } from './logger';

/** Apply all pending migrations. Uses the Knex programmatic API (no npm on PATH needed). */
export async function runFileMigrations(): Promise<void> {
  const [batch, applied] = await db.migrate.latest();
  if (Array.isArray(applied) && applied.length > 0) {
    logger.info('[migrate] applied migrations', { batch, applied });
  } else {
    logger.info('[migrate] no pending migrations');
  }
}
