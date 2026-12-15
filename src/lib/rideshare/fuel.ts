// Fuel log rules for the rideshare car. Pure functions; the API routes use them.
//
// Petrol bought with a card already arrives through bank imports. Those
// purchases become fuel log entries automatically (source "bank"), so the cost
// is never typed twice. Adding litres, odometer or a receipt photo later fills
// in the same entry instead of creating a second one.
//
// The car is used privately as well, so fuel is recorded at its full price and
// the rideshare share is applied with the business-use % (from the logbook).

const FUEL_MERCHANTS = [
  /\bbp\b/,
  /\bshell\b/,
  /\bcaltex\b/,
  /\bampol\b/,
  /\b7[- ]?eleven\b/,
  /\bunited petrol/,
  /\bunited\s+\d/, // "UNITED 1234 SUBURB"
  /\bmetro (?:petroleum|fuel)/,
  /\bpetroleum\b/, // independent stations, e.g. "Metco Petroleum"
  /\bliberty (?:oil|petrol|service)/,
  /\bpuma (?:energy|petrol)/,
  /\beg (?:fuel|group|australia)\b/,
  /\bcoles express\b/,
  /\breddy express\b/,
  /\bon the run\b|\botr\b/,
  /\bmobil\b/,
  /\bspeedway\b/,
  /\bpetrol\b/,
  /\bfuel\b/,
  /\bservice station\b|\bservo\b/,
]

// "Fuel" in these is not a purchase at the pump. Money sent to a person or to
// another account is never fuel, even when its note says "petrol".
const NOT_FUEL = [
  /fuel surcharge/,
  /\buber\b/,
  /refund/,
  /\btransfer (?:to|from)\b/,
  /\bpayid\b/,
  /\bosko\b/,
  /\bbpay\b/,
  /\bdirect debit\b/,
]

/** Does a bank transaction look like buying fuel? Only spending (negative) rows. */
export function isFuelPurchase(tx: {
  description: string
  merchant?: string | null
  amount: number | string
  isTransfer?: boolean | null
}): boolean {
  if (Number(tx.amount) >= 0) return false
  if (tx.isTransfer) return false
  const text = `${tx.description} ${tx.merchant ?? ''}`.toLowerCase()
  if (NOT_FUEL.some(re => re.test(text))) return false
  return FUEL_MERCHANTS.some(re => re.test(text))
}

export interface FuelEntry {
  id: string
  logDate: string // YYYY-MM-DD
  odometer: number | null
  litres: number | null
  total: number
  status?: string
}

export interface FuelStats {
  totalSpent: number
  totalLitres: number
  fills: number
  fillsMissingDetails: number // no litres or odometer yet
  kmTracked: number | null // first to last odometer reading
  litresPer100Km: number | null
  costPerKm: number | null
  averagePricePerLitre: number | null
}

const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * Totals and economy. Economy uses the "fill to fill" method: the fuel bought
 * at every fill after the first odometer reading, over the km between the first
 * and last readings. Entries without odometer are still counted as spending.
 */
export function fuelStats(entries: FuelEntry[]): FuelStats {
  const active = entries.filter(e => e.status !== 'dismissed')
  const totalSpent = r2(active.reduce((s, e) => s + e.total, 0))
  const withLitres = active.filter(e => e.litres !== null && e.litres > 0)
  const totalLitres = Math.round(withLitres.reduce((s, e) => s + (e.litres as number), 0) * 1000) / 1000
  const fillsMissingDetails = active.filter(e => e.litres === null || e.odometer === null).length

  const readings = active
    .filter(e => e.odometer !== null)
    .sort((a, b) => (a.odometer as number) - (b.odometer as number) || a.logDate.localeCompare(b.logDate))

  let kmTracked: number | null = null
  let litresPer100Km: number | null = null
  let costPerKm: number | null = null
  if (readings.length >= 2) {
    const first = readings[0]
    const last = readings[readings.length - 1]
    kmTracked = (last.odometer as number) - (first.odometer as number)
    if (kmTracked > 0) {
      // Fuel bought after the first reading, up to and including the last one.
      const between = active.filter(
        e => e.logDate > first.logDate && e.logDate <= last.logDate && e.id !== first.id,
      )
      const litres = between.reduce((s, e) => s + (e.litres ?? 0), 0)
      const cost = between.reduce((s, e) => s + e.total, 0)
      if (between.every(e => e.litres !== null) && litres > 0) {
        litresPer100Km = Math.round((litres / kmTracked) * 100 * 10) / 10
      }
      costPerKm = Math.round((cost / kmTracked) * 1000) / 1000
    }
  }

  const priced = withLitres.reduce((s, e) => s + e.total, 0)
  const averagePricePerLitre = totalLitres > 0 ? Math.round((priced / totalLitres) * 1000) / 1000 : null

  return {
    totalSpent,
    totalLitres,
    fills: active.length,
    fillsMissingDetails,
    kmTracked,
    litresPer100Km,
    costPerKm,
    averagePricePerLitre,
  }
}

/** GST included in a GST-inclusive Australian price. */
export function gstIncluded(total: number): number {
  return r2(total / 11)
}

/** Share of a cost that belongs to rideshare driving. */
export function businessShare(amount: number, businessUsePct: number | null): number {
  if (businessUsePct === null || !Number.isFinite(businessUsePct)) return 0
  return r2((amount * Math.min(100, Math.max(0, businessUsePct))) / 100)
}

export interface MatchCandidate {
  id: string
  date: string // YYYY-MM-DD
  amount: number // fuel log total (positive) or bank amount (negative)
}

/**
 * Find the entry for the same purchase: same amount to the cent, within
 * `days` days. Picks the closest date; ties go to the first candidate.
 */
export function findSamePurchase(
  target: { date: string; total: number },
  candidates: MatchCandidate[],
  days = 2,
): MatchCandidate | null {
  const t = Date.parse(`${target.date}T00:00:00Z`)
  let best: MatchCandidate | null = null
  let bestGap = Infinity
  for (const c of candidates) {
    if (Math.abs(Math.abs(c.amount) - Math.abs(target.total)) > 0.005) continue
    const gap = Math.abs(Date.parse(`${c.date}T00:00:00Z`) - t) / 86_400_000
    if (gap <= days && gap < bestGap) {
      best = c
      bestGap = gap
    }
  }
  return best
}
