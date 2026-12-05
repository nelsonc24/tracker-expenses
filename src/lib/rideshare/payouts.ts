// Match Uber payouts (from weekly statements) to deposits in bank imports.

export interface Payout {
  date: string // YYYY-MM-DD the statement says it was sent
  amount: number
  weekStart: string
}

export interface Deposit {
  id: string
  date: string
  amount: number
  description: string
}

export interface PayoutMatch extends Payout {
  deposit: Deposit | null
}

/**
 * Each payout is matched to at most one deposit of the same amount that arrived
 * on the payout day or up to `days` days later (closest first). Deposits are
 * used once.
 */
export function matchPayouts(payouts: Payout[], deposits: Deposit[], days = 4): PayoutMatch[] {
  const free = [...deposits]
  return [...payouts]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(p => {
      const t = Date.parse(`${p.date}T00:00:00Z`)
      let best = -1
      let bestGap = Infinity
      free.forEach((d, i) => {
        if (Math.abs(d.amount - p.amount) > 0.005) return
        const gap = (Date.parse(`${d.date}T00:00:00Z`) - t) / 86_400_000
        if (gap < -1 || gap > days) return // allow a day early for time-zone differences
        if (Math.abs(gap) < bestGap) {
          best = i
          bestGap = Math.abs(gap)
        }
      })
      const deposit = best >= 0 ? free.splice(best, 1)[0] : null
      return { ...p, deposit }
    })
}
