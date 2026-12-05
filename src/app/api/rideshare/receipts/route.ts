import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { db } from '@/db'
import { receipts } from '@/db/schema'

const MAX_BYTES = 5 * 1024 * 1024
const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf'])

/** Upload one receipt (multipart field "file"). Returns its id. */
export async function POST(request: NextRequest) {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File)) return NextResponse.json({ error: 'No file uploaded' }, { status: 400 })
    if (!ALLOWED.has(file.type)) {
      return NextResponse.json({ error: 'Receipt must be a photo (JPEG, PNG, WebP, HEIC) or a PDF' }, { status: 400 })
    }
    if (file.size > MAX_BYTES) return NextResponse.json({ error: 'Receipt must be 5 MB or smaller' }, { status: 400 })

    const data = Buffer.from(await file.arrayBuffer())
    const [saved] = await db
      .insert(receipts)
      .values({ userId, fileName: file.name.slice(0, 200) || 'receipt', mimeType: file.type, size: data.length, data })
      .returning({ id: receipts.id, fileName: receipts.fileName, mimeType: receipts.mimeType, size: receipts.size })

    return NextResponse.json(saved)
  } catch (error) {
    console.error('POST /api/rideshare/receipts error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
