import { createServer } from 'node:http';
import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { testDatabaseConnection, closeDatabaseConnection } from './config/database';
import { testRedisConnection, closeRedisConnection } from './config/redis';
import { runFileMigrations } from './config/migrate';
import { reportMigrationStatus } from './config/migration-status';
import { startWorkers } from './jobs';
import { closeBullMQ } from './config/bullmq';
import { initSocket, closeSocket } from './config/socket';

const MAX_MIGRATE_ATTEMPTS = 3;

async function migrateWithRetry(): Promise<void> {
  for (let attempt = 1; attempt <= MAX_MIGRATE_ATTEMPTS; attempt++) {
    try {
      await runFileMigrations();
      return;
    } catch (err) {
      logger.error(`[startup] migration attempt ${attempt}/${MAX_MIGRATE_ATTEMPTS} failed`, {
        error: err instanceof Error ? err.message : 'unknown',
      });
      if (attempt === MAX_MIGRATE_ATTEMPTS) {
        if (env.MIGRATE_STRICT) throw err;
        logger.error('[startup] continuing despite migration failure (MIGRATE_STRICT=false)');
        return;
      }
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }
}

async function start(): Promise<void> {
  const dbOk = await testDatabaseConnection();
  if (!dbOk && env.MIGRATE_STRICT) throw new Error('database unreachable');
  await testRedisConnection();

  await migrateWithRetry();
  await reportMigrationStatus();

  if (env.NODE_ENV !== 'test' && process.env.MODE !== 'api') {
    await startWorkers();
  }

  const app = createApp();
  const server = createServer(app);
  initSocket(server);

  server.listen(env.PORT, () => {
    logger.info(`[startup] API listening on :${env.PORT}`, { env: env.NODE_ENV });
  });

  const shutdown = async (signal: string): Promise<void> => {
    logger.info(`[shutdown] ${signal} received`);
    const timer = setTimeout(() => process.exit(1), 15_000);
    timer.unref();
    server.close();
    await closeSocket();
    await closeBullMQ();
    await closeDatabaseConnection();
    await closeRedisConnection();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

start().catch((err) => {
  logger.error('[startup] fatal', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
