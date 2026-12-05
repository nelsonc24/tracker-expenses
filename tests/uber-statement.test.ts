import { describe, expect, test } from 'vitest'
import { runsToLines, type PdfLine, type PdfPage } from '@/lib/rideshare/pdf-lines'
import { parseAmount, parseUberStatement, totalUberWeeks } from '@/lib/rideshare/uber-statement'

// Synthetic statement pages mirroring the layout of Uber AU weekly statements.
// x positions follow pdf2json units: top-level labels at 2.2, sub-items at 4.4.
const L = (y: number, ...cells: [number, string][]): PdfLine => ({
  y,
  cells: cells.map(([x, text]) => ({ x, text })),
})

const header = (period: string, page: number, of: number) => ({
  top: [L(1, [30.2, 'Weekly Statement']), L(1.6, [24.9, period])],
  footer: L(50, [1.4, 'TEST DRIVER'], [33.5, `${page} of ${of}`]),
})

function week(period: string, opts: { start: string; earnings: string; refunds: string; payout: string; end: string; prev?: string }): PdfPage[] {
  const h = (p: number) => header(period, p, 4)
  const summary: PdfPage = [
    ...h(1).top,
    L(5, [1.4, 'Weekly summary']),
    L(6, [2.2, 'Starting balance at Mon 14 Sept, 04 00'], [31, opts.start]),
    L(7, [2.2, 'Your earnings'], [31, opts.earnings]),
    L(7.5, [2.2, 'For details, see: Breakdown of Your earnings']),
    L(8, [2.2, 'Refunds & Expenses'], [31.9, opts.refunds]),
    ...(opts.prev ? [L(8.5, [2.2, 'Events from previous weeks'], [31.9, opts.prev])] : []),
    L(9, [2.4, 'Payouts'], [30.8, opts.payout]),
    L(9.5, [2.4, 'This amount was withdrawn from your balance']),
    L(10, [4.5, 'Transferred to your bank account on Tue 15 Sept, 04 00'], [30.8, opts.payout]),
    L(11, [2.2, 'Ending balance at Mon 21 Sept, 04 00'], [31, opts.end]),
    h(1).footer,
  ]
  const earnings: PdfPage = [
    ...h(2).top,
    L(4, [1.4, 'Breakdown of Your earnings']),
    L(5, [2.2, 'Fare'], [31, 'A$100.00']),
    L(5.5, [4.4, 'Fare'], [31.2, 'A$95.00']),
    L(6, [4.4, 'Surge'], [32.1, 'A$5.00']),
    L(7, [2.2, 'Service fee'], [31.1, '-A$27.00']),
    L(8, [2.2, 'Promotion'], [31.5, 'A$10.00']),
    L(8.5, [4.4, 'Quest'], [31.7, 'A$10.00']),
    L(9, [2.2, 'Other earnings'], [32.3, 'A$0.00']),
    L(9.5, [4.4, 'Booking fee (deduction)'], [31.4, '-A$4.00']),
    L(10, [4.4, 'Booking fee (payment)'], [31.7, 'A$4.00']),
    L(11, [2.2, 'Tip'], [32.2, 'A$2.00']),
    L(12, [2.2, 'Your earnings'], [31, opts.earnings]),
    h(2).footer,
  ]
  const refunds: PdfPage = [
    ...h(3).top,
    L(4, [1.4, 'Breakdown of Refunds & Expenses']),
    L(5, [2.2, 'Reimbursements'], [31.9, opts.refunds]),
    L(5.5, [4.4, 'Toll'], [32, opts.refunds]),
    L(6, [2.2, 'Refunds & Expenses'], [31.9, opts.refunds]),
    h(3).footer,
  ]
  const tx: PdfPage = [
    ...h(4).top,
    L(4, [1.4, 'Transactions']),
    L(5, [2.1, 'Processed'], [7.1, 'Event'], [14.5, 'Your earnings'], [21.6, 'Refunds & Expenses'], [28.6, 'Payouts'], [32.4, 'Balance']),
    L(6, [2.1, 'Sat, 19 Sept'], [7.1, 'UberX'], [16.2, 'A$50.00'], [22.6, 'A$5.00'], [32.6, 'A$55.00']),
    L(6.5, [2.1, '11:15'], [7.1, '19 Sept 10:42'], [32.1, 'A$140.00']),
    L(7, [2.1, 'Fri, 18 Sept'], [7.1, 'POOL'], [16.2, 'A$35.00'], [32.6, 'A$35.00']),
    L(8, [2.1, 'Fri, 18 Sept'], [7.1, 'Quest (Friday Sept 18, 2026 4:00:00 AM -'], [16.2, 'A$10.00'], [32.6, 'A$10.00']),
    L(9, [2.1, 'Thu, 17 Sept'], [7.1, 'Tip'], [16.6, 'A$2.00'], [32.6, 'A$2.00']),
    L(10, [2.1, 'Tue, 15 Sept'], [7.1, 'Transferred To Bank Account'], [28.6, `-${opts.payout}`], [32.4, `-${opts.payout}`]),
    h(4).footer,
  ]
  return [summary, earnings, refunds, tx]
}

const SEPT = '14 Sept 2026 4 am - 21 Sept 2026 4 am'
const good = { start: 'A$500.00', earnings: 'A$85.00', refunds: 'A$5.00', payout: 'A$500.00', end: 'A$90.00' }

