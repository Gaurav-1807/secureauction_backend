import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app';
import { db, closeDatabaseConnection } from '../src/config/database';
import { closeRedisConnection } from '../src/config/redis';
import { recentMails } from '../src/services/providers/mail';

const app = createApp();

function cookieValue(setCookie: string[] | undefined, name: string): string | undefined {
  const line = (setCookie ?? []).find((c) => c.startsWith(`${name}=`));
  return line?.split('=')[1]?.split(';')[0];
}

beforeAll(async () => {
  await db('roles').insert({ name: 'BUYER' }).onConflict('name').ignore();
});
afterAll(async () => {
  await closeDatabaseConnection();
  await closeRedisConnection();
});

describe('auth flow', () => {
  const email = `t${Date.now()}@example.com`;
  let cookies: string[] = [];

  it('registers, verifies email, and logs in', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send({ email, password: 'correcthorse12', displayName: 'T' });
    expect(reg.status).toBe(201);

    const mail = recentMails.find((m) => m.to === email.toLowerCase());
    expect(mail).toBeTruthy();
    const token = mail!.body.match(/token=([^\s]+)/)?.[1];
    expect(token).toBeTruthy();

    const verify = await request(app).post('/api/v1/auth/verify-email').send({ token });
    expect(verify.status).toBe(200);
    expect(verify.body.verified).toBe(true);

    const login = await request(app).post('/api/v1/auth/login').send({ email, password: 'correcthorse12' });
    expect(login.status).toBe(200);
    expect(login.body.user.emailVerified).toBe(true);
    cookies = login.headers['set-cookie'] as unknown as string[];
    expect(cookieValue(cookies, 'sa_at')).toBeTruthy();
    expect(cookieValue(cookies, 'sa_rt')).toBeTruthy();
  });

  it('returns the profile with the BUYER role', async () => {
    const me = await request(app).get('/api/v1/me').set('Cookie', cookies);
    expect(me.status).toBe(200);
    expect(me.body.roles).toContain('BUYER');
  });

  it('rotates the refresh token with a valid CSRF header', async () => {
    const csrf = cookieValue(cookies, 'sa_csrf');
    const res = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookies).set('x-csrf-token', csrf ?? '');
    expect(res.status).toBe(200);
  });

  it('rejects login with a wrong password', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email, password: 'definitelywrong9' });
    expect(res.status).toBe(401);
  });

  it('blocks login until the email is verified', async () => {
    const pendingEmail = `pending${Date.now()}@example.com`;
    const reg = await request(app).post('/api/v1/auth/register').send({ email: pendingEmail, password: 'correcthorse12' });
    expect(reg.status).toBe(201);
    const res = await request(app).post('/api/v1/auth/login').send({ email: pendingEmail, password: 'correcthorse12' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('rejects /me without authentication', async () => {
    const res = await request(app).get('/api/v1/me');
    expect(res.status).toBe(401);
  });
});
