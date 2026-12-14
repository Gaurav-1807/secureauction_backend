import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import type { Request } from 'express';
import { getRedis } from '../config/redis';
import { env } from '../config/env';

const store = () => new RedisStore({ sendCommand: (...args: string[]): Promise<never> => getRedis().call(args[0] as string, ...args.slice(1)) as Promise<never> });

/** Per-user, per-auction bid limiter: 30/min and burst-guarded. */
export const authRateLimiter = rateLimit({
  windowMs: 60_000,
  max: 15,
  skip: () => env.NODE_ENV === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  store: store(),
  message: { code: 'RATE_LIMITED', title: 'Too many attempts', status: 429 },
});

export const bidRateLimiter = rateLimit({
  windowMs: 60_000,
  max: 30,
  skip: () => env.NODE_ENV === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => `bid:${req.user?.uid ?? req.ip}:${req.params.id}`,
  store: store(),
  message: { code: 'RATE_LIMITED', title: 'Too many bids', status: 429 },
});
