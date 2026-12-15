import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { PgDialect } from 'drizzle-orm/pg-core'
import { budgetSpent, isCountedInTotals, totalSpending } from '@/lib/transfers/counted'
import { countedAmount, countedInTotals, excludeTransfers } from '@/lib/transfers/exclude'

describe('isCountedInTotals', () => {
  it('counts ordinary rows', () => {
    expect(isCountedInTotals({ isTransfer: false, status: 'cleared' })).toBe(true)
    expect(isCountedInTotals({ isTransfer: false, status: 'pending' })).toBe(true)
    expect(isCountedInTotals({})).toBe(true)
  })

  it('skips transfers between own accounts and cancelled rows', () => {
    expect(isCountedInTotals({ isTransfer: true, status: 'cleared' })).toBe(false)
    expect(isCountedInTotals({ isTransfer: false, status: 'cancelled' })).toBe(false)
  })
})

describe('totalSpending', () => {
  it('adds only counted money out', () => {
    expect(
      totalSpending([
        { amount: '-40.10' },
        { amount: -9.9 },
        { amount: '2500', isTransfer: false }, // income
        { amount: '-500', isTransfer: true }, // to own savings
        { amount: '-20', status: 'cancelled' },
        { amount: 'not a number' },
      ]),
    ).toBe(50)
  })
})

describe('budgetSpent', () => {
  it('lets a refund in the same categories lower the spending', () => {
    expect(budgetSpent([{ amount: '-120' }, { amount: '-30' }, { amount: '50' }])).toBe(100)
  })

  it('never goes below zero', () => {
    expect(budgetSpent([{ amount: '-10' }, { amount: '25' }])).toBe(0)
  })

  it('ignores transfers and cancelled rows', () => {
    expect(
      budgetSpent([
        { amount: '-80' },
        { amount: '-1000', isTransfer: true },
        { amount: '-15', status: 'cancelled' },
        { amount: '200', isTransfer: true },
      ]),
    ).toBe(80)
  })
})

describe('countedInTotals (SQL)', () => {
  const dialect = new PgDialect()

  it('excludes transfers', () => {
    const { sql, params } = dialect.sqlToQuery(excludeTransfers())
    expect(sql).toBe('"transactions"."is_transfer" = $1')
    expect(params).toEqual([false])
  })

  it('excludes transfers and cancelled rows', () => {
    const { sql, params } = dialect.sqlToQuery(countedInTotals())
    expect(sql).toBe('("transactions"."is_transfer" = $1 and "transactions"."status" <> $2)')
    expect(params).toEqual([false, 'cancelled'])
  })

  it('zeroes transfer amounts', () => {
    expect(dialect.sqlToQuery(countedAmount()).sql).toBe(
      'case when "transactions"."is_transfer" then 0 else "transactions"."amount" end',
    )
  })
})

// Every analytics route, and every page that charts spending, must use the
// shared rule, so a new one can't quietly count transfers as spending again.
describe('totals use the shared transfer rule', () => {
  const root = join(__dirname, '..')
  const SHARED = /countedInTotals|countedAmount|isCountedInTotals|budgetSpent|totalSpending|getCategorySpending|getTransactionSummary/

  function routeFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      if (statSync(path).isDirectory()) return routeFiles(path)
      return name === 'route.ts' ? [path] : []
    })
  }

  const files = [
    ...routeFiles(join(root, 'src/app/api/analytics')),
    join(root, 'src/app/api/activities/[id]/analytics/route.ts'),
    join(root, 'src/app/api/mobile/dashboard/route.ts'),
    join(root, 'src/app/api/mobile/budgets/route.ts'),
    join(root, 'src/app/(dashboard)/dashboard/page.tsx'),
    join(root, 'src/app/(dashboard)/budgets/page.tsx'),
  ]

  it('finds the analytics routes', () => {
    expect(files.length).toBeGreaterThanOrEqual(15)
  })

  it.each(files.map((f) => [relative(root, f), f]))('%s', (_name, file) => {
    expect(readFileSync(file, 'utf8')).toMatch(SHARED)
  })
})
