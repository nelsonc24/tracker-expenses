import { describe, expect, test } from 'vitest'
import { PDFDocument, StandardFonts } from 'pdf-lib'
import { readJson, splitPdf } from '@/components/rideshare/statement-upload'

async function makePdf(pages: number) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage()
    // Enough text per page that the file has some size
    for (let line = 0; line < 40; line++) page.drawText(`Page ${i + 1} line ${line} ${'x'.repeat(60)}`, { x: 20, y: 800 - line * 18, size: 9, font })
  }
  return new Blob([(await doc.save()) as BlobPart], { type: 'application/pdf' })
}

describe('splitPdf', () => {
  test('a small file is sent as it is', async () => {
    const pdf = await makePdf(2)
    expect(await splitPdf(pdf)).toEqual([pdf])
  })

  test('a big file becomes parts under the limit that keep every page in order', async () => {
    const pdf = await makePdf(30)
    const limit = Math.ceil(pdf.size / 4)
    const parts = await splitPdf(pdf, limit)
    expect(parts.length).toBeGreaterThan(1)
    let pages = 0
    for (const part of parts) {
      expect(part.size).toBeLessThanOrEqual(limit)
      pages += (await PDFDocument.load(await part.arrayBuffer())).getPageCount()
    }
    expect(pages).toBe(30)
  })
})

describe('readJson', () => {
  test('a non-JSON "too large" page becomes a clear error', async () => {
    await expect(readJson(new Response('Request Entity Too Large', { status: 413 }))).rejects.toThrow('too large')
  })
  test('JSON is returned as is', async () => {
    expect(await readJson(new Response('{"ok":true}'))).toEqual({ ok: true })
  })
})
