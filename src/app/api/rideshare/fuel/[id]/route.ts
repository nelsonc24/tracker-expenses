import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/db'
import { fuelLogs, receipts } from '@/db/schema'
import { fuelInputSchema, fuelValues } from '@/lib/rideshare/fuel-input'

type Params = { params: Promise<{ id: string }> }

const statusSchema = z.object({ status: z.enum(['active', 'dismissed']) })

async function findOwned(id: string, userId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  const [log] = await db
    .select()
    .from(fuelLogs)
    .where(and(eq(fuelLogs.id, id), eq(fuelLogs.userId, userId)))
    .limit(1)
  return log ?? null
}

/** Edit a fill-up, or set {status: 'dismissed' | 'active'} ("not fuel" / restore). */
export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { id } = await params
    const log = await findOwned(id, userId)
    if (!log) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const body = await request.json()
    const status = statusSchema.safeParse(body)
    if (status.success && Object.keys(body).length === 1) {
      const [updated] = await db
        .update(fuelLogs)
        .set({ status: status.data.status, updatedAt: new Date() })
        .where(eq(fuelLogs.id, log.id))
        .returning()
      return NextResponse.json(updated)
    }

    const parsed = fuelInputSchema.safeParse(body)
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
    // A bank entry's date and amount come from the bank statement.
    const update =
      log.source === 'bank' ? { ...values, logDate: log.logDate, total: log.total } : values

    const [updated] = await db
      .update(fuelLogs)
      .set({ ...update, updatedAt: new Date() })
      .where(eq(fuelLogs.id, log.id))
      .returning()
    return NextResponse.json(updated)
  } catch (error) {
    console.error('PATCH /api/rideshare/fuel/[id] error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/** Delete a typed-in entry. Bank entries are dismissed instead, so they don't come back on the next sync. */
export async function DELETE(_request: NextRequest, { params }: Params) {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { id } = await params
    const log = await findOwned(id, userId)
    if (!log) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    if (log.source === 'bank') {
      await db.update(fuelLogs).set({ status: 'dismissed', updatedAt: new Date() }).where(eq(fuelLogs.id, log.id))
      return NextResponse.json({ dismissed: true })
    }
    await db.delete(fuelLogs).where(eq(fuelLogs.id, log.id))
    return NextResponse.json({ deleted: true })
  } catch (error) {
    console.error('DELETE /api/rideshare/fuel/[id] error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
