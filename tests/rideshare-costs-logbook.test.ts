import { describe, expect, test } from 'vitest'
import { classifyCarCost, countableAmount } from '@/lib/rideshare/car-costs'
import { summariseLogbook } from '@/lib/rideshare/logbook'
import { matchPayouts } from '@/lib/rideshare/payouts'
import { receiptToFormValues } from '@/lib/rideshare/receipt-ai'
import { summariseRideshare } from '@/lib/rideshare/summary'

describe('classifyCarCost', () => {
  test.each([
    ['Direct Debit 372582 Nissan Financial', 'loan'],
    ['LINKT SYDNEY TOLL TOPUP', 'tolls'],
    ['BUDGET DIRECT INSURANCE', 'insurance'],
    ['NRMA MOTOR INSURANCE', 'insurance'],
    ['SERVICE NSW REGO RENEWAL', 'rego'],
    ['ULTRA TUNE BLACKTOWN', 'service'],
    ['BEAUREPAIRES PARRAMATTA', 'tyres'],
    ['WILSON PARKING SYDNEY', 'parking'],
    ['SPLASH CAR WASH', 'carwash'],
  ])('%s -> %s', (description, kind) => {
    expect(classifyCarCost({ description, amount: -100 })).toBe(kind)
  })

  test('fuel, income, transfers and unrelated spending are not car costs', () => {
    expect(classifyCarCost({ description: 'EFTPOS BP PARRAMATTA', amount: -70 })).toBeNull()
    expect(classifyCarCost({ description: 'LINKT REFUND', amount: 20 })).toBeNull()
    expect(classifyCarCost({ description: 'NRMA INSURANCE', amount: -100, isTransfer: true })).toBeNull()
    expect(classifyCarCost({ description: 'WOOLWORTHS METRO', amount: -30 })).toBeNull()
    expect(classifyCarCost({ description: 'SERVICE NSW DRIVER LICENCE', amount: -60 })).toBeNull()
  })

  test('a loan repayment counts only its interest', () => {
    expect(countableAmount({ kind: 'loan', amount: 508.02, interest: 96.4 })).toBe(96.4)
    expect(countableAmount({ kind: 'loan', amount: 508.02, interest: null })).toBe(0)
    expect(countableAmount({ kind: 'tolls', amount: 40, interest: null })).toBe(40)
  })
})

describe('summariseLogbook', () => {
  const shifts = [
    { logDate: '2026-09-01', startOdometer: 50_000, endOdometer: 50_200, businessKm: 200 },
    { logDate: '2026-09-02', startOdometer: 50_220, endOdometer: 50_400, businessKm: 170 }, // 20 km personal before, 10 during
  ]

  test('business % is business km over all km between the first and last readings', () => {
    const s = summariseLogbook(shifts)
    expect(s.totalKm).toBe(400)
    expect(s.businessKm).toBe(370)
    expect(s.businessUsePct).toBe(92.5)
    expect(s.meetsTwelveWeeks).toBe(false)
  })

  test('fuel odometer readings inside the period widen the total', () => {
    const s = summariseLogbook(shifts, [{ date: '2026-09-02', odometer: 50_450 }, { date: '2026-12-01', odometer: 60_000 }])
    expect(s.totalKm).toBe(450)
    expect(s.businessUsePct).toBe(82.2)
  })

  test('twelve weeks is 84 days from the first to the last shift', () => {
    const s = summariseLogbook([
      ...shifts,
      { logDate: '2026-11-23', startOdometer: 58_000, endOdometer: 58_300, businessKm: 300 },
    ])
    expect(s.days).toBe(84)
    expect(s.meetsTwelveWeeks).toBe(true)
  })

  test('bad readings are reported', () => {
    const s = summariseLogbook([{ logDate: '2026-09-01', startOdometer: 100, endOdometer: 90, businessKm: 5 }])
    expect(s.warnings.length).toBeGreaterThan(0)
  })
})

describe('matchPayouts', () => {
  const deposits = [
    { id: 'd1', date: '2026-11-17', amount: 1423.53, description: 'UBER B.V.' },
    { id: 'd2', date: '2026-11-10', amount: 1314.74, description: 'UBER B.V.' },
    { id: 'd3', date: '2026-11-03', amount: 999, description: 'SALARY' },
  ]

  test('matches each payout to a same-amount deposit arriving within a few days', () => {
    const r = matchPayouts(
      [
        { date: '2026-11-16', amount: 1423.53, weekStart: '2026-11-16' },
        { date: '2026-11-09', amount: 1314.74, weekStart: '2026-11-09' },
        { date: '2026-11-02', amount: 1040.5, weekStart: '2026-11-02' },
      ],
      deposits,
    )
    expect(r.map(p => p.deposit?.id ?? null)).toEqual([null, 'd2', 'd1'])
  })

  test('a deposit is used once, and one arriving too late is not matched', () => {
    const r = matchPayouts(
      [
        { date: '2026-11-16', amount: 1423.53, weekStart: 'a' },
        { date: '2026-11-16', amount: 1423.53, weekStart: 'b' },
        { date: '2026-11-01', amount: 999, weekStart: 'c' },
      ],
      deposits,
    )
    expect(r.filter(p => p.deposit).length).toBe(2)
    expect(matchPayouts([{ date: '2026-11-01', amount: 1423.53, weekStart: 'x' }], deposits)[0].deposit).toBeNull()
  })
})

describe('receiptToFormValues', () => {
  test('drops zeros and implausible numbers', () => {
    const v = receiptToFormValues({
      isFuel: true, date: '2026-11-20', merchant: ' BP Westmead ', total: 84.53, gst: 7.68,
      litres: 42.5, pricePerLitre: 198.9, fuelGrade: 'E10', hasAbn: true,
    })
    expect(v).toMatchObject({ date: '2026-11-20', merchant: 'BP Westmead', total: 84.53, litres: 42.5, pricePerLitre: null, taxInvoice: true })
    const none = receiptToFormValues({
      isFuel: false, date: '20/11/2026', merchant: '', total: 0, gst: 0, litres: 10, pricePerLitre: 2, fuelGrade: '', hasAbn: false,
    })
    expect(none).toMatchObject({ date: null, merchant: null, total: null, litres: null, pricePerLitre: null })
  })
})

describe('summariseRideshare with car costs', () => {
  test('car costs reduce profit by their business share; loans by their interest only', () => {
    const s = summariseRideshare(
      [{ periodStart: '2026-11-02', fare: 1100, serviceFee: -300, yourEarnings: 850, previousWeeks: 0, refundsAndExpenses: 0, tripCount: 50 }],
      [{ logDate: '2026-11-03', total: 110, gst: 10, status: 'active' }],
      90,
      [
        { costDate: '2026-11-05', kind: 'insurance', amount: 220, interest: null, gst: null, status: 'active' },
        { costDate: '2026-11-12', kind: 'loan', amount: 508.02, interest: 100, gst: null, status: 'active' },
        { costDate: '2026-11-13', kind: 'tolls', amount: 50, interest: null, gst: null, status: 'dismissed' },
      ],
    )
    expect(s.total.carCosts).toBe(320)
    expect(s.total.carCostsBusiness).toBe(288)
    expect(s.total.fuelBusiness).toBe(99)
    expect(s.total.profit).toBe(463) // 850 - 99 - 288
    // credits: 300/11 = 27.27 + fuel 10 x 0.9 = 9 + insurance 20 x 0.9 = 18 (loan has no GST)
    expect(s.total.gstCredits).toBe(54.27)
  })
})
