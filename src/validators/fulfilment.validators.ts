import { z } from 'zod';
export const shipmentSchema = z.object({
  carrier: z.string().min(2).max(100),
  trackingNumber: z.string().min(3).max(120),
  trackingUrl: z.string().url().max(300).optional(),
});
export const defaultSchema = z.object({ reason: z.string().min(3).max(500) });
export const defaultDecisionSchema = z.object({
  decision: z.enum(['EXCUSED', 'DEPOSIT_FORFEITED', 'CANCELLED']),
  notes: z.string().min(3).max(500),
});
