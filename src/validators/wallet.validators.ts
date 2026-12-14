import { z } from 'zod';
export const amountSchema = z.object({ amountMinor: z.number().int().positive() });
export const topupVerifySchema = z.object({
  razorpay_order_id: z.string().min(1).max(120),
  razorpay_payment_id: z.string().min(1).max(120),
  razorpay_signature: z.string().min(1).max(256),
});
