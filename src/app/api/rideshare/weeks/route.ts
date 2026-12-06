import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { and, asc, eq } from 'drizzle-orm'
import { db } from '@/db'
import { rideshareWeeks } from '@/db/schema'
import { z } from 'zod'
import { pdfToPages, type PdfPage } from '@/lib/rideshare/pdf-lines'
import { parseUberStatement, type UberWeek } from '@/lib/rideshare/uber-statement'

export const runtime = 'nodejs'
export const maxDuration = 60

const MAX_BYTES = 20 * 1024 * 1024

// Pages already read by /api/rideshare/weeks/extract (how the browser sends big PDFs)
const pagesSchema = z.object({
  pages: z
    .array(z.array(z.object({ y: z.number(), cells: z.array(z.object({ x: z.number(), text: z.string().max(2000) })).max(200) })).max(500))
    .min(1)
    .max(3000),
})

export async function GET() {
  const { userId } = await auth()
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const weeks = await db
    .select()
    .from(rideshareWeeks)
    .where(eq(rideshareWeeks.userId, userId))
    .orderBy(asc(rideshareWeeks.periodStart))
  return NextResponse.json(weeks)
}

function weekValues(w: UberWeek) {
  const byDay: Record<string, { trips: number; earnings: number }> = {}
  for (const t of w.trips) {
    const d = (byDay[t.date] ??= { trips: 0, earnings: 0 })
    d.trips++
    d.earnings = Math.round((d.earnings + t.earnings) * 100) / 100
  }
  const products: Record<string, number> = {}
  for (const t of w.trips) products[t.product] = (products[t.product] ?? 0) + 1

  return {
    periodEnd: w.periodEnd,
    partial: w.partial,
    fare: w.fare.toFixed(2),
    serviceFee: w.serviceFee.toFixed(2),
    promotions: w.promotions.toFixed(2),
    tips: w.tips.toFixed(2),
    otherEarnings: w.otherEarnings.toFixed(2),
    yourEarnings: w.yourEarnings.toFixed(2),
    refundsAndExpenses: w.refundsAndExpenses.toFixed(2),
    tolls: w.tolls.toFixed(2),
    previousWeeks: w.previousWeeks.toFixed(2),
    payoutsTotal: w.payoutsTotal.toFixed(2),
    tripCount: w.tripCount,
    reconciles: w.reconciles,
    detail: {
      startingBalance: w.startingBalance,
      endingBalance: w.endingBalance,
      payouts: w.payouts,
      earningsBreakdown: w.earningsBreakdown,
      refundsBreakdown: w.refundsBreakdown,
      byDay,
      products,
    },
    updatedAt: new Date(),
  }
}

/**
 * Import Uber weekly statements, either as PDFs (multipart field "file", one or
 * more) or, for big files, as JSON `{ pages }` already read by the extract route.
 * Weeks already imported are updated; a full week replaces a partial one, but
 * a partial statement never overwrites a full week.
 */
export async function POST(request: NextRequest) {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    let pages: PdfPage[] = []
    if (request.headers.get('content-type')?.includes('application/json')) {
      const parsed = pagesSchema.safeParse(await request.json())
      if (!parsed.success) return NextResponse.json({ error: 'Invalid statement pages' }, { status: 400 })
      pages = parsed.data.pages
    } else {
      const form = await request.formData()
      const files = form.getAll('file').filter((f): f is File => f instanceof File)
      if (files.length === 0) return NextResponse.json({ error: 'No file uploaded' }, { status: 400 })

      for (const file of files) {
        if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
          return NextResponse.json({ error: `${file.name} is not a PDF` }, { status: 400 })
        }
        if (file.size > MAX_BYTES) return NextResponse.json({ error: `${file.name} is larger than 20 MB` }, { status: 400 })
        pages.push(...(await pdfToPages(Buffer.from(await file.arrayBuffer()))))
      }
    }

    const result = parseUberStatement(pages)
    const active = result.weeks.filter(w => w.yourEarnings !== 0 || w.payoutsTotal !== 0 || w.tripCount > 0)
    if (result.weeks.length === 0) {
      return NextResponse.json({ error: 'No Uber weekly statements found in this file' }, { status: 400 })
    }

    let created = 0
    let updated = 0
    let keptFull = 0
    for (const w of active) {
      const [existing] = await db
        .select({ id: rideshareWeeks.id, partial: rideshareWeeks.partial })
        .from(rideshareWeeks)
        .where(
          and(
            eq(rideshareWeeks.userId, userId),
            eq(rideshareWeeks.platform, 'uber'),
            eq(rideshareWeeks.periodStart, w.periodStart),
          ),
        )
      if (existing && !existing.partial && w.partial) {
        keptFull++
        continue
      }
      if (existing) {
        await db.update(rideshareWeeks).set(weekValues(w)).where(eq(rideshareWeeks.id, existing.id))
        updated++
      } else {
        await db.insert(rideshareWeeks).values({ ...weekValues(w), userId, platform: 'uber', periodStart: w.periodStart })
        created++
      }
    }

    return NextResponse.json({
      weeksFound: result.weeks.length,
      weeksWithActivity: active.length,
      created,
      updated,
      keptFull,
      duplicatePagesSkipped: result.duplicatePagesSkipped,
      notReconciled: active.filter(w => !w.reconciles).map(w => w.periodStart),
      warnings: result.warnings,
    })
  } catch (error) {
    console.error('POST /api/rideshare/weeks error:', error)
    return NextResponse.json({ error: 'Could not read this statement' }, { status: 500 })
  }
}
