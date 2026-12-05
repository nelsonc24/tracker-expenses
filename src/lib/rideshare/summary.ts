// Earnings vs costs for the rideshare dashboard. Pure; fed by the API.
//
// Income  = Uber earnings (fares - service fee + quests + tips + other)
//         + events from previous weeks + reimbursements (tolls refunded by Uber)
// Costs   = fuel x business-use %  (other car costs come later)
// GST     = rough estimate only: 1/11 of fares, less 1/11 of the Uber service
//           fee and the GST in the business share of fuel. Not tax advice.

import { businessShare } from './fuel'

export interface WeekFigures {
  periodStart: string
  fare: number
  serviceFee: number // negative
  yourEarnings: number
  previousWeeks: number
  refundsAndExpenses: number
  tripCount: number
}

export interface FuelFigures {
  logDate: string
  total: number
  gst: number | null
  status: string
}

export interface PeriodSummary {
  period: string // YYYY-MM, or 'total'
  grossFares: number
  serviceFee: number // positive amount paid to Uber
  income: number
  fuel: number // full fuel spend
  fuelBusiness: number // rideshare share of fuel
  profit: number
  trips: number
  profitPerTrip: number | null
  gstOnFares: number
  gstCredits: number
  gstEstimate: number
}

export interface RideshareSummary {
  businessUsePct: number
  businessUsePctAssumed: boolean // no logbook % yet: 100% used
  months: PeriodSummary[]
  total: PeriodSummary
}

const r2 = (n: number) => Math.round(n * 100) / 100

function empty(period: string): PeriodSummary {
  return {
    period, grossFares: 0, serviceFee: 0, income: 0, fuel: 0, fuelBusiness: 0, profit: 0,
    trips: 0, profitPerTrip: null, gstOnFares: 0, gstCredits: 0, gstEstimate: 0,
  }
}

export function summariseRideshare(
  weeks: WeekFigures[],
  fuel: FuelFigures[],
  businessUsePct: number | null,
): RideshareSummary {
  const pct = businessUsePct ?? 100
  const byMonth = new Map<string, PeriodSummary>()
  const get = (date: string) => {
    const key = date.slice(0, 7)
    let m = byMonth.get(key)
    if (!m) byMonth.set(key, (m = empty(key)))
    return m
  }
  const fuelGstBusiness = new Map<string, number>()

  for (const w of weeks) {
    const m = get(w.periodStart)
    m.grossFares += w.fare
    m.serviceFee += Math.abs(w.serviceFee)
    m.income += w.yourEarnings + w.previousWeeks + w.refundsAndExpenses
    m.trips += w.tripCount
  }
  for (const f of fuel) {
    if (f.status === 'dismissed') continue
    const m = get(f.logDate)
    m.fuel += f.total
    const gst = f.gst ?? f.total / 11
    fuelGstBusiness.set(m.period, (fuelGstBusiness.get(m.period) ?? 0) + (gst * pct) / 100)
  }

  const finish = (m: PeriodSummary, fuelGst: number) => {
    m.grossFares = r2(m.grossFares)
    m.serviceFee = r2(m.serviceFee)
    m.income = r2(m.income)
    m.fuel = r2(m.fuel)
    m.fuelBusiness = businessShare(m.fuel, pct)
    m.profit = r2(m.income - m.fuelBusiness)
    m.profitPerTrip = m.trips > 0 ? r2(m.profit / m.trips) : null
    m.gstOnFares = r2(m.grossFares / 11)
    m.gstCredits = r2(m.serviceFee / 11 + fuelGst)
    m.gstEstimate = r2(m.gstOnFares - m.gstCredits)
    return m
  }

  const months = [...byMonth.values()]
    .sort((a, b) => a.period.localeCompare(b.period))
    .map(m => finish(m, fuelGstBusiness.get(m.period) ?? 0))

  const total = empty('total')
  for (const m of months) {
    total.grossFares += m.grossFares
    total.serviceFee += m.serviceFee
    total.income += m.income
    total.fuel += m.fuel
    total.trips += m.trips
  }
  const totalFuelGst = [...fuelGstBusiness.values()].reduce((s, n) => s + n, 0)

  return {
    businessUsePct: pct,
    businessUsePctAssumed: businessUsePct === null,
    months,
    total: finish(total, totalFuelGst),
  }
}
