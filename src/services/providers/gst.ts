import { logger } from '../../config/logger';
import { env } from '../../config/env';

export interface GstVerification {
  valid: boolean;
  gstin: string;
  legalName?: string;
  tradeName?: string;
  status?: string; // e.g. 'Active'
  stateCode?: string;
  reason?: string; // why invalid
}

export interface GstProvider {
  /** Verify a GSTIN against the registry (or a simulation). Never throws for a bad number — returns valid:false. */
  verify(gstin: string): Promise<GstVerification>;
}

const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const CODE = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Standard GSTIN check-digit (mod-36, alternating factor from the right of the first 14 chars). */
export function gstinCheckDigit(first14: string): string {
  const mod = CODE.length;
  let factor = 2;
  let sum = 0;
  for (let i = first14.length - 1; i >= 0; i--) {
    const cp = CODE.indexOf(first14[i]!);
    let digit = factor * cp;
    factor = factor === 2 ? 1 : 2;
    digit = Math.floor(digit / mod) + (digit % mod);
    sum += digit;
  }
  return CODE[(mod - (sum % mod)) % mod]!;
}

/** Structural validity: format + checksum. Cheap and offline; used by every provider before any lookup. */
export function isStructurallyValidGstin(gstin: string): boolean {
  if (!GSTIN_RE.test(gstin)) return false;
  return gstinCheckDigit(gstin.slice(0, 14)) === gstin[14];
}

/**
 * Simulated provider: enforces real GSTIN structure + checksum, then derives a deterministic
 * "registry" response so the onboarding flow can be exercised end-to-end without a paid API.
 */
class SimulatedGstProvider implements GstProvider {
  async verify(gstinRaw: string): Promise<GstVerification> {
    const gstin = gstinRaw.trim().toUpperCase();
    if (!isStructurallyValidGstin(gstin)) {
      return { valid: false, gstin, reason: 'GSTIN failed format or checksum validation' };
    }
    const stateCode = gstin.slice(0, 2);
    // Deterministic pseudo legal name from the PAN block so the same GSTIN always resolves the same.
    const panBlock = gstin.slice(2, 12);
    logger.info('[gst:sim] verified', { gstin, stateCode });
    return {
      valid: true,
      gstin,
      legalName: `Registered Business ${panBlock.slice(0, 5)}`,
      tradeName: `Trade ${panBlock.slice(0, 5)}`,
      status: 'Active',
      stateCode,
    };
  }
}

/** Placeholder for a real aggregator (e.g. a GST verification API). Wired via env in production. */
class LiveGstProvider implements GstProvider {
  async verify(gstinRaw: string): Promise<GstVerification> {
    const gstin = gstinRaw.trim().toUpperCase();
    if (!isStructurallyValidGstin(gstin)) {
      return { valid: false, gstin, reason: 'GSTIN failed format or checksum validation' };
    }
    // A real implementation would call env.GST_API_URL with env.GST_API_KEY here.
    throw new Error('LIVE GST provider is not configured in this environment');
  }
}

export const gstProvider: GstProvider = env.GST_PROVIDER === 'LIVE' ? new LiveGstProvider() : new SimulatedGstProvider();
