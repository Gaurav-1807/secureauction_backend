import { db } from '../config/database';
import { logger } from '../config/logger';

/** Nightly integrity check: value is conserved (Σ balances = 0) and each balance equals its entries. */
export async function checkLedger(currency = 'INR') {
  const totals = await db('ledger_accounts').where({ currency }).sum<{ s: number }[]>('balance_minor as s');
  const sumBalance = Number(totals[0]?.s ?? 0);

  const rows = await db('ledger_entries as e')
    .join('ledger_accounts as a', 'a.id', 'e.account_id')
    .where('a.currency', currency)
    .groupBy('e.account_id')
    .select('e.account_id')
    .select(db.raw("SUM(CASE WHEN e.direction='CREDIT' THEN e.amount_minor ELSE -e.amount_minor END) as computed"));
  const computed = new Map<number, number>(rows.map((r: { account_id: number; computed: string }) => [r.account_id, Number(r.computed)]));
  const accounts = await db('ledger_accounts').where({ currency }).select('id', 'balance_minor');
  const mismatches = accounts
    .filter((a) => Number(a.balance_minor) !== (computed.get(a.id) ?? 0))
    .map((a) => ({ accountId: a.id, stored: Number(a.balance_minor), computed: computed.get(a.id) ?? 0 }));

  const negatives = accounts
    .filter((a) => Number(a.balance_minor) < 0)
    .filter((a) => true) // all listed; the value-holding kinds are the concern (checked below via kind query)
    .map((a) => ({ accountId: a.id, balance: Number(a.balance_minor) }));
  const negValueAccounts = (await db('ledger_accounts').where({ currency }).whereIn('kind', ['AVAILABLE', 'HELD', 'ESCROW', 'FEES']).where('balance_minor', '<', 0).select('id', 'owner_type', 'owner_id', 'kind', 'balance_minor'));
  const balanced = sumBalance === 0 && mismatches.length === 0 && negValueAccounts.length === 0;
  if (!balanced) logger.error('[reconciliation] LEDGER IMBALANCE', { sumBalance, mismatchCount: mismatches.length, negativeValueAccounts: negValueAccounts.length });
  else logger.info('[reconciliation] ledger balanced', { accounts: accounts.length });
  return { balanced, currency, sumBalanceMinor: sumBalance, accountCount: accounts.length, mismatches, negativeAccounts: negValueAccounts };
}
