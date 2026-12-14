import { z } from 'zod';
export const openDisputeSchema = z.object({
  reason: z.enum(['NOT_RECEIVED', 'DAMAGED', 'NOT_AS_DESCRIBED', 'COUNTERFEIT', 'PAYMENT_ISSUE', 'OTHER']),
  description: z.string().min(10).max(2000),
});
export const messageSchema = z.object({ body: z.string().min(1).max(2000), internal: z.boolean().optional() });
export const respondSchema = z.object({ body: z.string().min(1).max(2000) });
export const resolveSchema = z.object({
  resolution: z.enum(['REFUND_FULL', 'REFUND_PARTIAL', 'RELEASE_SELLER', 'ACCOUNT_ACTION', 'NO_ACTION']),
  amountMinor: z.number().int().positive().optional(),
  reason: z.string().min(3).max(500),
});
