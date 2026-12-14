import { db, withTransaction } from '../config/database';
import { getRedis } from '../config/redis';
import { env } from '../config/env';
import { ApiError } from '../common/problem';
import { publicId } from '../utils/ids';
import { randomToken, sha256, numericOtp } from '../common/crypto';
import { hashPassword, verifyPassword, isBreachedPassword } from '../common/password';
import { safeEqualHex } from '../common/crypto';
import { signStepToken, verifyStepToken } from '../config/tokens';
import { userRepository } from '../repositories/user.repository';
import { roleRepository } from '../repositories/role.repository';
import { sessionRepository } from '../repositories/session.repository';
import { tokenRepository } from '../repositories/token.repository';
import { issueSession, rotateSession, revokeUserTokens } from './session.service';
import { verifyMfa } from './mfa.service';
import { writeAudit } from './audit.service';
import { sendVerificationEmail, sendPasswordResetEmail } from './providers/mail';
import { sendOtpSms } from './providers/sms';
import { saveBusinessDetails } from './seller.service';
import type { BusinessDetails } from '../validators/seller.validators';

interface Ctx { ip?: string; userAgent?: string; requestId?: string }

const EMAIL_TTL_MS = 24 * 3600 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;
const OTP_TTL_MS = 10 * 60 * 1000;

export async function register(
  input: { email: string; password: string; displayName?: string; accountType?: 'INDIVIDUAL' | 'BUSINESS'; business?: BusinessDetails },
  ctx: Ctx,
) {
  const email = input.email.toLowerCase();
  if (await userRepository.findByEmail(email)) throw ApiError.conflict('EMAIL_TAKEN', 'Email already registered');
  if (input.password.length < 12) throw ApiError.badRequest('WEAK_PASSWORD', 'Password must be at least 12 characters');
  if (await isBreachedPassword(input.password)) throw ApiError.badRequest('BREACHED_PASSWORD', 'This password has appeared in a breach; choose another');
  const wantsSeller = input.accountType === 'BUSINESS';
  if (wantsSeller && !input.business) throw ApiError.badRequest('BUSINESS_REQUIRED', 'Business details are required to register as a seller');

  const passwordHash = await hashPassword(input.password);
  const rawToken = randomToken(32);
  const userPublicId = publicId();

  await withTransaction(async (trx) => {
    const userId = await userRepository.insert(
      { public_id: userPublicId, email, password_hash: passwordHash, status: 'PENDING', password_updated_at: new Date() },
      trx,
    );
    // Everyone can buy/bid; a BUSINESS applicant additionally starts a seller application here.
    await trx('user_profiles').insert({ user_id: userId, display_name: input.displayName ?? input.business?.displayName ?? null });
    const buyerRole = await roleRepository.roleIdByName('BUYER', trx);
    if (buyerRole) await roleRepository.grant(userId, buyerRole, null, trx);
    await tokenRepository.insertEmailToken(
      { user_id: userId, token_hash: sha256(rawToken), purpose: 'VERIFY_EMAIL', expires_at: new Date(Date.now() + EMAIL_TTL_MS) },
      trx,
    );
    const policies = await trx('policy_documents').whereIn('type', ['TERMS', 'PRIVACY']).orderBy('version', 'desc');
    for (const pol of policies) await trx('user_consents').insert({ user_id: userId, policy_document_id: pol.id, ip: ctx.ip });
    if (wantsSeller && input.business) await saveBusinessDetails(userId, input.business, trx);
    await writeAudit({ actorUserId: userId, action: 'user.registered', entityType: 'user', entityId: userId, ip: ctx.ip, requestId: ctx.requestId, newValue: { accountType: input.accountType ?? 'INDIVIDUAL' } }, trx);
  });
  await sendVerificationEmail(email, rawToken);
  return { userPublicId, accountType: input.accountType ?? 'INDIVIDUAL', sellerApplication: wantsSeller ? 'DRAFT' : undefined };
}

export async function verifyEmail(rawToken: string) {
  const row = await tokenRepository.findEmailToken(sha256(rawToken), 'VERIFY_EMAIL');
  if (!row || new Date(row.expires_at).getTime() < Date.now()) throw ApiError.badRequest('TOKEN_INVALID', 'Verification link is invalid or expired');
  await withTransaction(async (trx) => {
    await tokenRepository.consumeEmailToken(row.id, trx);
    await userRepository.update(row.user_id, { email_verified_at: new Date(), status: 'ACTIVE' }, trx);
    await writeAudit({ actorUserId: row.user_id, action: 'user.email_verified', entityType: 'user', entityId: row.user_id }, trx);
  });
  return { verified: true };
}