describe('parseAmount', () => {
  test('reads A$ amounts with commas and negatives', () => {
    expect(parseAmount('A$1,423.53')).toBe(1423.53)
    expect(parseAmount('-A$78.09')).toBe(-78.09)
    expect(parseAmount('Fare')).toBeNull()
  })
})

describe('parseUberStatement', () => {
  test('parses summary, breakdown and transactions of a week', () => {
    const { weeks, warnings } = parseUberStatement(week(SEPT, good))
    expect(warnings).toEqual([])
    expect(weeks).toHaveLength(1)
    const w = weeks[0]
    expect(w.periodStart).toBe('2026-09-14')
    expect(w.periodEnd).toBe('2026-09-21')
    expect(w.partial).toBe(false)
    expect(w).toMatchObject({
      startingBalance: 500, yourEarnings: 85, refundsAndExpenses: 5, payoutsTotal: 500, endingBalance: 90,
      fare: 100, serviceFee: -27, promotions: 10, tips: 2, otherEarnings: 0, tolls: 5,
    })
    expect(w.payouts).toEqual([{ label: 'Transferred to your bank account on Tue 15 Sept, 04 00', amount: 500, date: '2026-09-15' }])
    expect(w.earningsBreakdown.find(i => i.label === 'Fare')?.items.map(i => i.label)).toEqual(['Fare', 'Surge'])
    expect(w.reconciles).toBe(true)
  })

  test('counts trips separately from quests, tips and payouts', () => {
    const w = parseUberStatement(week(SEPT, good)).weeks[0]
    expect(w.trips).toEqual([
      { date: '2026-09-19', product: 'UberX', earnings: 50, refundsAndExpenses: 5 },
      { date: '2026-09-18', product: 'POOL', earnings: 35, refundsAndExpenses: 0 },
    ])
    expect(w.tripCount).toBe(2)
    expect(w.otherEvents.map(e => e.event)).toEqual([
      'Quest (Friday Sept 18, 2026 4:00:00 AM -',
      'Tip',
      'Transferred To Bank Account',
    ])
  })

  test('a merged file with the same week twice keeps one copy', () => {
    const pages = [...week(SEPT, good), ...week(SEPT, good)]
    const result = parseUberStatement(pages)
    expect(result.weeks).toHaveLength(1)
    expect(result.duplicatePagesSkipped).toBe(4)
    expect(totalUberWeeks(result.weeks).yourEarnings).toBe(85)
  })

  test('weeks come back in date order whatever the page order', () => {
    const later = week('21 Sept 2026 4 am - 28 Sept 2026 4 am', good)
    const result = parseUberStatement([...later, ...week(SEPT, good)])
    expect(result.weeks.map(w => w.periodStart)).toEqual(['2026-09-14', '2026-09-21'])
  })

  test('events from previous weeks are part of the balance identity', () => {
    const w = parseUberStatement(week(SEPT, { ...good, prev: 'A$5.00', end: 'A$95.00' })).weeks[0]
    expect(w.previousWeeks).toBe(5)
    expect(w.reconciles).toBe(true)
  })

  test('a statement that does not add up is flagged, not trusted', () => {
    const result = parseUberStatement(week(SEPT, { ...good, end: 'A$99.00' }))
    expect(result.weeks[0].reconciles).toBe(false)
    expect(result.weeks[0].reconcileDifference).toBe(9)
    expect(result.warnings.some(w => w.includes('does not reconcile'))).toBe(true)
  })

  test('a statement ending mid-week is marked partial', () => {
    const w = parseUberStatement(week('23 Nov 2026 4 am - 23 Nov 2026 3 pm', good)).weeks[0]
    expect(w.partial).toBe(true)
    expect(w.periodEnd).toBe('2026-11-23')
  })

  test('a week spanning new year dates January transactions in the next year', () => {
    const pages = week('28 Dec 2026 4 am - 4 Jan 2027 4 am', good)
    const tx = pages[3]
    tx[4] = L(6, [2.1, 'Sat, 2 Jan'], [7.1, 'UberX'], [16.2, 'A$50.00'], [22.6, 'A$5.00'], [32.6, 'A$55.00'])
    const w = parseUberStatement(pages).weeks[0]
    expect(w.trips[0].date).toBe('2027-01-02')
  })

  test('two amounts merged into one cell are still split into columns', () => {
    const pages = week(SEPT, good)
    pages[3][3] = L(5, [2.1, 'Processed'], [10.4, 'Event'], [19.3, 'Your earnings'], [28.2, 'Balance'])
    pages[3][4] = L(6, [2.1, 'Sat, 19 Sept'], [10.4, 'UberX'], [25.2, 'A$27.11 A$27.11'])
    const w = parseUberStatement(pages).weeks[0]
    expect(w.trips[0].earnings).toBe(27.11)
  })
})

describe('runsToLines', () => {
  test('groups runs into lines and splits cells on wide gaps', () => {
    const runs = [
      ...'Fare'.split('').map((c, i) => ({ x: 2.2 + i * 0.4, y: 5, w: 0.45, text: c })),
      ...'A$1.00'.split('').map((c, i) => ({ x: 31 + i * 0.4, y: 5.05, w: 0.45, text: c })),
      ...'Tip'.split('').map((c, i) => ({ x: 2.2 + i * 0.4, y: 6, w: 0.45, text: c })),
    ]
    const lines = runsToLines(runs)
    expect(lines.map(l => l.cells.map(c => c.text))).toEqual([['Fare', 'A$1.00'], ['Tip']])
    expect(lines[0].cells[1].x).toBe(31)
  })
})
