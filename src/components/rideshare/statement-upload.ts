'use client'

// Uploading Uber statement PDFs without hitting Vercel's ~4.5 MB request limit.
// Each PDF (split into parts when big) is sent to the extract route, which
// returns its text lines; all the pages are then posted together as JSON, so
// a week that falls across two parts is still read as one week.

import type { PdfPage } from '@/lib/rideshare/pdf-lines'

/** Parts are kept below this so each request stays under the limit. */
export const PART_BYTES = 3.5 * 1024 * 1024

/** Read a response as JSON, turning a non-JSON error page into a clear message. */
export async function readJson(res: Response) {
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    if (res.status === 413) throw new Error('The file is too large to upload in one go')
    throw new Error(text.slice(0, 120) || `Request failed (${res.status})`)
  }
}

/** Split a PDF into smaller PDFs of consecutive pages, each under maxBytes where possible. */
export async function splitPdf(file: Blob, maxBytes = PART_BYTES): Promise<Blob[]> {
  if (file.size <= maxBytes) return [file]
  const { PDFDocument } = await import('pdf-lib')
  const source = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true })
  const total = source.getPageCount()

  async function build(from: number, to: number): Promise<Blob[]> {
    const doc = await PDFDocument.create()
    const indices = Array.from({ length: to - from }, (_, i) => from + i)
    for (const page of await doc.copyPages(source, indices)) doc.addPage(page)
    const bytes = await doc.save()
    // Too big (pages share fonts and images, so size isn't proportional): halve and retry
    if (bytes.byteLength > maxBytes && to - from > 1) {
      const mid = from + Math.floor((to - from) / 2)
      return [...(await build(from, mid)), ...(await build(mid, to))]
    }
    return [new Blob([bytes as BlobPart], { type: 'application/pdf' })]
  }

  // First guess at the page count per part from the average page size
  const perPart = Math.max(1, Math.floor((total * maxBytes * 0.8) / file.size))
  const parts: Blob[] = []
  for (let from = 0; from < total; from += perPart) parts.push(...(await build(from, Math.min(total, from + perPart))))
  return parts
}

/** Read the pages of every file (in order) through the extract route. */
export async function extractStatementPages(files: File[], onProgress?: (done: number, total: number) => void): Promise<PdfPage[]> {
  const parts: { blob: Blob; name: string }[] = []
  for (const f of files) for (const blob of await splitPdf(f)) parts.push({ blob, name: f.name })

  const pages: PdfPage[] = []
  for (let i = 0; i < parts.length; i++) {
    onProgress?.(i, parts.length)
    const form = new FormData()
    form.append('file', new File([parts[i].blob], parts[i].name, { type: 'application/pdf' }))
    const res = await fetch('/api/rideshare/weeks/extract', { method: 'POST', body: form })
    const body = await readJson(res)
    if (!res.ok) throw new Error(body.error || 'Could not read the PDF')
    pages.push(...body.pages)
  }
  onProgress?.(parts.length, parts.length)
  return pages
}
