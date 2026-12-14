import type { Knex } from 'knex';
import { ApiError } from '../common/problem';
import { publicId } from '../utils/ids';

export type OwnerType = 'PLATFORM' | 'USER' | 'ORDER';
export type AccountKind = 'CASH' | 'AVAILABLE' | 'HELD' | 'ESCROW' | 'FEES' | 'EXTERNAL';
export type Direction = 'DEBIT' | 'CREDIT';

export interface AccountRef { ownerType: OwnerType; ownerId: number; kind: AccountKind; currency?: string }
export interface JournalLine { account: AccountRef; direction: Direction; amountMinor: number }

/**
 * Value-flow double-entry: CREDIT adds value to an account, DEBIT removes it.
 * Every journal is balanced (Σ credits = Σ debits), so the sum of all account
 * balances is invariant at 0. `platform:EXTERNAL` is the boundary to the outside.
 */
async function getAccountForUpdate(trx: Knex.Transaction, ref: AccountRef) {
  const currency = ref.currency ?? 'INR';
  let acc = await trx('ledger_accounts')
    .where({ owner_type: ref.ownerType, owner_id: ref.ownerId, kind: ref.kind, currency })
    .forUpdate()
    .first();
  if (!acc) {
    await trx('ledger_accounts')
      .insert({ owner_type: ref.ownerType, owner_id: ref.ownerId, kind: ref.kind, currency, balance_minor: 0 })
      .onConflict(['owner_type', 'owner_id', 'kind', 'currency'])
      .ignore();
    acc = await trx('ledger_accounts')
      .where({ owner_type: ref.ownerType, owner_id: ref.ownerId, kind: ref.kind, currency })
      .forUpdate()
      .first();
  }
  return acc;
}

export async function postJournal(
  trx: Knex.Transaction,
  kind: string,
  lines: JournalLine[],
  opts: { referenceType?: string; referenceId?: string | number; description?: string; createdBy?: number } = {},
): Promise<number> {
  const debit = lines.filter((l) => l.direction === 'DEBIT').reduce((s, l) => s + l.amountMinor, 0);
  const credit = lines.filter((l) => l.direction === 'CREDIT').reduce((s, l) => s + l.amountMinor, 0);
  if (debit !== credit) throw new ApiError(500, 'LEDGER_UNBALANCED', `Journal not balanced (debit ${debit} != credit ${credit})`);
  if (lines.some((l) => l.amountMinor <= 0)) throw ApiError.badRequest('LEDGER_AMOUNT', 'Amounts must be positive');

  const journalId = await trx('ledger_journals')
    .insert({ public_id: publicId(), kind, reference_type: opts.referenceType ?? null, reference_id: opts.referenceId != null ? String(opts.referenceId) : null, description: opts.description ?? null, created_by: opts.createdBy ?? null })
    .then((r) => r[0] as number);

  for (const line of lines) {
    const acc = await getAccountForUpdate(trx, line.account);
    const delta = line.direction === 'CREDIT' ? line.amountMinor : -line.amountMinor;
    const newBalance = Number(acc.balance_minor) + delta;
    // Invariant: value-holding accounts can never go negative — blocks double-drains and overdrafts.
    if (newBalance < 0 && ['AVAILABLE', 'HELD', 'ESCROW', 'FEES'].includes(line.account.kind)) {
      throw new ApiError(400, 'LEDGER_INSUFFICIENT', `Insufficient funds in ${line.account.ownerType}:${line.account.kind}`);
    }
    await trx('ledger_accounts').where({ id: acc.id }).update({ balance_minor: newBalance, version: acc.version + 1 });
    await trx('ledger_entries').insert({ journal_id: journalId, account_id: acc.id, direction: line.direction, amount_minor: line.amountMinor, balance_after_minor: newBalance });
  }
  return journalId;
}

export async function getBalance(trx: Knex.Transaction | undefined, ref: AccountRef, dbFallback: Knex): Promise<number> {
  const q = trx ?? dbFallback;
  const currency = ref.currency ?? 'INR';
  const acc = await q('ledger_accounts').where({ owner_type: ref.ownerType, owner_id: ref.ownerId, kind: ref.kind, currency }).first();
  return acc ? Number(acc.balance_minor) : 0;
}

// Convenience account refs
export const platformExternal = (currency = 'INR'): AccountRef => ({ ownerType: 'PLATFORM', ownerId: 0, kind: 'EXTERNAL', currency });
export const platformFees = (currency = 'INR'): AccountRef => ({ ownerType: 'PLATFORM', ownerId: 0, kind: 'FEES', currency });
export const userAvailable = (userId: number, currency = 'INR'): AccountRef => ({ ownerType: 'USER', ownerId: userId, kind: 'AVAILABLE', currency });
export const userHeld = (userId: number, currency = 'INR'): AccountRef => ({ ownerType: 'USER', ownerId: userId, kind: 'HELD', currency });
export const orderEscrow = (orderId: number, currency = 'INR'): AccountRef => ({ ownerType: 'ORDER', ownerId: orderId, kind: 'ESCROW', currency });
