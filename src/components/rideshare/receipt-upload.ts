// Upload a receipt photo/PDF (shrunk in the browser first) and optionally read it with AI.

const MAX_SIDE = 1600

/** Shrink a photo to JPEG so receipts stay small (~200–400 KB). iPhone HEIC converts where the browser can decode it. */
export async function compressImage(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob: Blob | null = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.75))
    const isHeic = /heic|heif/i.test(file.type)
    if (!blob || (!isHeic && blob.size >= file.size)) return file
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
  } catch {
    return file
  }
}

export async function uploadReceipt(file: File): Promise<{ id: string; fileName: string }> {
  const small = await compressImage(file)
  if (small.size > 5 * 1024 * 1024) throw new Error('Receipt must be 5 MB or smaller')
  const form = new FormData()
  form.append('file', small)
  const res = await fetch('/api/rideshare/receipts', { method: 'POST', body: form })
  const body = await res.json()
  if (!res.ok) throw new Error(body.error || 'Upload failed')
  return { id: body.id, fileName: file.name }
}

export interface ReceiptValues {
  isFuel: boolean
  date: string | null
  merchant: string | null
  total: number | null
  gst: number | null
  litres: number | null
  pricePerLitre: number | null
  fuelGrade: string | null
  taxInvoice: boolean
}

/** Read the receipt with AI. Returns null (with a reason) when that isn't available. */
export async function readReceiptValues(id: string): Promise<{ values: ReceiptValues | null; reason?: string }> {
  try {
    const res = await fetch(`/api/rideshare/receipts/${id}/extract`, { method: 'POST' })
    const body = await res.json()
    if (!res.ok || !body.available) return { values: null, reason: body.reason ?? body.error }
    return { values: body.values }
  } catch {
    return { values: null }
  }
}
