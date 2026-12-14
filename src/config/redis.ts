import Redis from 'ioredis';
import { env } from './env';
import { logger } from './logger';

let client: Redis | null = null;

export function getRedis(): Redis {
  if (!client) {
    client = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: false });
    client.on('error', (err) => logger.warn('[redis] error', { error: err.message }));
    client.on('connect', () => logger.info('[redis] connected'));
  }
  return client;
}

export async function testRedisConnection(): Promise<boolean> {
  try {
    const pong = await getRedis().ping();
    return pong === 'PONG';
  } catch (err) {
    logger.warn('[redis] ping failed', { error: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

export async function closeRedisConnection(): Promise<void> {
  if (client) {
    await client.quit();
    client = null;
  }
}
