import type { Request, Response } from 'express';
import * as auth from '../services/auth.service';
import { setAccessCookie, setRefreshCookie, setCsrfCookie, clearAuthCookies, COOKIE } from '../config/cookies';

const ctx = (req: Request) => ({ ip: req.ip, userAgent: req.header('user-agent'), requestId: req.id });

function issue(res: Response, r: { accessToken: string; refreshToken: string; csrfToken: string }) {
  setAccessCookie(res, r.accessToken);
  setRefreshCookie(res, r.refreshToken);
  setCsrfCookie(res, r.csrfToken);
}

export async function register(req: Request, res: Response) {
  const r = await auth.register(req.body, ctx(req));
  res.status(201).json({ userId: r.userPublicId, message: 'Registered. Check your email to verify.' });
}

export async function verifyEmail(req: Request, res: Response) {
  res.json(await auth.verifyEmail(req.body.token));
}

export async function login(req: Request, res: Response) {
  const r = await auth.login(req.body, ctx(req));
  if (r.mfaRequired) {
    res.status(200).json({ mfaRequired: true, mfaToken: r.mfaToken });
    return;
  }
  issue(res, r);
  res.json({ user: r.user });
}

export async function mfaLogin(req: Request, res: Response) {
  const r = await auth.completeMfaLogin(req.body, ctx(req));
  issue(res, r);
  res.json({ user: r.user });
}

export async function refresh(req: Request, res: Response) {
  const token = req.cookies?.[COOKIE.refresh];
  const r = await auth.refresh(token, ctx(req));
  issue(res, r);
  res.json({ ok: true });
}

export async function logout(req: Request, res: Response) {
  await auth.logout(req.cookies?.[COOKIE.refresh]);
  clearAuthCookies(res);
  res.json({ ok: true });
}

export async function logoutAll(req: Request, res: Response) {
  await auth.logoutAll(req.user!.uid);
  clearAuthCookies(res);
  res.json({ ok: true });
}

export async function requestPhoneOtp(req: Request, res: Response) {
  res.json(await auth.requestPhoneOtp(req.user!.uid, req.body.phone));
}
export async function verifyPhoneOtp(req: Request, res: Response) {
  res.json(await auth.verifyPhoneOtp(req.user!.uid, req.body.code));
}
export async function forgotPassword(req: Request, res: Response) {
  res.json(await auth.forgotPassword(req.body.email));
}
export async function resetPassword(req: Request, res: Response) {
  res.json(await auth.resetPassword(req.body.token, req.body.password));
}
