// Parse one or more Uber weekly statement PDFs and print a per-week summary.
// Read-only: nothing is written to the database.
//
//   npx tsx scripts/parse-uber-statement.ts path/to/statements.pdf [--json]

import { readFileSync } from 'node:fs'
import { pdfToPages } from '../src/lib/rideshare/pdf-lines'
import { parseUberStatement, totalUberWeeks } from '../src/lib/rideshare/uber-statement'

async function main() {
  const args = process.argv.slice(2)
  const json = args.includes('--json')
  const files = args.filter(a => !a.startsWith('--'))
  if (files.length === 0) {
    console.error('Usage: npx tsx scripts/parse-uber-statement.ts <statement.pdf> [--json]')
    process.exit(1)
  }

  // pdf2json is noisy about form fields; keep output readable.
  const warn = console.warn
  const log = console.log
  console.warn = () => {}
  console.log = () => {}
  const pages = (await Promise.all(files.map(f => pdfToPages(readFileSync(f))))).flat()
  console.warn = warn
  console.log = log

  const result = parseUberStatement(pages)
  if (json) {
    console.log(JSON.stringify(result, null, 2))
    return
  }

  const f = (n: number) => n.toFixed(2).padStart(10)
  console.log(
    'Week start  Week end    ' +
      ['Fare', 'Svc fee', 'Promo', 'Tips', 'Other', 'Earnings', 'Tolls', 'Payouts'].map(h => h.padStart(10)).join('') +
      '  Trips  OK',
  )
  for (const w of result.weeks) {
    console.log(
      `${w.periodStart}  ${w.periodEnd}  ` +
        [w.fare, w.serviceFee, w.promotions, w.tips, w.otherEarnings, w.yourEarnings, w.tolls, w.payoutsTotal]
          .map(f)
          .join('') +
        `  ${String(w.tripCount).padStart(5)}  ${w.reconciles ? 'yes' : 'NO'}${w.partial ? ' (partial week)' : ''}`,
    )
  }
  const t = totalUberWeeks(result.weeks)
  console.log(
    'TOTAL                   ' +
      [t.fare, t.serviceFee, t.promotions, t.tips, t.otherEarnings, t.yourEarnings, t.tolls, t.payouts].map(f).join('') +
      `  ${String(t.trips).padStart(5)}`,
  )
  console.log(`\nDuplicate pages skipped: ${result.duplicatePagesSkipped}`)
  for (const w of result.warnings) console.log(`Warning: ${w}`)
}

main().catch(err => {
  console.error(err)
  process.exit(1)
})
