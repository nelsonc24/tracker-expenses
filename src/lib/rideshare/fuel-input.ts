import { z } from 'zod'
import { isValidIsoDate } from '@/lib/account-balance'
import { gstIncluded } from './fuel'

export const fuelInputSchema = z
  .object({
    logDate: z.string().refine(isValidIsoDate, 'Date must be YYYY-MM-DD'),
    odometer: z.number().int().min(0).max(2_000_000).nullish(),
    litres: z.number().positive().max(500).nullish(),
    pricePerLitre: z.number().positive().max(10).nullish(),
    total: z.number().positive().max(2000).nullish(),
    gst: z.number().min(0).max(500).nullish(),
    station: z.string().trim().max(120).nullish(),
    fuelType: z.string().max(30).nullish(),
    receiptId: z.string().uuid().nullish(),
    notes: z.string().max(500).nullish(),
  })
  .refine(v => v.total || (v.litres && v.pricePerLitre), {
    message: 'Enter the total paid, or litres and price per litre',
  })

export type FuelInput = z.infer<typeof fuelInputSchema>

/** Database values for a fuel entry; fills the total or price from the other fields. */
export function fuelValues(v: FuelInput) {
  const total = v.total ?? Math.round((v.litres as number) * (v.pricePerLitre as number) * 100) / 100
  const pricePerLitre =
    v.pricePerLitre ?? (v.litres ? Math.round((total / v.litres) * 1000) / 1000 : null)
  return {
    logDate: v.logDate,
    odometer: v.odometer ?? null,
    litres: v.litres ? v.litres.toFixed(3) : null,
    pricePerLitre: pricePerLitre ? pricePerLitre.toFixed(3) : null,
    total: total.toFixed(2),
    gst: (v.gst ?? gstIncluded(total)).toFixed(2),
    station: v.station ?? null,
    fuelType: v.fuelType ?? null,
    receiptId: v.receiptId ?? null,
    notes: v.notes ?? null,
  }
}
