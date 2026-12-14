import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { ApiError } from '../../common/problem';

export interface CreatedIntent { providerIntentId: string; status: 'CREATED' | 'REQUIRES_ACTION' }
export interface PaymentProvider {
  readonly name: 'SIMULATED' | 'RAZORPAY';
  /** True when the caller must run a hosted checkout (Razorpay) before funds settle. */
  readonly requiresCheckout: boolean;
  createIntent(input: { amountMinor: number; currency: string; purpose: string; reference: string }): Promise<CreatedIntent>;
  verifyWebhook(rawBody: string, signature: string): boolean;
  /** Verify the checkout callback signature (order_id + '|' + payment_id). */
  verifyPaymentSignature(orderId: string, paymentId: string, signature: string): boolean;
  /** Publishable key handed to the browser checkout (never the secret). */
  publicKey(): string | undefined;
}

function hmacEqual(message: string, signature: string, secret: string): boolean {
  const expected = createHmac('sha256', secret).update(message).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature || '');
  return a.length === b.length && timingSafeEqual(a, b);
}

class SimulatedProvider implements PaymentProvider {
  readonly name = 'SIMULATED' as const;
  readonly requiresCheckout = false;
  async createIntent(input: { reference: string }): Promise<CreatedIntent> {
    return { providerIntentId: `sim_${input.reference}_${Date.now().toString(36)}`, status: 'CREATED' };
  }
  verifyWebhook(rawBody: string, signature: string): boolean {
    return hmacEqual(rawBody, signature, env.SIMULATED_WEBHOOK_SECRET);
  }
  verifyPaymentSignature(): boolean { return true; }
  publicKey(): string | undefined { return undefined; }
}

class RazorpayProvider implements PaymentProvider {
  readonly name = 'RAZORPAY' as const;
  readonly requiresCheckout = true;

  /** Create a real Razorpay Order; its id becomes our provider_intent_id and the checkout's order_id. */
  async createIntent(input: { amountMinor: number; currency: string; reference: string }): Promise<CreatedIntent> {
    if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
      throw new ApiError(503, 'PAYMENTS_UNCONFIGURED', 'Razorpay keys are not configured on the server');
    }
    const auth = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64');
    const res = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount: input.amountMinor, currency: input.currency, receipt: input.reference.slice(0, 40), payment_capture: 1 }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      logger.error('[razorpay] order create failed', { status: res.status, detail: detail.slice(0, 300) });
      throw new ApiError(502, 'PAYMENTS_PROVIDER_ERROR', 'Could not start the payment. Please try again.');
    }
    const order = (await res.json()) as { id: string };
    logger.info('[razorpay] order created', { orderId: order.id, amountMinor: input.amountMinor });
    return { providerIntentId: order.id, status: 'REQUIRES_ACTION' };
  }

  verifyWebhook(rawBody: string, signature: string): boolean {
    if (!env.RAZORPAY_WEBHOOK_SECRET) return false;
    return hmacEqual(rawBody, signature, env.RAZORPAY_WEBHOOK_SECRET);
  }

  verifyPaymentSignature(orderId: string, paymentId: string, signature: string): boolean {
    if (!env.RAZORPAY_KEY_SECRET) return false;
    return hmacEqual(`${orderId}|${paymentId}`, signature, env.RAZORPAY_KEY_SECRET);
  }

  publicKey(): string | undefined { return env.RAZORPAY_KEY_ID; }
}

const providers: Record<string, PaymentProvider> = { SIMULATED: new SimulatedProvider(), RAZORPAY: new RazorpayProvider() };
export function paymentProvider(name?: string): PaymentProvider {
  return providers[name ?? env.PAYMENT_PROVIDER] ?? providers.SIMULATED!;
}
