// Parser for Uber driver "Weekly Statement" PDFs (Australia, A$).
//
// Works on layout lines (see pdf-lines.ts), so it is a pure function and can be
// unit tested without PDFs. Handles several weekly statements merged into one
// file, in any order, including repeated copies of the same week.
//
// Each statement has:
//   page 1   Weekly summary: starting balance, Your earnings, Refunds & Expenses,
//            Events from previous weeks, Payouts (+ bank transfers), ending balance
//   page 2.. Breakdown of Your earnings / Refunds & Expenses (label + sub-items)
//   page n.. Transactions table (Processed | Event | Your earnings |
//            Refunds & Expenses | Payouts | Balance)
// The weekly identity  start + earnings + refunds + previousWeeks - payouts = end
// is checked so a mis-read statement is flagged instead of imported silently.

import type { PdfLine, PdfPage } from './pdf-lines'

export interface UberBreakdownItem {
  label: string
  amount: number
  items: { label: string; amount: number }[]
}

export interface UberPayout {
  label: string
  amount: number
  date: string | null // YYYY-MM-DD when the line names a date
}

export interface UberTrip {
  date: string // YYYY-MM-DD (processed date)
  product: string // UberX, POOL, Uber Pet, ...
  earnings: number
  refundsAndExpenses: number
}

export interface UberWeek {
  periodStart: string // YYYY-MM-DD
  periodEnd: string // YYYY-MM-DD
  partial: boolean // statement ends mid-week (e.g. "... - 23 Nov 2026 3 pm")
  startingBalance: number | null
  endingBalance: number | null
  yourEarnings: number
  refundsAndExpenses: number
  previousWeeks: number
  payoutsTotal: number
  payouts: UberPayout[]
  earningsBreakdown: UberBreakdownItem[]
  refundsBreakdown: UberBreakdownItem[]
  // Normalised figures for insights and tax
  fare: number // gross fare incl. surge, wait time, surcharges
  serviceFee: number // negative
  promotions: number // quests etc.
  tips: number
  otherEarnings: number // net of booking fee pass-through, cancellations...
  tolls: number
  trips: UberTrip[]
  tripCount: number
  otherEvents: { date: string; event: string; earnings: number }[]
  reconciles: boolean
  reconcileDifference: number
}

export interface UberStatementParseResult {
  weeks: UberWeek[]
  duplicatePagesSkipped: number
  warnings: string[]
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
}

const PERIOD_RE =
  /(\d{1,2}) ([A-Za-z]{3,4}) (\d{4}) (\d{1,2}) (am|pm) - (\d{1,2}) ([A-Za-z]{3,4}) (\d{4}) (\d{1,2}) (am|pm)/
const PAGE_RE = /^(\d+) of (\d+)$/
const AMOUNT_RE = /^(-)?A\$([\d,]+\.\d{2})$/
const DAY_RE = /^[A-Za-z]{3}, (\d{1,2}) ([A-Za-z]{3,4})$/

// Events in the transactions table that are not passenger trips.
const NON_TRIP_EVENTS = [
  /^quest\b/i,
  /^tip\b/i,
  /^transferred to bank/i,
  /account validation/i,
  /^promotion/i,
  /^adjustment/i,
  /^cancellation/i,
  /^toll/i,
  /^earnings adjustment/i,
]

// Breakdown sub-items are indented further than top-level labels.
const SUBITEM_MIN_X = 3.5

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function month(name: string): number {
  const m = MONTHS[name.toLowerCase()]
  if (!m) throw new Error(`Unknown month "${name}"`)
  return m
}

export function parseAmount(text: string): number | null {
  const m = AMOUNT_RE.exec(text.trim())
  if (!m) return null
  const v = parseFloat(m[2].replace(/,/g, ''))
  return m[1] ? -v : v
}

function lineText(line: PdfLine): string {
  return line.cells.map(c => c.text).join(' ')
}

/** Label = first cell, amount = last cell if it parses as A$. */
function labelAmount(line: PdfLine): { label: string; amount: number; x: number } | null {
  if (line.cells.length < 2) return null
  const amount = parseAmount(line.cells[line.cells.length - 1].text)
  if (amount === null) return null
  const label = line.cells.slice(0, -1).map(c => c.text).join(' ')
  return { label, amount, x: line.cells[0].x }
}

