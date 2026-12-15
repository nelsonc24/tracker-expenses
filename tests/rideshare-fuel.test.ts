import { describe, expect, test } from 'vitest'
import { businessShare, findSamePurchase, fuelStats, gstIncluded, isFuelPurchase } from '@/lib/rideshare/fuel'
import { fuelInputSchema, fuelValues } from '@/lib/rideshare/fuel-input'
import { summariseRideshare } from '@/lib/rideshare/summary'

describe('isFuelPurchase', () => {
  test.each([
    ['EFTPOS BP PARRAMATTA NSW', 'BP PARRAMATTA'],
    ['VISA PURCHASE AMPOL FOODARY BLACKTOWN', null],
    ['7-ELEVEN 2245 WESTMEAD', null],
    ['Shell Coles Express Penrith', null],
    ['CALTEX WOOLWORTHS SEVEN HILLS', null],
    ['UNITED 1234 RIVERSTONE', null],
    ['METRO PETROLEUM ROUSE HILL', null],
    ['Metco Petroleum Fairfield', null],
    ['Dayef Petroleum (Heidelberg)', null],
    ['Costco Fuel (Epping)', null],
    ['Shell Reddy Express (Mill Park)', null],
  ])('%s is fuel', (description, merchant) => {
    expect(isFuelPurchase({ description, merchant, amount: -65.4 })).toBe(true)
  })

  test.each([
    ['Woolworths Metro Parramatta'],
    ['UBER *TRIP HELP.UBER.COM'],
    ['Temporary Fuel Surcharge'],
    ['BPAY LATITUDE FINANCIAL'],
    ['Shellharbour Council rates'],
    ['Transfer to Ubank CommBank app for Petrol'],
    ['Transfer to A Person PayID Phone from CommBank app petrol money'],
    ['Fast Transfer to friend fuel'],
  ])('%s is not fuel', description => {
    expect(isFuelPurchase({ description, amount: -50 })).toBe(false)
  })

  test('a transfer between own accounts is never a fuel purchase', () => {
    expect(isFuelPurchase({ description: 'BP Bundoora', amount: -60, isTransfer: true })).toBe(false)
  })

  test('money coming in is never a fuel purchase', () => {
    expect(isFuelPurchase({ description: 'BP REFUND', amount: 20 })).toBe(false)
    expect(isFuelPurchase({ description: 'EFTPOS BP', amount: 20 })).toBe(false)
  })
})

describe('findSamePurchase', () => {
  const bank = [
    { id: 'a', date: '2026-11-10', amount: -72.15 },
    { id: 'b', date: '2026-11-14', amount: -72.15 },
    { id: 'c', date: '2026-11-11', amount: -60 },
  ]

  test('matches the same amount within two days, closest date first', () => {
    expect(findSamePurchase({ date: '2026-11-11', total: 72.15 }, bank)?.id).toBe('a')
    expect(findSamePurchase({ date: '2026-11-13', total: 72.15 }, bank)?.id).toBe('b')
  })

  test('does not match a different amount or a date too far away', () => {
    expect(findSamePurchase({ date: '2026-11-11', total: 72.16 }, bank)).toBeNull()
    expect(findSamePurchase({ date: '2026-11-20', total: 72.15 }, bank)).toBeNull()
  })
})

