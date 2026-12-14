import { z } from 'zod';
export const reviewSchema = z.object({ rating: z.number().int().min(1).max(5), comment: z.string().max(1000).optional() });
export const prefSchema = z.object({ channel: z.enum(['IN_APP', 'EMAIL', 'SMS', 'PUSH']), category: z.string().min(2).max(30), enabled: z.boolean() });
