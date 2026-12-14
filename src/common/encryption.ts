import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { env } from '../config/env';

/**
 * AES-256-GCM field encryption for PII/secrets (e.g. MFA secrets). Serialized as
 * keyVersion:ivHex:tagHex:ciphertextHex. Key derived from FIELD_ENCRYPTION_KEY
 * (falls back to JWT_SECRET in dev). Production must set a dedicated KMS-managed key.
 */
const KEY_VERSION = 1;
const key = scryptSync(env.FIELD_ENCRYPTION_KEY ?? env.JWT_SECRET, 'secure-auction-field', 32);

export function encryptField(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${KEY_VERSION}:${iv.toString('hex')}:${tag.toString('hex')}:${ct.toString('hex')}`;
}

export function decryptField(serialized: string): string {
  const [, ivHex, tagHex, ctHex] = serialized.split(':');
  if (!ivHex || !tagHex || !ctHex) throw new Error('malformed ciphertext');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(ctHex, 'hex')), decipher.final()]).toString('utf8');
}
