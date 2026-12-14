import { z } from 'zod';
export const placeBidSchema = z.object({
  amountMinor: z.number().int().positive(),
  maxAmountMinor: z.number().int().positive().optional(),
  currency: z.string().length(3).default('INR'),
});
