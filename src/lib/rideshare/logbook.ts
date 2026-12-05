// Logbook maths for the ATO logbook method: business-use % is business km
// divided by all km driven over a continuous period of at least 12 weeks.

export interface ShiftLog {
  logDate: string
  startOdometer: number
  endOdometer: number
  businessKm: number
}

export interface OdometerReading {
  date: string
  odometer: number
}

export interface LogbookSummary {
  firstDate: string | null
  lastDate: string | null
  days: number // length of the period, inclusive
  shifts: number
  businessKm: number
  totalKm: number | null // from the lowest to the highest odometer reading in the period
  businessUsePct: number | null
  meetsTwelveWeeks: boolean
  warnings: string[]
}

const DAY = 86_400_000

export function summariseLogbook(shifts: ShiftLog[], otherReadings: OdometerReading[] = []): LogbookSummary {
  const warnings: string[] = []
  if (shifts.length === 0) {
    return { firstDate: null, lastDate: null, days: 0, shifts: 0, businessKm: 0, totalKm: null, businessUsePct: null, meetsTwelveWeeks: false, warnings }
  }

  const sorted = [...shifts].sort((a, b) => a.logDate.localeCompare(b.logDate) || a.startOdometer - b.startOdometer)
  const firstDate = sorted[0].logDate
  const lastDate = sorted[sorted.length - 1].logDate
  const days = Math.round((Date.parse(lastDate) - Date.parse(firstDate)) / DAY) + 1

  for (const s of sorted) {
    if (s.endOdometer < s.startOdometer) warnings.push(`${s.logDate}: end odometer is lower than start`)
    if (s.businessKm > s.endOdometer - s.startOdometer) warnings.push(`${s.logDate}: business km is more than the km driven`)
  }

  const readings = [
    ...sorted.flatMap(s => [s.startOdometer, s.endOdometer]),
    ...otherReadings.filter(r => r.date >= firstDate && r.date <= lastDate).map(r => r.odometer),
  ]
  const totalKm = Math.max(...readings) - Math.min(...readings)
  const businessKm = sorted.reduce((sum, s) => sum + s.businessKm, 0)

  let businessUsePct: number | null = null
  if (totalKm > 0) {
    businessUsePct = Math.min(100, Math.round((businessKm / totalKm) * 1000) / 10)
    if (businessKm > totalKm) warnings.push('Business km are more than the total km driven; check the odometer readings')
  }

  return {
    firstDate,
    lastDate,
    days,
    shifts: sorted.length,
    businessKm,
    totalKm,
    businessUsePct,
    meetsTwelveWeeks: days >= 84,
    warnings,
  }
}
