import { readdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { db } from './database';
import { logger } from './logger';

export interface MigrationStatus {
  upToDate: boolean;
  appliedCount: number;
  pending: string[];
}

/**
 * Compare migration files on disk against the knex_migrations table and make the
 * outcome loud. Mirrors Flomiz's reportMigrationStatus(). Never throws.
 */
export async function reportMigrationStatus(): Promise<MigrationStatus> {
  const dir = path.join(process.cwd(), 'migrations');
  let onDisk: string[] = [];
  try {
    onDisk = readdirSync(dir)
      .filter((f) => f.endsWith('.js') && !f.startsWith('.'))
      .sort();
  } catch {
    logger.warn('[migrate] migrations dir not found; skipping status check', { dir });
    return { upToDate: true, appliedCount: 0, pending: [] };
  }

  let applied = new Set<string>();
  try {
    const rows = await db<{ name: string }>('knex_migrations').select('name');
    applied = new Set(rows.map((r) => r.name));
  } catch {
    logger.warn('[migrate] could not read knex_migrations; assuming none applied');
  }

  const pending = onDisk.filter((name) => !applied.has(name));
  const status: MigrationStatus = { upToDate: pending.length === 0, appliedCount: applied.size, pending };

  if (status.upToDate) {
    logger.info('[migrate] database schema is up to date', { appliedCount: status.appliedCount });
  } else {
    logger.error(`[migrate] DATABASE IS BEHIND — ${pending.length} migration(s) NOT applied`, { pending });
  }

  try {
    const logsDir = path.join(process.cwd(), 'logs');
    if (existsSync(logsDir)) {
      writeFileSync(
        path.join(logsDir, 'migration-status.json'),
        JSON.stringify({ checkedAt: new Date().toISOString(), ...status }, null, 2),
      );
    }
  } catch {
    /* never block boot on a status-file write */
  }
  return status;
}
