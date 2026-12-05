// Account balance model.
//
// `accounts.balance` is the balance the user saw at the bank on `balanceAsOf`
// (a calendar date in Australia/Sydney). Transactions dated on or before that
// day are already part of it, so only later transactions are added. Without
// this anchor, typing today's balance and then importing older statements
// counted that history twice.
//
// `balanceAsOf = null` means the balance is an opening balance before every
// transaction (all transactions are added).
//
// Liabilities (credit cards, loans) are negative when money is owed, so net
// worth is simply the sum of every account.

export const BALANCE_TIME_ZONE = 'Australia/Sydney'

/** Today's date (YYYY-MM-DD) in the app's time zone. */
export function todayInAppTimeZone(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: BALANCE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

/**
 * First instant whose transactions are NOT yet in the anchored balance.
 * Transaction dates are stored as UTC midnight of the local calendar date.
 */
export function firstUncountedInstant(balanceAsOf: string): Date {
  const d = new Date(`${balanceAsOf}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d
}

export interface BalanceTransaction {
  amount: string | number
  transactionDate: Date | string
  status?: string | null
}

/** Pure version of the balance rule (the database query mirrors it). */
export function computeAccountBalance(
  account: { balance: string | number; balanceAsOf: string | null },
  transactions: BalanceTransaction[],
): number {
  const from = account.balanceAsOf ? firstUncountedInstant(account.balanceAsOf).getTime() : -Infinity
  let cents = Math.round(Number(account.balance) * 100)
  for (const tx of transactions) {
    if (tx.status === 'cancelled') continue
    if (new Date(tx.transactionDate).getTime() < from) continue
    cents += Math.round(Number(tx.amount) * 100)
  }
  return cents / 100
}

export const LIABILITY_TYPES = new Set(['credit', 'loan'])

export function isLiability(accountType: string): boolean {
  return LIABILITY_TYPES.has(accountType)
}

export interface AccountTotals {
  assets: number // sum of non-liability accounts
  debt: number // amount owed on liabilities (positive number)
  netWorth: number // sum of every account, liabilities negative
}

/**
 * Totals across accounts. Every account counts in net worth with its sign, so a
 * payment from a bank account to a card never makes money disappear, even if a
 * card balance was entered with the "wrong" sign.
 */
export function summariseAccounts(list: { accountType: string; calculatedBalance: number }[]): AccountTotals {
  let assets = 0
  let liabilities = 0
  for (const a of list) {
    if (isLiability(a.accountType)) liabilities += a.calculatedBalance
    else assets += a.calculatedBalance
  }
  const r = (n: number) => Math.round(n * 100) / 100
  return { assets: r(assets), debt: r(Math.max(0, -liabilities)), netWorth: r(assets + liabilities) }
}
