import { NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { fuelLogs, rideshareWeeks, vehicleCosts } from '@/db/schema'
import { todayInAppTimeZone } from '@/lib/account-balance'
import { computeBas, quartersBetween, type BasPurchase } from '@/lib/rideshare/bas'
import { getActiveVehicle } from '@/lib/rideshare/server'

/** BAS figures (G1, 1A, 1B) for every quarter from the first Uber week to today. */
export async function GET() {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const [vehicle, weeks, fuel, costs] = await Promise.all([
      getActiveVehicle(userId),
      db.select().from(rideshareWeeks).where(eq(rideshareWeeks.userId, userId)),
      db.select().from(fuelLogs).where(eq(fuelLogs.userId, userId)),
      db.select().from(vehicleCosts).where(eq(vehicleCosts.userId, userId)),
    ])

    const n = (s: string | null) => (s === null ? 0 : parseFloat(s))
    const purchases: BasPurchase[] = [
      ...fuel.map(f => ({
        date: f.logDate,
        kind: 'fuel',
        description: f.station,
        amount: n(f.total),
        gst: f.gst === null ? null : n(f.gst),
        hasReceipt: f.receiptId !== null,
        status: f.status,
      })),
      ...costs.map(c => ({
        date: c.costDate,
        kind: c.kind,
        description: c.description,
        amount: n(c.amount),
        gst: c.gst === null ? null : n(c.gst),
        hasReceipt: c.receiptId !== null,
        status: c.status,
      })),
    ]
    const basWeeks = weeks.map(w => ({
      periodStart: w.periodStart,
      fare: n(w.fare),
      serviceFee: n(w.serviceFee),
      promotions: n(w.promotions),
      tips: n(w.tips),
      tolls: n(w.tolls),
    }))

    const dates = [...basWeeks.map(w => w.periodStart), ...purchases.map(p => p.date)].sort()
    if (dates.length === 0) return NextResponse.json({ quarters: [] })

    const pct = vehicle?.businessUsePct ? parseFloat(vehicle.businessUsePct) : null
    const quarters = quartersBetween(dates[0], todayInAppTimeZone())
      .map(q => computeBas(q, basWeeks, purchases, pct))
      .reverse() // newest first

    return NextResponse.json({ quarters, businessUsePctAssumed: pct === null, today: todayInAppTimeZone() })
  } catch (error) {
    console.error('GET /api/rideshare/bas error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
