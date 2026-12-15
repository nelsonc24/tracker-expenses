/**
 * Which transactions count towards income, spending and category totals,
 * for rows already loaded into memory. Safe to use in client components.
 *
 * A transfer between the user's own accounts is not income or spending: the
 * money only moved. A cancelled transaction never happened. The SQL version
 * of the same rule is `countedInTotals()` in `./exclude`.
 */

type Countable = { isTransfer?: boolean | null; status?: string | null }
type Amounted = Countable & { amount: string | number | null | undefined }

export function isCountedInTotals(tx: Countable): boolean {
  return tx.isTransfer !== true && tx.status !== 'cancelled'
}

function toNumber(value: string | number | null | undefined): number {
  const n = typeof value === 'number' ? value : parseFloat(value ?? '')
  return Number.isFinite(n) ? n : 0
}

/** Money spent: the counted outgoing amounts, as a positive number. */
export function totalSpending(rows: Amounted[]): number {
  let total = 0
  for (const row of rows) {
    if (!isCountedInTotals(row)) continue
    const amount = toNumber(row.amount)
    if (amount < 0) total -= amount
  }
  return round2(total)
}

/**
 * Spending against a budget's categories. A refund in the same categories
 * lowers it (a $50 purchase refunded in full is $0 spent), but never below 0.
 */
export function budgetSpent(rows: Amounted[]): number {
  let net = 0
  for (const row of rows) {
    if (!isCountedInTotals(row)) continue
    net -= toNumber(row.amount)
  }
  return Math.max(0, round2(net))
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}