export async function requestPhoneOtp(userId: number, phoneE164: string) {
  // A phone number can belong to only one account (unique column) — reject a collision cleanly.
  const taken = await db('users').where({ phone_e164: phoneE164 }).whereNot({ id: userId }).first();
  if (taken) throw ApiError.conflict('PHONE_TAKEN', 'This phone number is already linked to another account');
  const redis = getRedis();
  const rk = `otp:req:${userId}`;
  const n = await redis.incr(rk);
  if (n === 1) await redis.expire(rk, 3600);
  if (n > 5) throw new ApiError(429, 'RATE_LIMITED', 'Too many verification requests; try again later');
  const code = numericOtp(6);
  await tokenRepository.insertOtp({
    user_id: userId,
    channel: 'SMS',
    destination_hash: sha256(phoneE164),
    code_hash: sha256(code),
    purpose: 'VERIFY_PHONE',
    max_attempts: 5,
    expires_at: new Date(Date.now() + OTP_TTL_MS),
  });
  await db('users').where({ id: userId }).update({ phone_e164: phoneE164 });
  await sendOtpSms(phoneE164, code);
  return { sent: true };
}

export async function verifyPhoneOtp(userId: number, code: string) {
  const otp = await tokenRepository.latestOtp(userId, 'VERIFY_PHONE');
  if (!otp || new Date(otp.expires_at).getTime() < Date.now()) throw ApiError.badRequest('OTP_INVALID', 'Code is invalid or expired');
  if (otp.attempts >= otp.max_attempts) throw ApiError.badRequest('OTP_LOCKED', 'Too many attempts');
  if (!safeEqualHex(otp.code_hash, sha256(code))) {
    await tokenRepository.bumpOtpAttempts(otp.id);
    throw ApiError.badRequest('OTP_INVALID', 'Code is invalid');
  }
  await withTransaction(async (trx) => {
    await tokenRepository.consumeOtp(otp.id, trx);
    await userRepository.update(userId, { phone_verified_at: new Date(), trust_level: 1 }, trx);
    await writeAudit({ actorUserId: userId, action: 'user.phone_verified', entityType: 'user', entityId: userId }, trx);
  });
  return { verified: true };
}

async function buildAccess(userId: number, publicId: string, mfa: boolean) {
  const [roles, perms] = await Promise.all([roleRepository.rolesForUser(userId), roleRepository.permissionsForUser(userId)]);
  const { signAccessToken } = await import('../config/tokens');
  return signAccessToken({ sub: publicId, uid: userId, roles, perms, mfa });
}

export async function login(input: { email: string; password: string }, ctx: Ctx) {
  const email = input.email.toLowerCase();
  const lockKey = `lock:login:${sha256(email)}`;
  const redis = getRedis();
  const attempts = Number((await redis.get(lockKey)) ?? 0);
  if (attempts >= env.LOGIN_MAX_ATTEMPTS) throw new ApiError(429, 'RATE_LIMITED', 'Too many attempts; try again later');

  const user = await userRepository.findByEmail(email);
  const ok = user?.password_hash ? await verifyPassword(user.password_hash, input.password) : false;
  if (!user || !ok) {
    const n = await redis.incr(lockKey);
    if (n === 1) await redis.expire(lockKey, env.LOGIN_LOCK_SECONDS);
    throw ApiError.unauthorized('Invalid email or password');
  }
  if (user.status === 'SUSPENDED' || user.status === 'BLOCKED') throw ApiError.forbidden('Account is not active');
  // Email verification is required before the first sign-in (verifyEmail flips PENDING → ACTIVE).
  if (user.status === 'PENDING') {
    throw new ApiError(403, 'EMAIL_NOT_VERIFIED', 'Please verify your email before signing in — open the verification link we sent to your inbox.');
  }
  if (user.mfa_enabled) {
    return { mfaRequired: true as const, mfaToken: signStepToken(user.id, 'mfa') };
  }
  await redis.del(lockKey);
  const session = await issueSession(user.id, ctx);
  const accessToken = await buildAccess(user.id, user.public_id, false);
  await db('users').where({ id: user.id }).update({ last_login_at: new Date() });
  await writeAudit({ actorUserId: user.id, action: 'user.login', entityType: 'user', entityId: user.id, ip: ctx.ip, requestId: ctx.requestId });
  return { mfaRequired: false as const, accessToken, refreshToken: session.refreshToken, csrfToken: randomToken(24), user: publicUser(user) };
}

