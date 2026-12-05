// Database side of the rideshare module (vehicle, fuel log sync).

import { and, desc, eq, gte, isNull, lt, sql } from 'drizzle-orm'
import { db } from '@/db'
import { fuelLogs, transactions, vehicles } from '@/db/schema'
import { findSamePurchase, gstIncluded, isFuelPurchase } from './fuel'

export async function getActiveVehicle(userId: string) {
  const rows = await db
    .select()
    .from(vehicles)
    .where(and(eq(vehicles.userId, userId), eq(vehicles.isActive, true)))
    .orderBy(desc(vehicles.createdAt))
    .limit(1)
  return rows[0] ?? null
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10)

/**
 * Turn fuel purchases from bank imports into fuel log entries.
 * Idempotent: a transaction is linked to at most one entry (unique index), and
 * entries the user dismissed as "not fuel" keep their link so they never return.
 * A purchase that was already typed in by hand (same amount, ±2 days) is linked
 * to that entry instead of creating a second one.
 */
export async function syncFuelFromTransactions(userId: string): Promise<{ created: number; linked: number }> {
  const vehicle = await getActiveVehicle(userId)
  if (!vehicle) return { created: 0, linked: 0 }

  const conditions = [
    eq(transactions.userId, userId),
    lt(transactions.amount, '0'),
    isNull(fuelLogs.id),
    sql`${transactions.status} <> 'cancelled'`,
  ]
  if (vehicle.startDate) {
    conditions.push(gte(transactions.transactionDate, new Date(`${vehicle.startDate}T00:00:00Z`)))
  }

  const candidates = await db
    .select({
      id: transactions.id,
      description: transactions.description,
      merchant: transactions.merchant,
      amount: transactions.amount,
      transactionDate: transactions.transactionDate,
    })
    .from(transactions)
    .leftJoin(fuelLogs, eq(fuelLogs.transactionId, transactions.id))
    .where(and(...conditions))

  const fuel = candidates.filter(isFuelPurchase)
  if (fuel.length === 0) return { created: 0, linked: 0 }

  // Hand-typed entries not yet tied to a bank row
  const unlinkedManual = await db
    .select({ id: fuelLogs.id, logDate: fuelLogs.logDate, total: fuelLogs.total })
    .from(fuelLogs)
    .where(and(eq(fuelLogs.userId, userId), isNull(fuelLogs.transactionId), eq(fuelLogs.status, 'active')))
  const pool = unlinkedManual.map(m => ({ id: m.id, date: m.logDate, amount: parseFloat(m.total) }))

  let created = 0
  let linked = 0
  for (const tx of fuel) {
    const date = isoDay(tx.transactionDate)
    const total = Math.abs(parseFloat(tx.amount))
    const match = findSamePurchase({ date, total }, pool)
    if (match) {
      await db
        .update(fuelLogs)
        .set({ transactionId: tx.id, updatedAt: new Date() })
        .where(and(eq(fuelLogs.id, match.id), isNull(fuelLogs.transactionId)))
      pool.splice(pool.indexOf(match), 1)
      linked++
      continue
    }
    const inserted = await db
      .insert(fuelLogs)
      .values({
        userId,
        vehicleId: vehicle.id,
        transactionId: tx.id,
        logDate: date,
        total: total.toFixed(2),
        gst: gstIncluded(total).toFixed(2),
        station: tx.merchant || tx.description,
        fuelType: vehicle.fuelType,
        source: 'bank',
      })
      .onConflictDoNothing()
      .returning({ id: fuelLogs.id })
    created += inserted.length
  }
  return { created, linked }
}
