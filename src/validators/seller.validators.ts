import { z } from 'zod';

export const BUSINESS_TYPES = [
  'INDIVIDUAL', 'SOLE_PROPRIETOR', 'PARTNERSHIP', 'LLP',
  'PRIVATE_LIMITED', 'PUBLIC_LIMITED', 'HUF', 'TRUST_SOCIETY',
] as const;

// India statutory identifier formats.
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const PIN_RE = /^[1-9][0-9]{5}$/;

const gstin = z.string().trim().toUpperCase().regex(GSTIN_RE, 'Enter a valid 15-character GSTIN');
const pan = z.string().trim().toUpperCase().regex(PAN_RE, 'Enter a valid 10-character PAN');

/** The structured business details captured for a seller profile. */
export const businessDetailsSchema = z
  .object({
    displayName: z.string().trim().min(2).max(120),
    legalName: z.string().trim().min(2).max(200),
    businessType: z.enum(BUSINESS_TYPES),
    gstin: gstin.optional(),
    pan,
    addressLine1: z.string().trim().min(2).max(200),
    addressLine2: z.string().trim().max(200).optional(),
    city: z.string().trim().min(2).max(100),
    state: z.string().trim().min(2).max(100),
    postalCode: z.string().trim().regex(PIN_RE, 'Enter a valid 6-digit PIN code'),
    country: z.string().trim().length(2).default('IN'),
    contactEmail: z.string().trim().email().max(190),
    contactPhone: z.string().trim().regex(/^\+?[1-9]\d{7,14}$/, 'Enter a valid phone number'),
  })
  .refine((v) => v.businessType === 'INDIVIDUAL' || !!v.gstin, {
    message: 'GSTIN is required for registered businesses',
    path: ['gstin'],
  })
  // A GSTIN embeds the PAN at positions 3–12; keep them consistent when both are present.
  .refine((v) => !v.gstin || v.gstin.slice(2, 12) === v.pan, {
    message: 'GSTIN and PAN do not match (the PAN must appear inside the GSTIN)',
    path: ['gstin'],
  });

export type BusinessDetails = z.infer<typeof businessDetailsSchema>;

export const reviewSellerSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED', 'RESUBMIT_REQUESTED']),
  reason: z.string().min(3).max(500),
});

export const sellerDocTypeSchema = z.object({
  docType: z.enum(['GST_CERTIFICATE', 'PAN_CARD', 'ADDRESS_PROOF', 'INCORPORATION']),
});
