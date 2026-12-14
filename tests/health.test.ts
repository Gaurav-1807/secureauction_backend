import { describe, it, expect, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { closeDatabaseConnection } from '../src/config/database';
import { closeRedisConnection } from '../src/config/redis';

const app = createApp();

afterAll(async () => {
  await closeDatabaseConnection();
  await closeRedisConnection();
});

describe('health', () => {
  it('GET /health returns ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });
  it('GET /api/v1/time returns a server epoch', async () => {
    const res = await request(app).get('/api/v1/time');
    expect(res.status).toBe(200);
    expect(typeof res.body.epochMs).toBe('number');
  });
});