interface PageInfo {
  key: string // periodStart|periodEnd
  periodStart: string
  periodEnd: string
  partial: boolean
  pageNo: number | null
  lines: PdfLine[]
}

function readPage(page: PdfPage): PageInfo | null {
  let period: RegExpExecArray | null = null
  let pageNo: number | null = null
  for (const line of page) {
    const text = lineText(line)
    period ??= PERIOD_RE.exec(text)
    const last = line.cells[line.cells.length - 1]?.text ?? ''
    const pm = PAGE_RE.exec(last)
    if (pm) pageNo = parseInt(pm[1], 10)
  }
  if (!period) return null
  const [, sd, sm, sy, , , ed, em, ey, eh, eap] = period
  const periodStart = iso(+sy, month(sm), +sd)
  const periodEnd = iso(+ey, month(em), +ed)
  // A full week runs Monday 4 am to the next Monday 4 am.
  const days = (Date.parse(periodEnd) - Date.parse(periodStart)) / 86_400_000
  const partial = days < 7 || !(eh === '4' && eap === 'am')
  return { key: `${periodStart}|${periodEnd}`, periodStart, periodEnd, partial, pageNo, lines: page }
}

function dateFromDayMonth(day: number, mon: number, periodStart: string): string {
  const startYear = +periodStart.slice(0, 4)
  const startMonth = +periodStart.slice(5, 7)
  // A week starting in late December can contain January dates.
  const year = mon < startMonth ? startYear + 1 : startYear
  return iso(year, mon, day)
}

function parseBreakdown(lines: PdfLine[], startIdx: number): UberBreakdownItem[] {
  const items: UberBreakdownItem[] = []
  for (let i = startIdx + 1; i < lines.length; i++) {
    const text = lineText(lines[i])
    if (/^Breakdown of /.test(text) || /^Transactions$/.test(text) || PAGE_RE.test(lines[i].cells.at(-1)?.text ?? '')) break
    const la = labelAmount(lines[i])
    if (!la) continue
    if (la.x >= SUBITEM_MIN_X && items.length > 0) {
      items[items.length - 1].items.push({ label: la.label, amount: la.amount })
    } else {
      items.push({ label: la.label, amount: la.amount, items: [] })
    }
  }
  // The last top-level row repeats the section total ("Your earnings").
  return items
}

interface Columns {
  earnings: number
  refunds: number
  payouts: number
  balance: number
}

function findColumns(line: PdfLine): Columns | null {
  // Amounts are right-aligned, so compare right edges, not starts.
  const get = (re: RegExp) => {
    const c = line.cells.find(cell => re.test(cell.text))
    return c ? rightEdge(c) : undefined
  }
  const earnings = get(/^Your earnings$/)
  const refunds = get(/^Refunds & Expenses$/)
  const payouts = get(/^Payouts$/)
  const balance = get(/^Balance$/)
  // Columns are only printed when the week has activity of that kind.
  if (balance === undefined || (earnings === undefined && payouts === undefined)) return null
  return {
    earnings: earnings ?? -1000,
    refunds: refunds ?? -1000,
    payouts: payouts ?? -1000,
    balance,
  }
}

// Approximate glyph width in pdf2json units (matches pdf-lines.ts).
const CHAR_WIDTH = 0.45

function rightEdge(cell: { x: number; text: string }): number {
  return cell.x + cell.text.length * CHAR_WIDTH
}

function nearestColumn(x: number, cols: Columns, excludeBalance = false): keyof Columns {
  let best: keyof Columns = 'balance'
  let bestDist = Infinity
  for (const k of Object.keys(cols) as (keyof Columns)[]) {
    if (excludeBalance && k === 'balance') continue
    const d = Math.abs(cols[k] - x)
    if (d < bestDist) {
      best = k
      bestDist = d
    }
  }
  return best
}

