import mysql from 'mysql2/promise';
import { env } from '../config/env';
import { logger } from '../config/logger';

/** Create the target database if it does not exist (dev/CI convenience). */
async function main() {
  const url = new URL(env.DATABASE_URL);
  const dbName = url.pathname.replace(/^\//, '');
  url.pathname = '/';
  const conn = await mysql.createConnection(url.toString());
  await conn.query(`CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  logger.info(`[db:setup] ensured database ${dbName}`);
  await conn.end();
}
main().catch((e) => {
  logger.error('[db:setup] failed', { error: e instanceof Error ? e.message : String(e) });
  process.exit(1);
});
