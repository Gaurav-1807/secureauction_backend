import { z } from 'zod';

export const createProductSchema = z.object({
  categoryId: z.string().optional(),
  title: z.string().min(3).max(200),
  description: z.string().min(10).max(5000),
  condition: z.enum(['NEW', 'LIKE_NEW', 'USED', 'REFURBISHED', 'FOR_PARTS']).default('USED'),
  estimatedValueMinor: z.number().int().nonnegative(),
  currency: z.string().length(3).default('INR'),
  attributes: z.record(z.string(), z.unknown()).optional(),
});
export const updateProductSchema = createProductSchema.partial();
export const reviewListingSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED']),
  reason: z.string().min(3).max(500),
});

export const createAuctionSchema = z.object({
  productId: z.string().min(10),
  startPriceMinor: z.number().int().positive(),
  reservePriceMinor: z.number().int().positive().optional(),
  buyNowPriceMinor: z.number().int().positive().optional(),
  startAt: z.string().datetime(),
  endAt: z.string().datetime(),
});
export const approveAuctionSchema = z.object({ reason: z.string().max(500).optional() });
export const rejectAuctionSchema = z.object({ reason: z.string().min(3).max(500) });
