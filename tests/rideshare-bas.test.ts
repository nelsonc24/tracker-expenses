import { describe, expect, test } from 'vitest'
import { computeBas, quarterOf, quartersBetween, type BasPurchase, type BasWeek } from '@/lib/rideshare/bas'

describe('quarters', () => {
  test.each([
    ['2026-08-15', '2026-07', 'Jul–Sep 2026', '2026-07-01', '2026-09-30', '2026-10-28'],
    ['2026-12-31', '2026-10', 'Oct–Dec 2026', '2026-10-01', '2026-12-31', '2027-02-28'],
    ['2027-02-01', '2027-01', 'Jan–Mar 2027', '2027-01-01', '2027-03-31', '2027-04-28'],
    ['2027-06-30', '2027-04', 'Apr–Jun 2027', '2027-04-01', '2027-06-30', '2027-07-28'],
  ])('%s is in %s', (date, key, label, start, end, due) => {
    expect(quarterOf(date)).toEqual({ key, label, start, end, due })
  })

  test('quartersBetween crosses a year', () => {
    expect(quartersBetween('2026-08-01', '2027-02-10').map(q => q.key)).toEqual(['2026-07', '2026-10', '2027-01'])
  })
})

describe('computeBas', () => {
  const q = quarterOf('2026-11-01')
  const week = (periodStart: string, fare: number, serviceFee: number): BasWeek => ({
    periodStart, fare, serviceFee, promotions: 20, tips: 5, tolls: 8,
  })
  const buy = (p: Partial<BasPurchase>): BasPurchase => ({
    date: '2026-11-03', kind: 'fuel', description: null, amount: 110, gst: null, hasReceipt: true, status: 'active', ...p,
  })

  test('G1, 1A, 1B and net GST', () => {
    const r = computeBas(
      q,
      [week('2026-11-02', 1100, -275), week('2026-12-28', 550, -110), week('2026-09-28', 999, -99)],
      [
        buy({}), // fuel GST 10
        buy({ kind: 'insurance', amount: 220 }), // GST 20
        buy({ kind: 'loan', amount: 508 }), // no GST
        buy({ kind: 'tolls', amount: 50, status: 'dismissed' }),
        buy({ date: '2027-01-02', amount: 999 }), // next quarter
      ],
      90,
    )
    expect(r.weeks).toBe(2)
    expect(r.g1).toBe(1650)
    expect(r.label1A).toBe(150)
    // service fee 385/11 = 35, fuel 10 x 0.9 = 9, car 20 x 0.9 = 18
    expect(r.credits).toEqual({ uberServiceFee: 35, fuel: 9, carCosts: 18 })
    expect(r.label1B).toBe(62)
    expect(r.netGst).toBe(88)
    expect(r.otherIncome).toEqual({ promotions: 40, tips: 10, tollReimbursements: 16 })
    expect(r.purchases).toBe(3)
  })

  test('a GST amount typed from the receipt wins over 1/11', () => {
    const r = computeBas(q, [], [buy({ amount: 110, gst: 7.5 })], 100)
    expect(r.credits.fuel).toBe(7.5)
    expect(r.netGst).toBe(-7.5) // refund
  })

  test('no business % assumes 100', () => {
    expect(computeBas(q, [], [buy({})], null).businessUsePct).toBe(100)
  })

  test('purchases over $82.50 without a receipt are flagged, except loan and rego', () => {
    const r = computeBas(q, [], [
      buy({ amount: 90, hasReceipt: false, description: 'BP' }),
      buy({ amount: 80, hasReceipt: false }),
      buy({ kind: 'loan', amount: 508, hasReceipt: false }),
      buy({ kind: 'rego', amount: 900, hasReceipt: false }),
      buy({ amount: 120, hasReceipt: true }),
    ], 90)
    expect(r.missingTaxInvoices).toEqual([{ date: '2026-11-03', description: 'BP', amount: 90 }])
  })
})
