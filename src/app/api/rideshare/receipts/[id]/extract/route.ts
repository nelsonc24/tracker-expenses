import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { and, eq } from 'drizzle-orm'
import { db } from '@/db'
import { receipts } from '@/db/schema'
import { drizzleStore } from '@/lib/ingest/store'
import { readReceipt, receiptToFormValues } from '@/lib/rideshare/receipt-ai'

export const maxDuration = 60

/**
 * Read a receipt with the user's Gemini key and return values to pre-fill the
 * form. Without a key it answers { available: false } so the form just stays empty.
 */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { id } = await params
    if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Not found' }, { status: 404 })

    const [receipt] = await db.select().from(receipts).where(and(eq(receipts.id, id), eq(receipts.userId, userId))).limit(1)
    if (!receipt) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (receipt.mimeType === 'image/heic' || receipt.mimeType === 'image/heif') {
      return NextResponse.json({ available: false, reason: 'HEIC photos cannot be read; use JPEG' })
    }

    const config = await drizzleStore.getGeminiConfig(userId)
    if (!config) return NextResponse.json({ available: false, reason: 'Add a Gemini API key in Settings to read receipts automatically' })

    const raw = await readReceipt(config, { data: new Uint8Array(receipt.data), mimeType: receipt.mimeType })
    const values = receiptToFormValues(raw)
    await db.update(receipts).set({ extracted: { ...values, taxInvoice: values.taxInvoice ? 1 : 0, isFuel: values.isFuel ? 1 : 0 } }).where(eq(receipts.id, receipt.id))
    return NextResponse.json({ available: true, values })
  } catch (error) {
    console.error('POST /api/rideshare/receipts/[id]/extract error:', error)
    return NextResponse.json({ available: false, reason: 'Could not read this receipt' })
  }
}
