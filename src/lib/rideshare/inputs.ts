import { z } from 'zod'
import { isValidIsoDate } from '@/lib/account-balance'
import { CAR_COST_KINDS } from './car-costs'

const isoDate = z.string().refine(isValidIsoDate, 'Date must be YYYY-MM-DD')

export const carCostInputSchema = z.object({
  costDate: isoDate,
  kind: z.enum(Object.keys(CAR_COST_KINDS) as [keyof typeof CAR_COST_KINDS, ...(keyof typeof CAR_COST_KINDS)[]]),
  description: z.string().trim().max(200).nullish(),
  amount: z.number().positive().max(100_000),
  gst: z.number().min(0).max(10_000).nullish(),
  interest: z.number().min(0).max(100_000).nullish(),
  receiptId: z.string().uuid().nullish(),
  notes: z.string().max(500).nullish(),
})

export const shiftInputSchema = z
  .object({
    logDate: isoDate,
    startOdometer: z.number().int().min(0).max(2_000_000),
    endOdometer: z.number().int().min(0).max(2_000_000),
    businessKm: z.number().int().min(0).nullish(),
    purpose: z.string().trim().max(200).nullish(),
    notes: z.string().max(500).nullish(),
  })
  .refine(v => v.endOdometer >= v.startOdometer, { message: 'End odometer must be at least the start odometer' })
  .refine(v => v.businessKm === null || v.businessKm === undefined || v.businessKm <= v.endOdometer - v.startOdometer, {
    message: 'Business km cannot be more than the km driven',
  })
