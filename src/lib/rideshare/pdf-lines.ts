// Layout-preserving PDF text extraction built on pdf2json.
//
// pdf2json returns positioned text runs (often one per character). Statements
// like Uber's are column layouts, so we rebuild each visual line and split it
// into cells wherever there is a horizontal gap, keeping each cell's x position
// so callers can tell indentation (sub-items) and columns apart.

export interface PdfCell {
  x: number
  text: string
}

export interface PdfLine {
  y: number
  cells: PdfCell[]
}

export type PdfPage = PdfLine[]

interface RawRun {
  x: number
  y: number
  w: number
  text: string
}

// Horizontal gap (pdf2json page units) that starts a new cell.
const CELL_GAP = 1.2
// Runs whose y differ by less than this are on the same line.
const LINE_TOLERANCE = 0.2

function decode(t: string): string {
  let s: string
  try {
    s = decodeURIComponent(t)
  } catch {
    s = t
  }
  // Uber's font maps ':' to NUL.
  return s.replace(/\u0000/g, ':')
}

export function runsToLines(runs: RawRun[]): PdfPage {
  const sorted = [...runs].sort((a, b) => a.y - b.y || a.x - b.x)
  const lines: { y: number; runs: RawRun[] }[] = []
  for (const run of sorted) {
    const line = lines.find(l => Math.abs(l.y - run.y) < LINE_TOLERANCE)
    if (line) line.runs.push(run)
    else lines.push({ y: run.y, runs: [run] })
  }

  return lines
    .sort((a, b) => a.y - b.y)
    .map(({ y, runs: lineRuns }) => {
      const ordered = lineRuns.sort((a, b) => a.x - b.x)
      const cells: PdfCell[] = []
      let current: PdfCell | null = null
      let lastEnd = -Infinity
      for (const run of ordered) {
        if (!current || run.x - lastEnd > CELL_GAP) {
          current = { x: run.x, text: run.text }
          cells.push(current)
        } else {
          current.text += run.text
        }
        lastEnd = run.x + run.w
      }
      return {
        y,
        cells: cells
          .map(c => ({ x: c.x, text: c.text.replace(/\s+/g, ' ').trim() }))
          .filter(c => c.text.length > 0),
      }
    })
    .filter(l => l.cells.length > 0)
}

// Approximate run width so gaps are measured from the end of the previous run.
// pdf2json does not give glyph widths; ~0.45 units per character is close
// enough for the 10-12pt fonts used in statements and well under CELL_GAP.
const CHAR_WIDTH = 0.45

export async function pdfToPages(buffer: Buffer): Promise<PdfPage[]> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const PDFParser = require('pdf2json')
  const parser = new PDFParser()

  return new Promise((resolve, reject) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    parser.on('pdfParser_dataError', (err: any) => reject(new Error(err?.parserError ?? String(err))))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    parser.on('pdfParser_dataReady', (data: any) => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const pages: PdfPage[] = (data.Pages ?? []).map((page: any) => {
          const runs: RawRun[] = []
          for (const t of page.Texts ?? []) {
            const text = (t.R ?? []).map((r: { T: string }) => decode(r.T)).join('')
            runs.push({ x: t.x, y: t.y, w: text.length * CHAR_WIDTH, text })
          }
          return runsToLines(runs)
        })
        resolve(pages)
      } catch (e) {
        reject(e)
      }
    })
    parser.parseBuffer(buffer)
  })
}
