import { describe, expect, test } from 'vitest'
import {
  computeAccountBalance,
  firstUncountedInstant,
  isValidIsoDate,
  summariseAccounts,
  todayInAppTimeZone,
} from '@/lib/account-balance'
import { cleanAmount } from '@/lib/csv-processing'

const tx = (date: string, amount: number, status = 'cleared') => ({
  transactionDate: new Date(`${date}T00:00:00Z`),
  amount: amount.toFixed(2),
  status,
})

describe('computeAccountBalance', () => {
  // Bank showed $1,000 at the end of 10 Aug. The user then imports a CSV
  // covering July–August: those older rows are already inside the $1,000.
  const history = [tx('2026-07-05', 2000), tx('2026-07-20', -500), tx('2026-08-10', -50)]

  test('history imported after entering today\'s balance is not counted twice', () => {
    const account = { balance: '1000.00', balanceAsOf: '2026-08-10' }
    expect(computeAccountBalance(account, history)).toBe(1000)
  })

  test('transactions after the balance date are added', () => {
    const account = { balance: '1000.00', balanceAsOf: '2026-08-10' }
    expect(computeAccountBalance(account, [...history, tx('2026-08-11', -120.55), tx('2026-08-12', 300)])).toBe(1179.45)
  })

  test('without a date the balance is an opening balance before every transaction', () => {
    expect(computeAccountBalance({ balance: '0', balanceAsOf: null }, history)).toBe(1450)
  })

  test('cancelled transactions do not count', () => {
    const account = { balance: '100', balanceAsOf: '2026-08-10' }
    expect(computeAccountBalance(account, [tx('2026-08-11', -40, 'cancelled'), tx('2026-08-11', -10)])).toBe(90)
  })

  test('sums in cents, so many small amounts do not drift', () => {
    const many = Array.from({ length: 1000 }, (_, i) => tx(`2026-09-${String((i % 28) + 1).padStart(2, '0')}`, 0.1))
    expect(computeAccountBalance({ balance: '0.2', balanceAsOf: '2026-08-31' }, many)).toBe(100.2)
  })
})

describe('summariseAccounts', () => {
  test('a transfer from savings to a credit card leaves net worth unchanged', () => {
    const before = summariseAccounts([
      { accountType: 'savings', calculatedBalance: 5000 },
      { accountType: 'credit', calculatedBalance: -1200 },
    ])
    const after = summariseAccounts([
      { accountType: 'savings', calculatedBalance: 4500 },
      { accountType: 'credit', calculatedBalance: -700 },
    ])
    expect(before.netWorth).toBe(3800)
    expect(after.netWorth).toBe(3800)
    expect(after.debt).toBe(700)
  })

  test('a card in credit still counts toward net worth instead of vanishing', () => {
    const totals = summariseAccounts([
      { accountType: 'checking', calculatedBalance: 1000 },
      { accountType: 'credit', calculatedBalance: 50 },
      { accountType: 'loan', calculatedBalance: -20000 },
    ])
    expect(totals).toEqual({ assets: 1000, debt: 19950, netWorth: -18950 })
  })
})

describe('dates', () => {
  test('the first uncounted instant is the start of the next day', () => {
    expect(firstUncountedInstant('2026-12-31').toISOString()).toBe('2027-01-01T00:00:00.000Z')
  })

  test('validates calendar dates', () => {
    expect(isValidIsoDate('2026-02-28')).toBe(true)
    expect(isValidIsoDate('2026-02-31')).toBe(false)
    expect(isValidIsoDate('28/02/2026')).toBe(false)
  })

  test('today uses the Sydney calendar date', () => {
    // 20:00 UTC on 10 Aug is already 11 Aug in Sydney
    expect(todayInAppTimeZone(new Date('2026-08-10T20:00:00Z'))).toBe('2026-08-11')
  })
})

describe('cleanAmount sign notations', () => {
  test.each([
    ['(45.00)', -45],
    ['$1,234.56', 1234.56],
    ['-$12.00', -12],
    ['50.00-', -50],
    ['50.00DR', -50],
    ['50.00 CR', 50],
    ['+20.00', 20],
    ['"-508.02"', -508.02],
    ['($1,000.00)', -1000],
  ])('%s -> %d', (input, expected) => {
    expect(parseFloat(cleanAmount(input))).toBe(expected)
  })
})