export function parseUberStatement(pages: PdfPage[]): UberStatementParseResult {
  const warnings: string[] = []
  const byWeek = new Map<string, { info: PageInfo; pages: Map<number | string, PdfLine[]> }>()
  let duplicatePagesSkipped = 0

  pages.forEach((page, idx) => {
    const info = readPage(page)
    if (!info) {
      warnings.push(`Page ${idx + 1}: no statement period found, skipped`)
      return
    }
    let week = byWeek.get(info.key)
    if (!week) {
      week = { info, pages: new Map() }
      byWeek.set(info.key, week)
    }
    const pageKey = info.pageNo ?? `idx${idx}`
    if (week.pages.has(pageKey)) {
      duplicatePagesSkipped++
      return
    }
    week.pages.set(pageKey, info.lines)
  })

  const weeks: UberWeek[] = []
  for (const { info, pages: weekPages } of byWeek.values()) {
    const ordered = [...weekPages.entries()]
      .sort(([a], [b]) => (typeof a === 'number' && typeof b === 'number' ? a - b : 0))
      .map(([, lines]) => lines)

    const week: UberWeek = {
      periodStart: info.periodStart,
      periodEnd: info.periodEnd,
      partial: info.partial,
      startingBalance: null,
      endingBalance: null,
      yourEarnings: 0,
      refundsAndExpenses: 0,
      previousWeeks: 0,
      payoutsTotal: 0,
      payouts: [],
      earningsBreakdown: [],
      refundsBreakdown: [],
      fare: 0,
      serviceFee: 0,
      promotions: 0,
      tips: 0,
      otherEarnings: 0,
      tolls: 0,
      trips: [],
      tripCount: 0,
      otherEvents: [],
      reconciles: false,
      reconcileDifference: 0,
    }

    let columns: Columns | null = null

    for (const lines of ordered) {
      let section: 'summary' | 'payouts' | 'transactions' | null = null
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        const text = lineText(line)

        if (text === 'Weekly summary') { section = 'summary'; continue }
        if (text === 'Breakdown of Your earnings') {
          week.earningsBreakdown = parseBreakdown(lines, i)
          section = null
          continue
        }
        if (text === 'Breakdown of Refunds & Expenses') {
          week.refundsBreakdown = parseBreakdown(lines, i)
          section = null
          continue
        }
        if (text === 'Transactions') { section = 'transactions'; continue }
        const cols = findColumns(line)
        if (cols) { columns = cols; section = 'transactions'; continue }

        if (section === 'summary' || section === 'payouts') {
          const la = labelAmount(line)
          if (!la) continue
          if (/^Starting balance/.test(la.label)) week.startingBalance = la.amount
          else if (/^Ending balance/.test(la.label)) week.endingBalance = la.amount
          else if (la.label === 'Your earnings') week.yourEarnings = la.amount
          else if (la.label === 'Refunds & Expenses') week.refundsAndExpenses = la.amount
          else if (la.label === 'Events from previous weeks') week.previousWeeks = la.amount
          else if (la.label === 'Payouts') { week.payoutsTotal = la.amount; section = 'payouts' }
          else if (section === 'payouts' && la.x >= SUBITEM_MIN_X) {
            const dm = /on [A-Za-z]{3} (\d{1,2}) ([A-Za-z]{3,4})/.exec(la.label)
            week.payouts.push({
              label: la.label,
              amount: la.amount,
              date: dm ? dateFromDayMonth(+dm[1], month(dm[2]), info.periodStart) : null,
            })
          }
          continue
        }

        if (section === 'transactions' && columns) {
          const day = DAY_RE.exec(line.cells[0]?.text ?? '')
          if (!day || line.cells.length < 3) continue
          const date = dateFromDayMonth(+day[1], month(day[2]), info.periodStart)
          const event = line.cells[1].text
          let earnings = 0
          let refunds = 0
          // Two narrow columns can merge into one cell ("A$27.11 A$27.11"),
          // so pull every amount out of each cell with its own position.
          const amounts = line.cells.slice(2).flatMap(cell =>
            [...cell.text.matchAll(/-?A\$[\d,]+\.\d{2}/g)].map(m => ({
              amt: parseAmount(m[0]) as number,
              right: cell.x + ((m.index ?? 0) + m[0].length) * CHAR_WIDTH,
            })),
          )
          // The right-most amount on a row is always the row total printed in
          // the Balance column; the rest sit under their own column.
          amounts.sort((a, b) => a.right - b.right).pop()
          for (const { amt, right } of amounts) {
            const col = nearestColumn(right, columns, true)
            if (col === 'earnings') earnings += amt
            else if (col === 'refunds') refunds += amt
          }
          if (NON_TRIP_EVENTS.some(re => re.test(event))) {
            week.otherEvents.push({ date, event, earnings: round2(earnings) })
          } else {
            week.trips.push({ date, product: event, earnings: round2(earnings), refundsAndExpenses: round2(refunds) })
          }
        }
      }
    }

    // Normalise the breakdown into the figures insights and tax need.
    for (const item of week.earningsBreakdown) {
      if (item.label === 'Your earnings') continue
      if (item.label === 'Fare') week.fare += item.amount
      else if (item.label === 'Service fee') week.serviceFee += item.amount
      else if (item.label === 'Promotion') week.promotions += item.amount
      else if (item.label === 'Tip') week.tips += item.amount
      else week.otherEarnings += item.amount
    }
    for (const item of week.refundsBreakdown) {
      if (item.label === 'Refunds & Expenses') continue
      const toll = item.items.find(s => /^toll/i.test(s.label))
      if (toll) week.tolls += toll.amount
      else if (/^toll/i.test(item.label)) week.tolls += item.amount
    }
    week.fare = round2(week.fare)
    week.serviceFee = round2(week.serviceFee)
    week.promotions = round2(week.promotions)
    week.tips = round2(week.tips)
    week.otherEarnings = round2(week.otherEarnings)
    week.tolls = round2(week.tolls)
    week.tripCount = week.trips.length

    const breakdownTotal = round2(week.fare + week.serviceFee + week.promotions + week.tips + week.otherEarnings)
    if (week.earningsBreakdown.length > 0 && Math.abs(breakdownTotal - week.yourEarnings) > 0.01) {
      warnings.push(
        `Week ${week.periodStart}: earnings breakdown ${breakdownTotal.toFixed(2)} ≠ summary ${week.yourEarnings.toFixed(2)}`,
      )
    }

    if (week.startingBalance !== null && week.endingBalance !== null) {
      const expected = round2(
        week.startingBalance + week.yourEarnings + week.refundsAndExpenses + week.previousWeeks - week.payoutsTotal,
      )
      week.reconcileDifference = round2(week.endingBalance - expected)
      week.reconciles = Math.abs(week.reconcileDifference) <= 0.01
      if (!week.reconciles) {
        warnings.push(
          `Week ${week.periodStart}: balance does not reconcile (difference ${week.reconcileDifference.toFixed(2)})`,
        )
      }
    } else {
      // Weeks with no activity print no summary; nothing to reconcile.
      week.reconciles = week.yourEarnings === 0 && week.payoutsTotal === 0
    }

    weeks.push(week)
  }

  weeks.sort((a, b) => a.periodStart.localeCompare(b.periodStart) || a.periodEnd.localeCompare(b.periodEnd))
  return { weeks, duplicatePagesSkipped, warnings }
}

export interface UberTotals {
  weeks: number
  fare: number
  serviceFee: number
  promotions: number
  tips: number
  otherEarnings: number
  yourEarnings: number
  tolls: number
  payouts: number
  trips: number
}

export function totalUberWeeks(weeks: UberWeek[]): UberTotals {
  const t: UberTotals = {
    weeks: weeks.length, fare: 0, serviceFee: 0, promotions: 0, tips: 0,
    otherEarnings: 0, yourEarnings: 0, tolls: 0, payouts: 0, trips: 0,
  }
  for (const w of weeks) {
    t.fare += w.fare
    t.serviceFee += w.serviceFee
    t.promotions += w.promotions
    t.tips += w.tips
    t.otherEarnings += w.otherEarnings
    t.yourEarnings += w.yourEarnings
    t.tolls += w.tolls
    t.payouts += w.payoutsTotal
    t.trips += w.tripCount
  }
  for (const k of Object.keys(t) as (keyof UberTotals)[]) t[k] = round2(t[k])
  return t
}
