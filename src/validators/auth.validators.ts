import { z } from 'zod';
import { businessDetailsSchema } from './seller.validators';

export const registerSchema = z
  .object({
    email: z.string().email().max(190),
    password: z.string().min(12).max(128),
    displayName: z.string().max(120).optional(),
    // Two registration directions: a personal (buyer) account, or a business (seller) account.
    accountType: z.enum(['INDIVIDUAL', 'BUSINESS']).default('INDIVIDUAL'),
    business: businessDetailsSchema.optional(),
  })
  .refine((v) => v.accountType !== 'BUSINESS' || !!v.business, {
    message: 'Business details are required to register as a seller',
    path: ['business'],
  });
export const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1).max(128) });
export const mfaLoginSchema = z.object({ mfaToken: z.string().min(1), code: z.string().min(6).max(12) });
export const verifyEmailSchema = z.object({ token: z.string().min(10) });
export const phoneRequestSchema = z.object({ phone: z.string().regex(/^\+[1-9]\d{7,14}$/, 'E.164 phone required') });
export const otpSchema = z.object({ code: z.string().regex(/^\d{6}$/) });
export const forgotSchema = z.object({ email: z.string().email() });
export const resetSchema = z.object({ token: z.string().min(10), password: z.string().min(12).max(128) });
export const mfaConfirmSchema = z.object({ code: z.string().min(6).max(12) });
