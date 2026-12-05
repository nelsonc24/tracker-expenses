// BAS helper (Business Activity Statement, simpler GST reporting: G1, 1A, 1B).
//
// Planning figures only, not tax advice: the owner or their BAS/tax agent
// lodges the real BAS. Assumptions, shown in the UI:
//   - Cash basis: income in the quarter of the statement week's start,
//     purchases in the quarter they were paid.
//   - G1 = gross Uber fares (GST inclusive). Quests, tips and toll
//     reimbursements are listed separately for the agent to decide.
//   - 1A = 1/11 of G1.
//   - 1B = GST in the Uber service fee + business share of GST in fuel and
//     car costs (none in rego or loan repayments).
//   - A purchase over $82.50 needs a tax invoice to claim its GST; ones
//     without a receipt are counted so they can be found.

import { businessShare } from './fuel'
import { defaultCostGst } from './summary'

export const TAX_INVOICE_THRESHOLD = 82.5

export interface BasQuarter {
  key: string // e.g. "2026-07" (first month)
  label: string // "Jul–Sep 2026"
  start: string // YYYY-MM-DD
  end: string // YYYY-MM-DD
  due: string // usual lodge-and-pay date when lodging yourself
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The quarter (Jul–Sep, Oct–Dec, Jan–Mar, Apr–Jun) a date falls in. */
export function quarterOf(date: string): BasQuarter {
  const y = +date.slice(0, 4)
  const m = +date.slice(5, 7)
  const startMonth = Math.floor((m - 1) / 3) * 3 + 1 // 1, 4, 7, 10
  return quarterStarting(y, startMonth)
}

function quarterStarting(y: number, startMonth: number): BasQuarter {
  const endMonth = startMonth + 2
  const lastDay = new Date(Date.UTC(y, endMonth, 0)).getUTCDate()
  const pad = (n: number) => String(n).padStart(2, '0')
  // Usual due dates: 28 Oct, 28 Feb, 28 Apr, 28 Jul
  const due =
    startMonth === 10 ? `${y + 1}-02-28` : `${y}-${pad(endMonth + 1)}-28`
  return {
    key: `${y}-${pad(startMonth)}`,
    label: `${MONTHS[startMonth - 1]}–${MONTHS[endMonth - 1]} ${y}`,
    start: `${y}-${pad(startMonth)}-01`,
    end: `${y}-${pad(endMonth)}-${pad(lastDay)}`,
    due,
  }
}

/** Every quarter from the one containing `from` to the one containing `to`. */
export function quartersBetween(from: string, to: string): BasQuarter[] {
  const out: BasQuarter[] = []
  let q = quarterOf(from)
  const last = quarterOf(to).key
  while (q.key <= last) {
    out.push(q)
    const [y, m] = q.key.split('-').map(Number)
    q = m === 10 ? quarterStarting(y + 1, 1) : quarterStarting(y, m + 3)
  }
  return out
}

export interface BasWeek {
  periodStart: string
  fare: number
  serviceFee: number // negative
  promotions: number
  tips: number
  tolls: number
}

export interface BasPurchase {
  date: string
  kind: string // 'fuel' or a car cost kind
  description: string | null
  amount: number
  gst: number | null
  hasReceipt: boolean
  status: string
}

export interface BasResult {
  quarter: BasQuarter
  g1: number
  label1A: number
  label1B: number
  netGst: number // positive = pay the ATO, negative = refund
  credits: { uberServiceFee: number; fuel: number; carCosts: number }
  otherIncome: { promotions: number; tips: number; tollReimbursements: number }
  weeks: number
  purchases: number
  missingTaxInvoices: { date: string; description: string | null; amount: number }[]
  businessUsePct: number
}

const r2 = (n: number) => Math.round(n * 100) / 100

export function computeBas(
  quarter: BasQuarter,
  weeks: BasWeek[],
  purchases: BasPurchase[],
  businessUsePct: number | null,
): BasResult {
  const pct = businessUsePct ?? 100
  const inQ = (d: string) => d >= quarter.start && d <= quarter.end

  const qWeeks = weeks.filter(w => inQ(w.periodStart))
  const g1 = r2(qWeeks.reduce((s, w) => s + w.fare, 0))
  const serviceFee = qWeeks.reduce((s, w) => s + Math.abs(w.serviceFee), 0)

  const qPurchases = purchases.filter(p => p.status !== 'dismissed' && inQ(p.date))
  let fuelGst = 0
  let carGst = 0
  for (const p of qPurchases) {
    const gst = p.gst ?? (p.kind === 'fuel' ? p.amount / 11 : defaultCostGst(p.kind, p.amount))
    if (p.kind === 'fuel') fuelGst += gst
    else carGst += gst
  }

  const credits = {
    uberServiceFee: r2(serviceFee / 11),
    fuel: businessShare(fuelGst, pct),
    carCosts: businessShare(carGst, pct),
  }
  const label1A = r2(g1 / 11)
  const label1B = r2(credits.uberServiceFee + credits.fuel + credits.carCosts)

  return {
    quarter,
    g1,
    label1A,
    label1B,
    netGst: r2(label1A - label1B),
    credits,
    otherIncome: {
      promotions: r2(qWeeks.reduce((s, w) => s + w.promotions, 0)),
      tips: r2(qWeeks.reduce((s, w) => s + w.tips, 0)),
      tollReimbursements: r2(qWeeks.reduce((s, w) => s + w.tolls, 0)),
    },
    weeks: qWeeks.length,
    purchases: qPurchases.length,
    missingTaxInvoices: qPurchases
      .filter(p => !p.hasReceipt && p.amount > TAX_INVOICE_THRESHOLD && p.kind !== 'loan' && p.kind !== 'rego')
      .map(p => ({ date: p.date, description: p.description, amount: r2(p.amount) })),
    businessUsePct: pct,
  }
}
