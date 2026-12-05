// Read-only balance check per account. Prints, for every account:
//   - the entered balance and its date (balance_as_of)
//   - the balance under the OLD rule (entered balance + every transaction)
//   - the balance under the NEW rule (entered balance + transactions after its date)
//   - the last running balance the bank itself reported in an imported file,
//     and what the app computes for that same day, with the difference.
//
//   DATABASE_URL=... npx tsx scripts/reconcile-accounts.ts [userId]
//
// Run before and after migration 0012 to see the effect. Writes nothing.

import 'dotenv/config'
import { asc, eq } from 'drizzle-orm'
import { db } from '../src/db'
import { accounts, transactions } from '../src/db/schema'
import { computeAccountBalance } from '../src/lib/account-balance'

function bankBalanceOf(row: { balance: string | null; originalData: Record<string, unknown> | null }): number | null {
  if (row.balance !== null) return parseFloat(row.balance)
  const raw = row.originalData?.balance
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? parseFloat(raw) : NaN
  return Number.isFinite(n) ? n : null
}

async function main() {
  const userId = process.argv[2]
  const list = await db
    .select()
    .from(accounts)
    .where(userId ? eq(accounts.userId, userId) : undefined)
    .orderBy(asc(accounts.name))

  for (const account of list) {
    const rows = await db
      .select({
        amount: transactions.amount,
        transactionDate: transactions.transactionDate,
        status: transactions.status,
        balance: transactions.balance,
        originalData: transactions.originalData,
      })
      .from(transactions)
      .where(eq(transactions.accountId, account.id))
      .orderBy(asc(transactions.transactionDate))

    const oldRule = computeAccountBalance({ balance: account.balance, balanceAsOf: null }, rows)
    const newRule = computeAccountBalance({ balance: account.balance, balanceAsOf: account.balanceAsOf ?? null }, rows)

    // Latest row carrying a bank-reported balance. Rows on one day can come in any
    // order, so compare at the end of that day.
    const withBank = rows.filter(r => bankBalanceOf(r) !== null)
    const last = withBank[withBank.length - 1]
    let bankLine = 'no running balance in imported files'
    if (last) {
      const day = last.transactionDate.toISOString().slice(0, 10)
      const sameDay = withBank.filter(r => r.transactionDate.toISOString().slice(0, 10) === day)
      const bank = bankBalanceOf(sameDay[sameDay.length - 1])!
      const upToDay = rows.filter(r => r.transactionDate.toISOString().slice(0, 10) <= day)
      const app = computeAccountBalance({ balance: account.balance, balanceAsOf: account.balanceAsOf ?? null }, upToDay)
      const diff = Math.round((app - bank) * 100) / 100
      bankLine = `bank said ${bank.toFixed(2)} on ${day}; app says ${app.toFixed(2)} (difference ${diff.toFixed(2)})`
      if (account.balanceAsOf && day < account.balanceAsOf) {
        bankLine += ' [bank figure is older than the entered balance; compare is approximate]'
      }
    }

    console.log(`\n${account.name} (${account.institution}, ${account.accountType})`)
    console.log(`  entered balance ${account.balance} as of ${account.balanceAsOf ?? '(opening balance)'}; ${rows.length} transactions`)
    console.log(`  old rule ${oldRule.toFixed(2)}   new rule ${newRule.toFixed(2)}   change ${(newRule - oldRule).toFixed(2)}`)
    console.log(`  ${bankLine}`)
  }
  process.exit(0)
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
