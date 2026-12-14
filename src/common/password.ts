import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import { createHash } from 'node:crypto';
import { env } from '../config/env';
import { logger } from '../config/logger';

// OWASP-aligned Argon2id parameters.
const OPTS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(plain: string): Promise<string> {
  return argonHash(plain, OPTS);
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argonVerify(hash, plain);
  } catch {
    return false;
  }
}

/**
 * Check a password against HaveIBeenPwned using k-anonymity (only a 5-char SHA-1
 * prefix leaves the process). Fail-open: on network error or when disabled, allow.
 */
export async function isBreachedPassword(plain: string): Promise<boolean> {
  if (env.NODE_ENV === 'test' || process.env.HIBP_DISABLED === 'true') return false;
  try {
    const sha1 = createHash('sha1').update(plain).digest('hex').toUpperCase();
    const prefix = sha1.slice(0, 5);
    const suffix = sha1.slice(5);
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
    const body = await res.text();
    return body.split('\n').some((line) => line.split(':')[0]?.trim() === suffix);
  } catch (err) {
    logger.warn('[password] HIBP check skipped', { error: err instanceof Error ? err.message : String(err) });
    return false;
  }
}