describe('fuelStats', () => {
  const fills = [
    { id: '1', logDate: '2026-11-01', odometer: 100_000, litres: 40, total: 80 },
    { id: '2', logDate: '2026-11-05', odometer: 100_500, litres: 45, total: 90 },
    { id: '3', logDate: '2026-11-09', odometer: 101_000, litres: 40, total: 82 },
    { id: '4', logDate: '2026-11-10', odometer: null, litres: null, total: 30 }, // bank only, no details
    { id: '5', logDate: '2026-11-11', odometer: null, litres: null, total: 999, status: 'dismissed' },
  ]

  test('totals ignore dismissed rows and count rows still missing details', () => {
    const s = fuelStats(fills)
    expect(s.totalSpent).toBe(282)
    expect(s.fills).toBe(4)
    expect(s.fillsMissingDetails).toBe(1)
  })

  test('economy uses fuel bought after the first reading over the km driven', () => {
    const s = fuelStats(fills.slice(0, 3))
    expect(s.kmTracked).toBe(1000)
    expect(s.litresPer100Km).toBe(8.5) // (45 + 40) L / 1000 km
    expect(s.costPerKm).toBe(0.172) // (90 + 82) / 1000
    expect(s.averagePricePerLitre).toBe(2.016) // 252 / 125
  })

  test('no economy with fewer than two odometer readings', () => {
    const s = fuelStats([fills[0], fills[3]])
    expect(s.litresPer100Km).toBeNull()
    expect(s.costPerKm).toBeNull()
  })
})

describe('fuelValues', () => {
  test('works out the total from litres and price', () => {
    const v = fuelValues(fuelInputSchema.parse({ logDate: '2026-11-10', litres: 42.5, pricePerLitre: 1.989 }))
    expect(v.total).toBe('84.53')
    expect(v.gst).toBe('7.68')
  })

  test('works out the price from total and litres', () => {
    const v = fuelValues(fuelInputSchema.parse({ logDate: '2026-11-10', litres: 40, total: 80 }))
    expect(v.pricePerLitre).toBe('2.000')
  })

  test('needs a total or litres and price', () => {
    expect(fuelInputSchema.safeParse({ logDate: '2026-11-10', litres: 40 }).success).toBe(false)
  })
})

describe('GST and business share', () => {
  test('GST is 1/11 of a GST-inclusive price', () => {
    expect(gstIncluded(110)).toBe(10)
  })
  test('business share applies the logbook %', () => {
    expect(businessShare(200, 65)).toBe(130)
    expect(businessShare(200, null)).toBe(0)
    expect(businessShare(200, 120)).toBe(200)
  })
})

describe('summariseRideshare', () => {
  const weeks = [
    { periodStart: '2026-11-02', fare: 1100, serviceFee: -300, yourEarnings: 850, previousWeeks: 5, refundsAndExpenses: 40, tripCount: 60 },
    { periodStart: '2026-11-09', fare: 1100, serviceFee: -300, yourEarnings: 850, previousWeeks: 0, refundsAndExpenses: 0, tripCount: 40 },
  ]
  const fuel = [
    { logDate: '2026-11-03', total: 110, gst: 10, status: 'active' },
    { logDate: '2026-11-10', total: 88, gst: null, status: 'active' },
    { logDate: '2026-11-12', total: 500, gst: 45.45, status: 'dismissed' },
  ]

  test('profit is income less the business share of fuel', () => {
    const s = summariseRideshare(weeks, fuel, 50)
    expect(s.total.income).toBe(1745)
    expect(s.total.fuel).toBe(198)
    expect(s.total.fuelBusiness).toBe(99)
    expect(s.total.profit).toBe(1646)
    expect(s.total.trips).toBe(100)
    expect(s.total.profitPerTrip).toBe(16.46)
    expect(s.months.map(m => m.period)).toEqual(['2026-11'])
  })

  test('GST estimate: 1/11 of fares less 1/11 of the Uber fee and business fuel GST', () => {
    const s = summariseRideshare(weeks, fuel, 50)
    expect(s.total.gstOnFares).toBe(200)
    expect(s.total.gstCredits).toBe(63.55) // 600/11 = 54.55, plus (10 + 8) x 50% = 9
    expect(s.total.gstEstimate).toBe(136.45)
  })

  test('without a logbook % all fuel counts and that is flagged', () => {
    const s = summariseRideshare(weeks, fuel, null)
    expect(s.businessUsePctAssumed).toBe(true)
    expect(s.total.fuelBusiness).toBe(198)
  })
})
