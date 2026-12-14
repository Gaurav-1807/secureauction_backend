import type { Request, Response } from 'express';
import { db } from '../config/database';
import { testRedisConnection } from '../config/redis';

const startedAt = Date.now();

export async function health(_req: Request, res: Response): Promise<void> {
  res.json({ status: 'ok', uptimeSec: Math.round((Date.now() - startedAt) / 1000) });
}

export async function readiness(_req: Request, res: Response): Promise<void> {
  const checks: Record<string, 'ok' | 'down'> = { database: 'down', redis: 'down' };
  try {
    await db.raw('SELECT 1');
    checks.database = 'ok';
  } catch {
    /* left down */
  }
  checks.redis = (await testRedisConnection()) ? 'ok' : 'down';
  const ready = Object.values(checks).every((v) => v === 'ok');
  res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not-ready', checks });
}
