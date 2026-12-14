import { db } from '../config/database';
import { ApiError } from '../common/problem';
import { paymentProvider } from './providers/payments';
import { postJournal, platformExternal, userAvailable, orderEscrow } from './ledger.service';
import { logger } from '../config/logger';

/**
 * Verify, de-duplicate and process a provider webhook. The provider is pinned to
 * env (never taken from the URL); the signature is checked over the RAW body; and
 * crediting is driven by a server-created payment_intent, never by attacker-supplied
 * userId/amount in the payload.
 */
export async function handleWebhook(_urlProvider: string, rawBody: string, signature: string) {
  const provider = paymentProvider(); // env-pinned, ignores the URL segment
  const valid = provider.verifyWebhook(rawBody, signature);
  let body: { id?: string; type?: string; data?: Record<string, unknown> };
  try {
    body = JSON.parse(rawBody);
  } catch {
    throw ApiError.badRequest('WEBHOOK_BODY', 'Invalid JSON');
  }
  const eventId = body.id;
  if (!eventId) throw ApiError.badRequest('WEBHOOK_ID', 'Missing event id');

  const existing = await db('payment_webhook_events').where({ provider: provider.name, provider_event_id: eventId }).first();
  if (existing?.processed_at) return { duplicate: true };
  if (!existing) {
    await db('payment_webhook_events').insert({ provider: provider.name, provider_event_id: eventId, type: body.type, payload: JSON.stringify(body), signature_valid: valid }).onConflict(['provider', 'provider_event_id']).ignore();
  }
  if (!valid) throw new ApiError(400, 'WEBHOOK_INVALID', 'Signature verification failed');

  // Capture a payment: settle the referenced server-created intent (never trust payload amounts/users).
  if (body.type === 'payment.captured' && body.data?.providerIntentId) {
    await captureIntent(provider.name, String(body.data.providerIntentId));
  }
  await db('payment_webhook_events').where({ provider: provider.name, provider_event_id: eventId }).update({ processed_at: new Date() });
  return { processed: true };
}

/** Settle a CREATED intent into the ledger for its own recorded user/amount. Idempotent. */
export async function captureIntent(providerName: string, providerIntentId: string): Promise<void> {
  await db.transaction(async (trx) => {
    const intent = await trx('payment_intents').where({ provider: providerName, provider_intent_id: providerIntentId }).forUpdate().first();
    if (!intent || intent.status === 'CAPTURED') return;
    const amount = Number(intent.amount_minor);
    if (intent.purpose === 'TOPUP') {
      await postJournal(trx, 'DEPOSIT_IN', [
        { account: platformExternal(), direction: 'DEBIT', amountMinor: amount },
        { account: userAvailable(intent.user_id), direction: 'CREDIT', amountMinor: amount },
      ], { referenceType: 'payment_intent', referenceId: intent.id, description: 'Wallet top-up (provider capture)' });
    } else if (intent.purpose === 'PURCHASE' && intent.order_id) {
      await postJournal(trx, 'PURCHASE_IN', [
        { account: platformExternal(), direction: 'DEBIT', amountMinor: amount },
        { account: orderEscrow(intent.order_id), direction: 'CREDIT', amountMinor: amount },
      ], { referenceType: 'payment_intent', referenceId: intent.id, description: 'Order payment (provider capture)' });
    }
    await trx('payment_intents').where({ id: intent.id }).update({ status: 'CAPTURED', confirmed_at: new Date() });
    logger.info('[payments] intent captured via webhook', { providerIntentId, purpose: intent.purpose });
  });
}
