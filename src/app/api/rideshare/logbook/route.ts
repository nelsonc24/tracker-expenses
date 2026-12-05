import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { and, desc, eq, isNotNull } from 'drizzle-orm'
import { db } from '@/db'
import { drivingLogs, fuelLogs } from '@/db/schema'
import { shiftInputSchema } from '@/lib/rideshare/inputs'
import { summariseLogbook } from '@/lib/rideshare/logbook'
import { getActiveVehicle } from '@/lib/rideshare/server'

/** Shifts plus the business-use % they support. Fuel odometer readings help measure total km. */
export async function GET() {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const [shifts, fuelReadings] = await Promise.all([
      db.select().from(drivingLogs).where(eq(drivingLogs.userId, userId)).orderBy(desc(drivingLogs.logDate), desc(drivingLogs.startOdometer)),
      db
        .select({ date: fuelLogs.logDate, odometer: fuelLogs.odometer })
        .from(fuelLogs)
        .where(and(eq(fuelLogs.userId, userId), eq(fuelLogs.status, 'active'), isNotNull(fuelLogs.odometer))),
    ])
    const summary = summariseLogbook(
      shifts,
      fuelReadings.map(r => ({ date: r.date, odometer: r.odometer as number })),
    )
    return NextResponse.json({ shifts, summary })
  } catch (error) {
    console.error('GET /api/rideshare/logbook error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const parsed = shiftInputSchema.safeParse(await request.json())
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid shift' }, { status: 400 })
    }
    const v = parsed.data
    const vehicle = await getActiveVehicle(userId)
    const [created] = await db
      .insert(drivingLogs)
      .values({
        userId,
        vehicleId: vehicle?.id ?? null,
        logDate: v.logDate,
        startOdometer: v.startOdometer,
        endOdometer: v.endOdometer,
        businessKm: v.businessKm ?? v.endOdometer - v.startOdometer,
        purpose: v.purpose || 'Rideshare driving (Uber)',
        notes: v.notes ?? null,
      })
      .returning()
    return NextResponse.json(created)
  } catch (error) {
    console.error('POST /api/rideshare/logbook error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
