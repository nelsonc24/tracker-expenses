import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { and, desc, eq, isNull } from 'drizzle-orm'
import { db } from '@/db'
import { fuelLogs, receipts } from '@/db/schema'
import { businessShare, findSamePurchase, fuelStats } from '@/lib/rideshare/fuel'
import { fuelInputSchema, fuelValues } from '@/lib/rideshare/fuel-input'
import { getActiveVehicle, syncFuelFromTransactions } from '@/lib/rideshare/server'

/** Fuel log with stats. Pulls in any new fuel purchases from bank imports first. */
export async function GET() {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const sync = await syncFuelFromTransactions(userId)
    const vehicle = await getActiveVehicle(userId)

    const logs = await db
      .select()
      .from(fuelLogs)
      .where(eq(fuelLogs.userId, userId))
      .orderBy(desc(fuelLogs.logDate), desc(fuelLogs.createdAt))

    const entries = logs.map(l => ({
      id: l.id,
      logDate: l.logDate,
      odometer: l.odometer,
      litres: l.litres === null ? null : parseFloat(l.litres),
      total: parseFloat(l.total),
      status: l.status,
    }))
    const stats = fuelStats(entries)
    const pct = vehicle?.businessUsePct ? parseFloat(vehicle.businessUsePct) : null

    return NextResponse.json({
      vehicle,
      sync,
      logs,
      stats: {
        ...stats,
        businessUsePct: pct,
        businessShare: businessShare(stats.totalSpent, pct),
        gstTotal: Math.round(logs.filter(l => l.status === 'active').reduce((s, l) => s + parseFloat(l.gst ?? '0'), 0) * 100) / 100,
        missingReceipts: logs.filter(l => l.status === 'active' && !l.receiptId).length,
      },
    })
  } catch (error) {
    console.error('GET /api/rideshare/fuel error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * Add a fill-up. If the same purchase already came in from the bank (same total,
 * within 2 days, no details yet), that entry is completed instead of adding a
 * second one, so the cost is never counted twice.
 */
export async function POST(request: NextRequest) {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const parsed = fuelInputSchema.safeParse(await request.json())
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid fuel entry' }, { status: 400 })
    }
    const values = fuelValues(parsed.data)

    if (values.receiptId) {
      const owned = await db
        .select({ id: receipts.id })
        .from(receipts)
        .where(and(eq(receipts.id, values.receiptId), eq(receipts.userId, userId)))
      if (owned.length === 0) return NextResponse.json({ error: 'Receipt not found' }, { status: 400 })
    }

    const vehicle = await getActiveVehicle(userId)

    const bankOnly = await db
      .select({ id: fuelLogs.id, logDate: fuelLogs.logDate, total: fuelLogs.total })
      .from(fuelLogs)
      .where(
        and(
          eq(fuelLogs.userId, userId),
          eq(fuelLogs.source, 'bank'),
          eq(fuelLogs.status, 'active'),
          isNull(fuelLogs.litres),
          isNull(fuelLogs.receiptId),
        ),
      )
    const match = findSamePurchase(
      { date: values.logDate, total: parseFloat(values.total) },
      bankOnly.map(b => ({ id: b.id, date: b.logDate, amount: parseFloat(b.total) })),
    )

    if (match) {
      // Keep the bank's date and amount; add what the user typed. Empty
      // fields don't wipe what the bank row already has (station, fuel type).
      const [updated] = await db
        .update(fuelLogs)
        .set({
          odometer: values.odometer,
          litres: values.litres,
          pricePerLitre: values.pricePerLitre,
          gst: values.gst,
          receiptId: values.receiptId,
          notes: values.notes,
          station: values.station ?? undefined,
          fuelType: values.fuelType ?? undefined,
          updatedAt: new Date(),
        })
        .where(and(eq(fuelLogs.id, match.id), eq(fuelLogs.userId, userId)))
        .returning()
      return NextResponse.json({ log: updated, mergedWithBank: true })
    }

    const [created] = await db
      .insert(fuelLogs)
      .values({ ...values, userId, vehicleId: vehicle?.id ?? null, fuelType: values.fuelType ?? vehicle?.fuelType ?? null, source: 'manual' })
      .returning()
    return NextResponse.json({ log: created, mergedWithBank: false })
  } catch (error) {
    console.error('POST /api/rideshare/fuel error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
