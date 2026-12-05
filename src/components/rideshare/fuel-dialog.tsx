'use client'

import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Camera, FileText, X } from 'lucide-react'
import { toast } from 'sonner'
import { todayInAppTimeZone } from '@/lib/account-balance'
import { readReceiptValues, uploadReceipt } from './receipt-upload'

export interface FuelLog {
  id: string
  logDate: string
  odometer: number | null
  litres: string | null
  pricePerLitre: string | null
  total: string
  gst: string | null
  station: string | null
  fuelType: string | null
  receiptId: string | null
  source: 'manual' | 'bank'
  status: 'active' | 'dismissed'
  notes: string | null
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  log: FuelLog | null // null = new entry
  onSaved: () => void
}

const num = (s: string) => (s.trim() === '' ? null : Number(s))

export function FuelDialog({ open, onOpenChange, log, onSaved }: Props) {
  const fromBank = log?.source === 'bank'
  const [logDate, setLogDate] = useState(todayInAppTimeZone())
  const [odometer, setOdometer] = useState('')
  const [litres, setLitres] = useState('')
  const [pricePerLitre, setPricePerLitre] = useState('')
  const [total, setTotal] = useState('')
  const [station, setStation] = useState('')
  const [notes, setNotes] = useState('')
  const [receiptId, setReceiptId] = useState<string | null>(null)
  const [receiptName, setReceiptName] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [reading, setReading] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setLogDate(log?.logDate ?? todayInAppTimeZone())
    setOdometer(log?.odometer?.toString() ?? '')
    setLitres(log?.litres ? String(parseFloat(log.litres)) : '')
    setPricePerLitre(log?.pricePerLitre ? String(parseFloat(log.pricePerLitre)) : '')
    setTotal(log?.total ? parseFloat(log.total).toFixed(2) : '')
    setStation(log?.station ?? '')
    setNotes(log?.notes ?? '')
    setReceiptId(log?.receiptId ?? null)
    setReceiptName(log?.receiptId ? 'Receipt attached' : null)
  }, [open, log])

  // Fill the third value from the other two
  const l = num(litres)
  const p = num(pricePerLitre)
  const t = num(total)
  const computedTotal = !t && l && p ? (l * p).toFixed(2) : null
  const computedPrice = t && l && !p ? (t / l).toFixed(3) : null

  async function upload(file: File) {
    setUploading(true)
    try {
      const saved = await uploadReceipt(file)
      setReceiptId(saved.id)
      setReceiptName(saved.fileName)
      setUploading(false)

      // Fill empty fields from the receipt (needs a Gemini key in Settings)
      setReading(true)
      const { values, reason } = await readReceiptValues(saved.id)
      if (values) {
        if (!fromBank && values.date && values.date <= todayInAppTimeZone()) setLogDate(values.date)
        if (values.litres) setLitres(v => v || String(values.litres))
        if (values.pricePerLitre) setPricePerLitre(v => v || String(values.pricePerLitre))
        if (!fromBank && values.total) setTotal(v => v || values.total!.toFixed(2))
        if (values.merchant) setStation(v => v || values.merchant!)
        if (!values.isFuel) toast.warning('This does not look like a fuel receipt. Car costs go under Other car costs.')
        else toast.success('Receipt read. Check the values before saving.')
        if (fromBank && values.total && log && Math.abs(values.total - parseFloat(log.total)) > 0.01) {
          toast.warning(`The receipt total ${values.total.toFixed(2)} differs from the bank amount ${parseFloat(log.total).toFixed(2)}`)
        }
      } else if (reason) {
        toast.message(reason)
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Upload failed')
    } finally {
      setUploading(false)
      setReading(false)
    }
  }

  async function save() {
    const payload = {
      logDate,
      odometer: odometer === '' ? null : Math.round(Number(odometer)),
      litres: l,
      pricePerLitre: p,
      total: t ?? (computedTotal ? Number(computedTotal) : null),
      station: station || null,
      notes: notes || null,
      receiptId,
    }
    if (!payload.total && !(payload.litres && payload.pricePerLitre)) {
      toast.error('Enter the total paid, or litres and price per litre')
      return
    }
    setSaving(true)
    try {
      const res = await fetch(log ? `/api/rideshare/fuel/${log.id}` : '/api/rideshare/fuel', {
        method: log ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'Failed to save')
      toast.success(body.mergedWithBank ? 'Added to the matching purchase from your bank' : 'Fill-up saved')
      onOpenChange(false)
      onSaved()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to save')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{log ? 'Fill-up details' : 'Add fill-up'}</DialogTitle>
          <DialogDescription>
            {fromBank
              ? 'This purchase came from your bank import. Add the odometer, litres and receipt.'
              : 'If you paid by card, the purchase will be matched with your bank import automatically.'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 py-2">
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="f-date">Date</Label>
              <Input id="f-date" type="date" value={logDate} max={todayInAppTimeZone()} disabled={fromBank} onChange={e => setLogDate(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="f-odo">Odometer (km)</Label>
              <Input id="f-odo" type="number" inputMode="numeric" value={odometer} onChange={e => setOdometer(e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="f-litres">Litres</Label>
              <Input id="f-litres" type="number" inputMode="decimal" step="0.01" value={litres} onChange={e => setLitres(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="f-ppl">$ / litre</Label>
              <Input id="f-ppl" type="number" inputMode="decimal" step="0.001" value={pricePerLitre} placeholder={computedPrice ?? ''} onChange={e => setPricePerLitre(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="f-total">Total $</Label>
              <Input id="f-total" type="number" inputMode="decimal" step="0.01" value={total} placeholder={computedTotal ?? ''} disabled={fromBank} onChange={e => setTotal(e.target.value)} />
            </div>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="f-station">Station</Label>
            <Input id="f-station" value={station} onChange={e => setStation(e.target.value)} placeholder="e.g. BP Parramatta" />
          </div>

          <div className="grid gap-2">
            <Label>Receipt</Label>
            {receiptId ? (
              <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                <a href={`/api/rideshare/receipts/${receiptId}`} target="_blank" rel="noreferrer" className="flex items-center gap-2 underline-offset-2 hover:underline">
                  <FileText className="h-4 w-4" /> {receiptName ?? 'Receipt'}
                </a>
                <Button variant="ghost" size="icon" aria-label="Remove receipt" onClick={() => { setReceiptId(null); setReceiptName(null) }}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ) : (
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed px-3 py-4 text-sm text-muted-foreground hover:bg-muted/50">
                <Camera className="h-4 w-4" />
                {uploading ? 'Uploading…' : 'Take a photo or choose a file'}
                <input
                  type="file"
                  accept="image/*,application/pdf"
                  capture="environment"
                  className="hidden"
                  disabled={uploading}
                  onChange={e => {
                    const f = e.target.files?.[0]
                    if (f) void upload(f)
                    e.target.value = ''
                  }}
                />
              </label>
            )}
            {reading && <p className="text-xs text-muted-foreground">Reading the receipt…</p>}
            <p className="text-xs text-muted-foreground">
              Keep receipts for 5 years. For purchases over $82.50 you need the tax invoice to claim the GST back.
            </p>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="f-notes">Notes</Label>
            <Textarea id="f-notes" rows={2} value={notes} onChange={e => setNotes(e.target.value)} />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving || uploading || reading}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
