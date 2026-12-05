// Read a fuel or car-cost receipt with Gemini (the user's own key).

import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { generateObject } from 'ai'
import { z } from 'zod'
import type { GeminiConfig } from '@/lib/ingest/ai-pdf'

export const receiptSchema = z.object({
  isFuel: z.boolean().describe('True if the receipt is for fuel bought at a service station'),
  date: z.string().describe('Purchase date as YYYY-MM-DD (Australian receipts print day/month/year), or empty string'),
  merchant: z.string().describe('Business name and suburb, e.g. "BP Parramatta", or empty string'),
  total: z.number().describe('Total paid including GST; 0 if not printed'),
  gst: z.number().describe('GST amount printed on the receipt; 0 if not printed'),
  litres: z.number().describe('Litres of fuel; 0 if not a fuel receipt or not printed'),
  pricePerLitre: z.number().describe('Fuel price in dollars per litre, e.g. 1.959 (convert cents per litre to dollars); 0 if none'),
  fuelGrade: z.string().describe('Fuel grade, e.g. "Unleaded 91", "E10", "Premium 95", "Diesel", or empty string'),
  hasAbn: z.boolean().describe('True if the receipt shows the seller ABN (a tax invoice)'),
})

export type ReceiptFields = z.infer<typeof receiptSchema>

const PROMPT = `Read this Australian receipt. Copy numbers exactly as printed. Use 0 or an empty string for anything not shown. Do not guess.`

export async function readReceipt(config: GeminiConfig, file: { data: Uint8Array; mimeType: string }): Promise<ReceiptFields> {
  const google = createGoogleGenerativeAI({ apiKey: config.apiKey })
  const { object } = await generateObject({
    model: google(config.model),
    schema: receiptSchema,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: PROMPT },
          { type: 'file', data: file.data, mediaType: file.mimeType },
        ],
      },
    ],
  })
  return object
}

/** Turn the model's answer into form values, dropping zeros and implausible numbers. */
export function receiptToFormValues(r: ReceiptFields) {
  const pos = (n: number, max: number) => (Number.isFinite(n) && n > 0 && n <= max ? n : null)
  return {
    isFuel: r.isFuel,
    date: /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null,
    merchant: r.merchant.trim() || null,
    total: pos(r.total, 100_000),
    gst: pos(r.gst, 10_000),
    litres: r.isFuel ? pos(r.litres, 500) : null,
    pricePerLitre: r.isFuel ? pos(r.pricePerLitre, 10) : null,
    fuelGrade: r.fuelGrade.trim() || null,
    taxInvoice: r.hasAbn,
  }
}
