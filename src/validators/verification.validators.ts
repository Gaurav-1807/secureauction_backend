import { z } from 'zod';

export const manageUserSchema = z.object({ action: z.enum(['SUSPEND', 'REINSTATE', 'FORCE_LOGOUT']), reason: z.string().max(500).optional() });
export const reviewFlagSchema = z.object({ decision: z.enum(['CONFIRMED', 'DISMISSED']), notes: z.string().max(500).optional() });
export const featureFlagSchema = z.object({ enabled: z.boolean() });

export const createRequestSchema = z.object({
  type: z.enum(['IDENTITY', 'ADDRESS', 'PAYMENT_METHOD', 'BUSINESS', 'ENHANCED']),
});
export const uploadMetaSchema = z.object({
  docType: z.string().min(2).max(32),
  number: z.string().max(64).optional(),
});
export const reviewSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED', 'RESUBMIT_REQUESTED']),
  reason: z.string().min(3).max(500),
});
export const settingSchema = z.object({
  value: z.unknown(),
  reason: z.string().min(3).max(500),
  description: z.string().max(500).optional(),
});
export const restrictionSchema = z.object({
  type: z.enum(['NO_BID', 'NO_SELL', 'NO_HIGH_VALUE', 'NO_PAYOUT', 'FULL_SUSPENSION']),
  reason: z.string().min(3).max(500),
  endsAt: z.string().datetime().optional(),
});
