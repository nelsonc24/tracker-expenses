import { and, eq, ne, sql, type SQL } from 'drizzle-orm'
import { transactions } from '@/db/schema'

/**
 * Which transactions count towards income, spending and category totals.
 *
 * A transfer between the user's own accounts is not income or spending: the
 * money only moved. A cancelled transaction never happened. Every query that
 * sums or charts amounts uses these, so the numbers agree on every page.
 * For rows already in memory, use `isCountedInTotals()` from `./counted`.
 */

/** Drizzle condition: the row is not a transfer between own accounts. */
export function excludeTransfers(): SQL {
  return eq(transactions.isTransfer, false)
}

/** Drizzle condition: the row counts in income, spending and category totals. */
export function countedInTotals(): SQL {
  return and(excludeTransfers(), ne(transactions.status, 'cancelled')) as SQL
}

/**
 * SQL amount that is 0 for a transfer between own accounts, for queries that
 * still count every row (e.g. a category's transaction count) but must not
 * add transfers to a total.
 */
export function countedAmount(): SQL {
  return sql`case when ${transactions.isTransfer} then 0 else ${transactions.amount} end`
}
