import type { Response } from 'express';
import { env } from './env';

const common = { httpOnly: true, secure: env.COOKIE_SECURE, sameSite: 'lax' as const, domain: env.COOKIE_DOMAIN };

export const COOKIE = { access: 'sa_at', refresh: 'sa_rt', csrf: 'sa_csrf' };

export function setAccessCookie(res: Response, token: string): void {
  res.cookie(COOKIE.access, token, { ...common, path: '/', maxAge: env.JWT_ACCESS_TTL * 1000 });
}
export function setRefreshCookie(res: Response, token: string): void {
  res.cookie(COOKIE.refresh, token, { ...common, path: '/api/v1/auth', maxAge: env.REFRESH_TTL_DAYS * 86400 * 1000 });
}
export function setCsrfCookie(res: Response, token: string): void {
  // readable by JS so the client can echo it in the x-csrf-token header (double-submit).
  res.cookie(COOKIE.csrf, token, { httpOnly: false, secure: env.COOKIE_SECURE, sameSite: 'lax', path: '/', domain: env.COOKIE_DOMAIN });
}
export function clearAuthCookies(res: Response): void {
  res.clearCookie(COOKIE.access, { path: '/' });
  res.clearCookie(COOKIE.refresh, { path: '/api/v1/auth' });
  res.clearCookie(COOKIE.csrf, { path: '/' });
}
