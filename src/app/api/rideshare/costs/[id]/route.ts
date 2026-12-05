import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/db'
import { receipts, vehicleCosts } from '@/db/schema'
import { carCostInputSchema } from '@/lib/rideshare/inputs'

type Params = { params: Promise<{ id: string }> }

async function findOwned(id: string, userId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const [row] = await db.select().from(vehicleCosts).where(and(eq(vehicleCosts.id, id), eq(vehicleCosts.userId, userId))).limit(1)
  return row ?? null
}

/** Edit a cost, or set {status: 'dismissed' | 'active'} ("not a car cost" / restore). */
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { id } = await params
    const cost = await findOwned(id, userId)
    if (!cost) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const body = await request.json()
    const status = z.object({ status: z.enum(['active', 'dismissed']) }).safeParse(body)
    if (status.success && Object.keys(body).length === 1) {
      const [updated] = await db.update(vehicleCosts).set({ status: status.data.status, updatedAt: new Date() }).where(eq(vehicleCosts.id, cost.id)).returning()
      return NextResponse.json(updated)
    }

    const parsed = carCostInputSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid cost' }, { status: 400 })
    }
    const v = parsed.data
    if (v.receiptId) {
      const owned = await db.select({ id: receipts.id }).from(receipts).where(and(eq(receipts.id, v.receiptId), eq(receipts.userId, userId)))
      if (owned.length === 0) return NextResponse.json({ error: 'Receipt not found' }, { status: 400 })
    }
    const fromBank = cost.source === 'bank'
    const [updated] = await db
      .update(vehicleCosts)
      .set({
        kind: v.kind,
        description: v.description ?? cost.description,
        // A bank entry's date and amount come from the bank statement
        costDate: fromBank ? cost.costDate : v.costDate,
        amount: fromBank ? cost.amount : v.amount.toFixed(2),
        gst: v.gst === null || v.gst === undefined ? cost.gst : v.gst.toFixed(2),
        interest: v.interest === null || v.interest === undefined ? null : v.interest.toFixed(2),
        receiptId: v.receiptId ?? null,
        notes: v.notes ?? null,
        updatedAt: new Date(),
      })
      .where(eq(vehicleCosts.id, cost.id))
      .returning()
    return NextResponse.json(updated)
  } catch (error) {
    console.error('PATCH /api/rideshare/costs/[id] error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/** Delete a typed-in cost; bank entries are dismissed so they don't return. */
export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { id } = await params
    const cost = await findOwned(id, userId)
    if (!cost) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (cost.source === 'bank') {
      await db.update(vehicleCosts).set({ status: 'dismissed', updatedAt: new Date() }).where(eq(vehicleCosts.id, cost.id))
      return NextResponse.json({ dismissed: true })
    }
    await db.delete(vehicleCosts).where(eq(vehicleCosts.id, cost.id))
    return NextResponse.json({ deleted: true })
  } catch (error) {
    console.error('DELETE /api/rideshare/costs/[id] error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