export async function completeMfaLogin(input: { mfaToken: string; code: string }, ctx: Ctx) {
  let uid: number;
  try {
    uid = verifyStepToken(input.mfaToken, 'mfa').uid;
  } catch {
    throw ApiError.unauthorized('MFA session expired; sign in again');
  }
  const redis = getRedis();
  const mfaKey = `mfa:fail:${uid}`;
  if (Number((await redis.get(mfaKey)) ?? 0) >= 5) throw new ApiError(429, 'RATE_LIMITED', 'Too many MFA attempts; sign in again');
  if (!(await verifyMfa(uid, input.code))) {
    const n = await redis.incr(mfaKey);
    if (n === 1) await redis.expire(mfaKey, env.LOGIN_LOCK_SECONDS);
    throw ApiError.badRequest('MFA_INVALID', 'Invalid code');
  }
  await redis.del(mfaKey);
  const user = await userRepository.findById(uid);
  if (!user) throw ApiError.unauthorized('User not found');
  const session = await issueSession(user.id, ctx);
  const accessToken = await buildAccess(user.id, user.public_id, true);
  await db('users').where({ id: user.id }).update({ last_login_at: new Date() });
  await writeAudit({ actorUserId: user.id, action: 'user.login_mfa', entityType: 'user', entityId: user.id, ip: ctx.ip });
  return { accessToken, refreshToken: session.refreshToken, csrfToken: randomToken(24), user: publicUser(user) };
}

export async function refresh(rawRefresh: string | undefined, ctx: Ctx) {
  if (!rawRefresh) throw ApiError.unauthorized('No session');
  const session = await sessionRepository.findByHash(sha256(rawRefresh));
  if (!session) throw ApiError.unauthorized('Invalid session');
  if (session.revoked_at) {
    // reuse of a rotated/revoked token — kill the whole family.
    await sessionRepository.revokeFamily(session.family_id, 'reuse-detected');
    await writeAudit({ actorUserId: session.user_id, action: 'session.reuse_detected', entityType: 'session', entityId: session.id, ip: ctx.ip });
    throw ApiError.unauthorized('Session reuse detected; please sign in again');
  }
  if (new Date(session.expires_at).getTime() < Date.now()) throw ApiError.unauthorized('Session expired');
  const user = await userRepository.findById(session.user_id);
  if (!user) throw ApiError.unauthorized('User not found');
  const rotated = await withTransaction((trx) => rotateSession(session, ctx, trx));
  const accessToken = await buildAccess(user.id, user.public_id, Boolean(user.mfa_enabled));
  return { accessToken, refreshToken: rotated.refreshToken, csrfToken: randomToken(24) };
}

export async function logout(rawRefresh: string | undefined) {
  if (!rawRefresh) return;
  const session = await sessionRepository.findByHash(sha256(rawRefresh));
  if (session && !session.revoked_at) await sessionRepository.update(session.id, { revoked_at: new Date(), revoked_reason: 'logout' });
}

export async function logoutAll(userId: number) {
  await sessionRepository.revokeAllForUser(userId, 'logout-all');
  await revokeUserTokens(userId);
}

export async function forgotPassword(email: string) {
  const user = await userRepository.findByEmail(email.toLowerCase());
  if (user) {
    const rawToken = randomToken(32);
    await tokenRepository.insertEmailToken({ user_id: user.id, token_hash: sha256(rawToken), purpose: 'RESET_PASSWORD', expires_at: new Date(Date.now() + RESET_TTL_MS) });
    await sendPasswordResetEmail(user.email, rawToken);
  }
  return { ok: true }; // never reveal whether the account exists
}

export async function resetPassword(rawToken: string, newPassword: string) {
  if (newPassword.length < 12) throw ApiError.badRequest('WEAK_PASSWORD', 'Password must be at least 12 characters');
  if (await isBreachedPassword(newPassword)) throw ApiError.badRequest('BREACHED_PASSWORD', 'This password has appeared in a breach; choose another');
  const row = await tokenRepository.findEmailToken(sha256(rawToken), 'RESET_PASSWORD');
  if (!row || new Date(row.expires_at).getTime() < Date.now()) throw ApiError.badRequest('TOKEN_INVALID', 'Reset link is invalid or expired');
  const passwordHash = await hashPassword(newPassword);
  await withTransaction(async (trx) => {
    await tokenRepository.consumeEmailToken(row.id, trx);
    await userRepository.update(row.user_id, { password_hash: passwordHash, password_updated_at: new Date() } as never, trx);
    await sessionRepository.revokeAllForUser(row.user_id, 'password-reset', trx);
    await revokeUserTokens(row.user_id);
    await writeAudit({ actorUserId: row.user_id, action: 'user.password_reset', entityType: 'user', entityId: row.user_id }, trx);
  });
  return { ok: true };
}

export function publicUser(u: { public_id: string; email: string; status: string; trust_level: number; mfa_enabled: number; email_verified_at: Date | null; phone_verified_at: Date | null }) {
  return {
    id: u.public_id,
    email: u.email,
    status: u.status,
    trustLevel: u.trust_level,
    mfaEnabled: Boolean(u.mfa_enabled),
    emailVerified: Boolean(u.email_verified_at),
    phoneVerified: Boolean(u.phone_verified_at),
  };
}
