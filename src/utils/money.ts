/** Money as integer minor units (paise) plus an ISO-4217 currency code. */
export interface Money {
  amountMinor: number;
  currency: string;
}

export function money(amountMinor: number, currency = 'INR'): Money {
  if (!Number.isInteger(amountMinor)) throw new Error('amountMinor must be an integer (minor units)');
  return { amountMinor, currency };
}

export function addMoney(a: Money, b: Money): Money {
  if (a.currency !== b.currency) throw new Error('cannot add different currencies');
  return { amountMinor: a.amountMinor + b.amountMinor, currency: a.currency };
}

/** Banker's rounding of a basis-point fee on an amount. */
export function feeMinor(amountMinor: number, bps: number): number {
  const raw = (amountMinor * bps) / 10_000;
  const floor = Math.floor(raw);
  const diff = raw - floor;
  if (diff < 0.5) return floor;
  if (diff > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}
