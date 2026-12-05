import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { and, desc, eq } from 'drizzle-orm'
import { db } from '@/db'
import { receipts, vehicleCosts } from '@/db/schema'
import { carCostInputSchema } from '@/lib/rideshare/inputs'
import { getActiveVehicle, syncCarCostsFromTransactions } from '@/lib/rideshare/server'
import { defaultCostGst } from '@/lib/rideshare/summary'

/** Car costs other than fuel. Pulls in new ones from bank imports first. */
export async function GET() {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const sync = await syncCarCostsFromTransactions(userId)
    const costs = await db
      .select()
      .from(vehicleCosts)
      .where(eq(vehicleCosts.userId, userId))
      .orderBy(desc(vehicleCosts.costDate), desc(vehicleCosts.createdAt))
    return NextResponse.json({ sync, costs })
  } catch (error) {
    console.error('GET /api/rideshare/costs error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const parsed = carCostInputSchema.safeParse(await request.json())
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid cost' }, { status: 400 })
    }
    const v = parsed.data
    if (v.receiptId) {
      const owned = await db.select({ id: receipts.id }).from(receipts).where(and(eq(receipts.id, v.receiptId), eq(receipts.userId, userId)))
      if (owned.length === 0) return NextResponse.json({ error: 'Receipt not found' }, { status: 400 })
    }
    const vehicle = await getActiveVehicle(userId)
    const [created] = await db
      .insert(vehicleCosts)
      .values({
        userId,
        vehicleId: vehicle?.id ?? null,
        costDate: v.costDate,
        kind: v.kind,
        description: v.description ?? null,
        amount: v.amount.toFixed(2),
        gst: (v.gst ?? defaultCostGst(v.kind, v.amount)).toFixed(2),
        interest: v.interest === null || v.interest === undefined ? null : v.interest.toFixed(2),
        receiptId: v.receiptId ?? null,
        notes: v.notes ?? null,
        source: 'manual',
      })
      .returning()
    return NextResponse.json(created)
  } catch (error) {
    console.error('POST /api/rideshare/costs error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
