import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { db, closeDatabaseConnection } from '../src/config/database';
import { closeRedisConnection } from '../src/config/redis';
import { closeBullMQ } from '../src/config/bullmq';
import { publicId } from '../src/utils/ids';
import { recordSignal, recomputeRiskScore, reviewFlag, listFlags } from '../src/services/risk.service';

let user: number; let admin: number;
beforeAll(async () => {
  for (const [key, weight, decay] of [['payment_default', 20, 180], ['suspicious_bidding', 20, 30]] as const) {
    await db('risk_rules').insert({ key, description: key, weight, decay_days: decay, severity: 'HIGH' }).onConflict('key').ignore();
  }
  user = await db('users').insert({ public_id: publicId(), email: `rk${Date.now()}@ex.com`, status: 'ACTIVE' }).then((r) => r[0] as number);
  admin = await db('users').insert({ public_id: publicId(), email: `ra${Date.now()}@ex.com`, status: 'ACTIVE' }).then((r) => r[0] as number);
});
afterAll(async () => { await closeBullMQ(); await closeDatabaseConnection(); await closeRedisConnection(); });

describe('risk engine', () => {
  it('accumulates signal points into the risk score and opens a flag past the threshold', async () => {
    await recordSignal(user, 'payment_default');
    await recordSignal(user, 'payment_default');
    await recordSignal(user, 'suspicious_bidding'); // 20+20+20 = 60 >= 50
    const score = await recomputeRiskScore(user);
    expect(score).toBe(60);
    const u = await db('users').where({ id: user }).first();
    expect(Number(u.risk_score)).toBe(60);
    const flags = await listFlags('OPEN');
    const mine = flags.find((f) => f.email === u.email);
    expect(mine).toBeTruthy();
    expect(mine!.type).toBe('HIGH_RISK_SCORE');
  });

  it('lets an admin dismiss a flag (a human decision, never automatic)', async () => {
    const flags = await listFlags('OPEN');
    const u = await db('users').where({ id: user }).first();
    const mine = flags.find((f) => f.email === u.email)!;
    const r = await reviewFlag(admin, mine.id, 'DISMISSED', 'reviewed, false positive');
    expect(r.status).toBe('DISMISSED');
  });
});
