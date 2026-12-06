// Pairing transfers between the user's own accounts by amount and date.
//
// The owner no longer types "transfer" in descriptions, so text can't be relied
// on. A transfer shows up as two transactions: money out of one account and the
// same amount into another account a few days apart at most. This pairs them so
// neither counts as spending or income.
//
// Rules for a candidate pair:
//   - one leg negative, the other positive, same amount to the cent
//   - different accounts of the same user
//   - dates at most `maxDays` apart (banks post on different days)
// A pair is only made when it is clearly the best one for BOTH legs: the only
// candidate, or strictly closer in date than every other candidate. Anything
// else is reported as ambiguous for the user to decide.

export interface PairableTx {
  id: string
  accountId: string
  amount: number // signed dollars
  date: string // YYYY-MM-DD
  description: string
  isTransfer: boolean
}

export interface TransferPair {
  outId: string
  inId: string
  daysApart: number
}

export interface AmbiguousTransfer {
  /** The money-out leg */
  txId: string
  /** Money-in legs it could be paired with */
  candidateIds: string[]
}

export interface PairingResult {
  pairs: TransferPair[]
  ambiguous: AmbiguousTransfer[]
}

export const DEFAULT_MAX_DAYS = 3

const DAY_MS = 86_400_000
const dayNumber = (date: string) => Math.round(Date.parse(`${date.slice(0, 10)}T00:00:00Z`) / DAY_MS)
const cents = (amount: number) => Math.round(Math.abs(amount) * 100)

/** A hint in the text that this is a transfer (only used to break a tie). */
export function looksLikeTransferText(description: string): boolean {
  return /\btransfer\b|\btfr\b|\bpayid\b|\bosko\b|\bbpay\b|payment\s*(-\s*)?thank\s*you|card\s+payment|internet\s+banking|netbank|own account/i.test(
    description,
  )
}

interface Edge {
  outId: string
  inId: string
  days: number
  rank: number // lower is better: days apart, then text hint
}

export function findTransferPairs(rows: PairableTx[], maxDays = DEFAULT_MAX_DAYS): PairingResult {
  const ins = new Map<number, PairableTx[]>()
  for (const r of rows) {
    if (r.amount > 0) {
      const k = cents(r.amount)
      const list = ins.get(k)
      if (list) list.push(r)
      else ins.set(k, [r])
    }
  }

  const edgesByOut = new Map<string, Edge[]>()
  const edgesByIn = new Map<string, Edge[]>()
  for (const out of rows) {
    if (out.amount >= 0 || cents(out.amount) === 0) continue
    const outDay = dayNumber(out.date)
    for (const inn of ins.get(cents(out.amount)) ?? []) {
      if (inn.accountId === out.accountId) continue
      const days = Math.abs(dayNumber(inn.date) - outDay)
      if (days > maxDays) continue
      const hint = out.isTransfer || inn.isTransfer || looksLikeTransferText(out.description) || looksLikeTransferText(inn.description)
      const edge: Edge = { outId: out.id, inId: inn.id, days, rank: days * 2 + (hint ? 0 : 1) }
      edgesByOut.set(out.id, [...(edgesByOut.get(out.id) ?? []), edge])
      edgesByIn.set(inn.id, [...(edgesByIn.get(inn.id) ?? []), edge])
    }
  }

  const used = new Set<string>()
  const live = (edges: Edge[] | undefined) =>
    (edges ?? []).filter(e => !used.has(e.outId) && !used.has(e.inId)).sort((a, b) => a.rank - b.rank)
  /** The single best edge, or null when two tie for best. */
  const clearBest = (edges: Edge[]) => (edges.length === 1 || (edges.length > 1 && edges[0].rank < edges[1].rank) ? edges[0] : null)

  const pairs: TransferPair[] = []
  // Pairing one transfer can make a neighbour unambiguous, so repeat until nothing changes.
  for (let changed = true; changed; ) {
    changed = false
    const outIds = [...edgesByOut.keys()].filter(id => !used.has(id))
    // Closest pairs first, so a same-day match wins over one three days away
    outIds.sort((a, b) => (live(edgesByOut.get(a))[0]?.rank ?? 99) - (live(edgesByOut.get(b))[0]?.rank ?? 99))
    for (const outId of outIds) {
      if (used.has(outId)) continue
      const best = clearBest(live(edgesByOut.get(outId)))
      if (!best) continue
      const backBest = clearBest(live(edgesByIn.get(best.inId)))
      if (backBest !== best) continue
      used.add(best.outId)
      used.add(best.inId)
      pairs.push({ outId: best.outId, inId: best.inId, daysApart: best.days })
      changed = true
    }
  }

  const ambiguous: AmbiguousTransfer[] = []
  for (const [outId, edges] of edgesByOut) {
    if (used.has(outId)) continue
    const remaining = live(edges)
    if (remaining.length > 0) ambiguous.push({ txId: outId, candidateIds: remaining.map(e => e.inId) })
  }

  return { pairs, ambiguous }
}
