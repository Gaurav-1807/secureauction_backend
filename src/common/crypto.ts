import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/** Opaque high-entropy token (URL-safe). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** SHA-256 hex — used to store refresh/email/otp tokens (never the raw value). */
export function sha256(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

/** Constant-time compare of two hex digests. */
export function safeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

/** Numeric OTP of n digits. */
export function numericOtp(digits = 6): string {
  const max = 10 ** digits;
  const n = randomBytes(4).readUInt32BE(0) % max;
  return n.toString().padStart(digits, '0');
}
