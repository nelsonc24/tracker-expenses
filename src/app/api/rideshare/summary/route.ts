import { NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { fuelLogs, rideshareWeeks } from '@/db/schema'
import { getActiveVehicle } from '@/lib/rideshare/server'
import { summariseRideshare } from '@/lib/rideshare/summary'

/** Earnings vs costs by month, plus a rough GST estimate. */
export async function GET() {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const [vehicle, weeks, fuel] = await Promise.all([
      getActiveVehicle(userId),
      db.select().from(rideshareWeeks).where(eq(rideshareWeeks.userId, userId)),
      db
        .select({ logDate: fuelLogs.logDate, total: fuelLogs.total, gst: fuelLogs.gst, status: fuelLogs.status })
        .from(fuelLogs)
        .where(eq(fuelLogs.userId, userId)),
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
    )

    return NextResponse.json({
      ...summary,
      weeksImported: weeks.length,
      lastWeek: weeks.map(w => w.periodEnd).sort().at(-1) ?? null,
    })
  } catch (error) {
    console.error('GET /api/rideshare/summary error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
