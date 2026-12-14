import { db, withTransaction } from '../config/database';
import { ApiError } from '../common/problem';
import { publicId } from '../utils/ids';
import { postJournal, getBalance, platformExternal, userAvailable, userHeld } from './ledger.service';
import { paymentProvider } from './providers/payments';
import { captureIntent } from './payments.service';
import { writeAudit } from './audit.service';

const MAX_TOPUP_MINOR = 100_000_000; // ₹10,00,000 per top-up

/**
 * Start a wallet top-up.
 *  - SIMULATED provider: credits instantly (no gateway) and returns the fresh balances.
 *  - RAZORPAY provider: creates a Razorpay order and returns the checkout params; the wallet is
 *    credited only after the browser completes payment and /wallet/topup/verify confirms it.
 */
export async function topUp(userId: number, amountMinor: number) {
  if (amountMinor <= 0) throw ApiError.badRequest('BAD_AMOUNT', 'Amount must be positive');
  if (amountMinor > MAX_TOPUP_MINOR) throw ApiError.badRequest('AMOUNT_TOO_LARGE', 'Amount exceeds the per-top-up limit');
  const provider = paymentProvider();
  const intent = await provider.createIntent({ amountMinor, currency: 'INR', purpose: 'TOPUP', reference: `topup-${userId}-${Date.now().toString(36)}` });

  if (provider.requiresCheckout) {
    // Record a PENDING intent; funds settle on verify/webhook, not now.
    const pid = publicId();
    await db('payment_intents').insert({ public_id: pid, user_id: userId, purpose: 'TOPUP', amount_minor: amountMinor, currency: 'INR', provider: provider.name, provider_intent_id: intent.providerIntentId, status: 'CREATED' });
    await writeAudit({ actorUserId: userId, action: 'wallet.topup_started', entityType: 'user', entityId: userId, newValue: { amountMinor, orderId: intent.providerIntentId } });
    return {
      mode: 'CHECKOUT' as const,
      provider: provider.name,
      orderId: intent.providerIntentId,
      amountMinor,
      currency: 'INR',
      keyId: provider.publicKey(),
      intentId: pid,
    };
  }

  // Simulated: credit immediately.
  await withTransaction(async (trx) => {
    await trx('payment_intents').insert({ public_id: publicId(), user_id: userId, purpose: 'TOPUP', amount_minor: amountMinor, currency: 'INR', provider: provider.name, provider_intent_id: intent.providerIntentId, status: 'CAPTURED', confirmed_at: new Date() });
    await postJournal(trx, 'DEPOSIT_IN', [
      { account: platformExternal(), direction: 'DEBIT', amountMinor },
      { account: userAvailable(userId), direction: 'CREDIT', amountMinor },
    ], { referenceType: 'user', referenceId: userId, description: 'Wallet top-up', createdBy: userId });
    await writeAudit({ actorUserId: userId, action: 'wallet.topup', entityType: 'user', entityId: userId, newValue: { amountMinor } }, trx);
  });
  return { mode: 'INSTANT' as const, ...(await balances(userId)) };
}

/** Confirm a Razorpay checkout: verify the callback signature, then credit the wallet (idempotent). */
export async function verifyTopUp(userId: number, input: { orderId: string; paymentId: string; signature: string }) {
  const provider = paymentProvider();
  if (!provider.requiresCheckout) throw ApiError.badRequest('NOT_APPLICABLE', 'This provider does not use checkout verification');
  if (!provider.verifyPaymentSignature(input.orderId, input.paymentId, input.signature)) {
    throw new ApiError(400, 'SIGNATURE_INVALID', 'Payment signature verification failed');
  }
  const intent = await db('payment_intents').where({ provider: provider.name, provider_intent_id: input.orderId, user_id: userId, purpose: 'TOPUP' }).first();
  if (!intent) throw ApiError.notFound('Payment not found');
  // captureIntent is idempotent — safe if the webhook already settled it.
  await captureIntent(provider.name, input.orderId);
  await db('payment_intents').where({ id: intent.id }).update({ provider_payment_id: input.paymentId });
  await writeAudit({ actorUserId: userId, action: 'wallet.topup', entityType: 'user', entityId: userId, newValue: { amountMinor: Number(intent.amount_minor), orderId: input.orderId } });
  return { mode: 'CAPTURED' as const, ...(await balances(userId)) };
}

export async function balances(userId: number) {
  const available = await getBalance(undefined, userAvailable(userId), db);
  const held = await getBalance(undefined, userHeld(userId), db);
  const journals = await db('ledger_entries as e')
    .join('ledger_accounts as a', 'a.id', 'e.account_id')
    .join('ledger_journals as j', 'j.id', 'e.journal_id')
    .where({ 'a.owner_type': 'USER', 'a.owner_id': userId })
    .orderBy('e.id', 'desc')
    .limit(50)
    .select('j.kind', 'a.kind as account', 'e.direction', 'e.amount_minor as amountMinor', 'e.balance_after_minor as balanceAfterMinor', 'e.created_at as at');
  return { availableMinor: available, heldMinor: held, currency: 'INR', journals };
}

export async function withdraw(userId: number, amountMinor: number) {
  if (amountMinor <= 0) throw ApiError.badRequest('BAD_AMOUNT', 'Amount must be positive');
  return withTransaction(async (trx) => {
    const avail = await getBalance(trx, userAvailable(userId), db);
    if (avail < amountMinor) throw ApiError.badRequest('INSUFFICIENT_FUNDS', 'Insufficient available balance');
    const journalId = await postJournal(trx, 'PAYOUT', [
      { account: userAvailable(userId), direction: 'DEBIT', amountMinor },
      { account: platformExternal(), direction: 'CREDIT', amountMinor },
    ], { referenceType: 'user', referenceId: userId, description: 'Payout', createdBy: userId });
    await trx('payouts').insert({ public_id: publicId(), user_id: userId, amount_minor: amountMinor, currency: 'INR', provider: 'SIMULATED', status: 'PAID', journal_id: journalId, created_by: userId });
    await writeAudit({ actorUserId: userId, action: 'wallet.withdraw', entityType: 'user', entityId: userId, newValue: { amountMinor } }, trx);
    return { withdrawnMinor: amountMinor };
  });
}
