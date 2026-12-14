import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { env } from '../config/env';
import { logger } from '../config/logger';

/** Export the migrated schema to database/schema.sql for documentation. */
function main() {
  const url = new URL(env.DATABASE_URL);
  const dbName = url.pathname.replace(/^\//, '');
  const args = [
    '--no-data',
    '--skip-comments',
    '--column-statistics=0',
    `-h${url.hostname}`,
    `-P${url.port || '3306'}`,
    `-u${decodeURIComponent(url.username)}`,
  ];
  if (url.password) args.push(`-p${decodeURIComponent(url.password)}`);
  args.push(dbName);
  try {
    const out = execFileSync('mysqldump', args, { maxBuffer: 32 * 1024 * 1024 }).toString();
    mkdirSync(path.join(process.cwd(), 'database'), { recursive: true });
    writeFileSync(path.join(process.cwd(), 'database', 'schema.sql'), out);
    logger.info('[db:export] wrote database/schema.sql');
  } catch (e) {
    logger.error('[db:export] mysqldump failed (is it on PATH?)', { error: e instanceof Error ? e.message : String(e) });
    process.exit(1);
  }
}
main();
