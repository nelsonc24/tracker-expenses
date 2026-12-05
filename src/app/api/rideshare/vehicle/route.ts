import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { db } from '@/db'
import { vehicles } from '@/db/schema'
import { isValidIsoDate } from '@/lib/account-balance'
import { getActiveVehicle } from '@/lib/rideshare/server'

const vehicleSchema = z.object({
  name: z.string().trim().min(1).max(100),
  rego: z.string().trim().max(20).nullish(),
  fuelType: z.string().max(30).nullish(),
  startOdometer: z.number().int().min(0).max(2_000_000).nullish(),
  startDate: z.string().refine(isValidIsoDate, 'Date must be YYYY-MM-DD').nullish(),
  businessUsePct: z.number().min(0).max(100).nullish(),
})

export async function GET() {
  const { userId } = await auth()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json(await getActiveVehicle(userId))
}

/** Create the car, or update the active one. */
export async function PUT(request: NextRequest) {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const parsed = vehicleSchema.safeParse(await request.json())
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid vehicle' }, { status: 400 })
    }
    const v = parsed.data
    const values = {
      name: v.name,
      rego: v.rego ?? null,
      fuelType: v.fuelType ?? null,
      startOdometer: v.startOdometer ?? null,
      startDate: v.startDate ?? null,
      businessUsePct: v.businessUsePct === null || v.businessUsePct === undefined ? null : v.businessUsePct.toFixed(2),
      updatedAt: new Date(),
    }

    const existing = await getActiveVehicle(userId)
    const [saved] = existing
      ? await db
          .update(vehicles)
          .set(values)
          .where(and(eq(vehicles.id, existing.id), eq(vehicles.userId, userId)))
          .returning()
      : await db.insert(vehicles).values({ ...values, userId }).returning()

    return NextResponse.json(saved)
  } catch (error) {
    console.error('PUT /api/rideshare/vehicle error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
