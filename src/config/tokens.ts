import jwt from 'jsonwebtoken';
import { env } from './env';

export interface AccessClaims {
  sub: string; // user public_id
  uid: number; // internal user id
  roles: string[];
  perms: string[];
  mfa: boolean;
  iat?: number;
}

/** Short-lived access token. HS256 for now; asymmetric keys + kid rotation is a hardening step. */
export function signAccessToken(claims: AccessClaims): string {
  return jwt.sign(claims, env.JWT_SECRET, {
    algorithm: 'HS256',
    expiresIn: env.JWT_ACCESS_TTL,
    issuer: 'secure-auction',
    audience: 'secure-auction-web',
  });
}

export function verifyAccessToken(token: string): AccessClaims {
  return jwt.verify(token, env.JWT_SECRET, {
    algorithms: ['HS256'],
    issuer: 'secure-auction',
    audience: 'secure-auction-web',
  }) as AccessClaims;
}

/** Short-lived token for a pending step (e.g. MFA challenge between login and completion). */
export function signStepToken(uid: number, purpose: string, ttlSeconds = 300): string {
  return jwt.sign({ uid, purpose }, env.JWT_SECRET, { algorithm: 'HS256', expiresIn: ttlSeconds, issuer: 'secure-auction' });
}
export function verifyStepToken(token: string, purpose: string): { uid: number } {
  const decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'], issuer: 'secure-auction' }) as {
    uid: number;
    purpose: string;
  };
  if (decoded.purpose !== purpose) throw new Error('wrong token purpose');
  return { uid: decoded.uid };
}
