import { NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { and, eq, gt, gte, lte } from 'drizzle-orm'
import { db } from '@/db'
import { fuelLogs, rideshareWeeks, transactions, vehicleCosts } from '@/db/schema'
import { matchPayouts, type Payout } from '@/lib/rideshare/payouts'
import { getActiveVehicle } from '@/lib/rideshare/server'
import { summariseRideshare } from '@/lib/rideshare/summary'

/** Earnings vs costs by month, a rough GST estimate, and Uber payouts matched to bank deposits. */
export async function GET() {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const [vehicle, weeks, fuel, costs] = await Promise.all([
      getActiveVehicle(userId),
      db.select().from(rideshareWeeks).where(eq(rideshareWeeks.userId, userId)),
      db
        .select({ logDate: fuelLogs.logDate, total: fuelLogs.total, gst: fuelLogs.gst, status: fuelLogs.status })
        .from(fuelLogs)
        .where(eq(fuelLogs.userId, userId)),
      db
        .select({
          costDate: vehicleCosts.costDate,
          kind: vehicleCosts.kind,
          amount: vehicleCosts.amount,
          interest: vehicleCosts.interest,
          gst: vehicleCosts.gst,
          status: vehicleCosts.status,
        })
        .from(vehicleCosts)
        .where(eq(vehicleCosts.userId, userId)),
    ])

    const n = (s: string | null) => (s === null ? 0 : parseFloat(s))
    const summary = summariseRideshare(
      weeks.map(w => ({
        periodStart: w.periodStart,
        fare: n(w.fare),
        serviceFee: n(w.serviceFee),
        yourEarnings: n(w.yourEarnings),
        previousWeeks: n(w.previousWeeks),
        refundsAndExpenses: n(w.refundsAndExpenses),
        tripCount: w.tripCount,
      })),
      fuel.map(f => ({ logDate: f.logDate, total: n(f.total), gst: f.gst === null ? null : n(f.gst), status: f.status })),
      vehicle?.businessUsePct ? parseFloat(vehicle.businessUsePct) : null,
      costs.map(c => ({
        costDate: c.costDate,
        kind: c.kind,
        amount: n(c.amount),
        interest: c.interest === null ? null : n(c.interest),
        gst: c.gst === null ? null : n(c.gst),
        status: c.status,
      })),
    )

    // Uber payouts sent to the bank, matched to deposits in imported bank files
    const payouts: Payout[] = weeks.flatMap(w => {
      const list = (w.detail?.payouts ?? []) as { label: string; amount: number; date: string | null }[]
      return list
        .filter(p => p.date && p.amount > 0.01 && /transferred to your bank/i.test(p.label))
        .map(p => ({ date: p.date as string, amount: p.amount, weekStart: w.periodStart }))
    })
    let payoutMatches: ReturnType<typeof matchPayouts> = []
    if (payouts.length > 0) {
      const dates = payouts.map(p => p.date).sort()
      const from = new Date(`${dates[0]}T00:00:00Z`)
      from.setUTCDate(from.getUTCDate() - 1)
      const to = new Date(`${dates[dates.length - 1]}T00:00:00Z`)
      to.setUTCDate(to.getUTCDate() + 5)
      const deposits = await db
        .select({ id: transactions.id, date: transactions.transactionDate, amount: transactions.amount, description: transactions.description })
        .from(transactions)
        .where(and(eq(transactions.userId, userId), gt(transactions.amount, '0'), gte(transactions.transactionDate, from), lte(transactions.transactionDate, to)))
      payoutMatches = matchPayouts(
        payouts,
        deposits.map(d => ({ id: d.id, date: d.date.toISOString().slice(0, 10), amount: n(d.amount), description: d.description })),
      )
    }
    const unmatched = payoutMatches.filter(p => !p.deposit)

    return NextResponse.json({
      ...summary,
      weeksImported: weeks.length,
      lastWeek: weeks.map(w => w.periodEnd).sort().at(-1) ?? null,
      payouts: {
        count: payoutMatches.length,
        matched: payoutMatches.length - unmatched.length,
        total: Math.round(payoutMatches.reduce((sum, p) => sum + p.amount, 0) * 100) / 100,
        unmatched: unmatched.map(p => ({ date: p.date, amount: p.amount, weekStart: p.weekStart })),
      },
    })
  } catch (error) {
    console.error('GET /api/rideshare/summary error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
