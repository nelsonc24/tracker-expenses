import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@clerk/nextjs/server'
import { pdfToPages } from '@/lib/rideshare/pdf-lines'

export const runtime = 'nodejs'
export const maxDuration = 60

// Vercel rejects request bodies over ~4.5 MB, so the browser splits big PDFs
// into parts below this and sends each part here.
const MAX_BYTES = 4 * 1024 * 1024

/**
 * Read the text lines of one PDF (or one part of a split PDF), without saving
 * anything. The browser collects the pages of every part and posts them to
 * /api/rideshare/weeks as JSON, so a week split across two parts stays whole.
 */
export async function POST(request: NextRequest) {
  try {
    const { userId } = await auth()
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const form = await request.formData()
    const file = form.get('file')
    if (!(file instanceof File)) return NextResponse.json({ error: 'No file uploaded' }, { status: 400 })
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      return NextResponse.json({ error: `${file.name} is not a PDF` }, { status: 400 })
    }
    if (file.size > MAX_BYTES) return NextResponse.json({ error: 'This part is larger than 4 MB' }, { status: 413 })

    const pages = await pdfToPages(Buffer.from(await file.arrayBuffer()))
    return NextResponse.json({ pages })
  } catch (error) {
    console.error('POST /api/rideshare/weeks/extract error:', error)
    return NextResponse.json({ error: 'Could not read this PDF' }, { status: 500 })
  }
}
