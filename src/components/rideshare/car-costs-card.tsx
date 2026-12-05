'use client'

import { useEffect, useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Camera, Eye, EyeOff, FileText, Landmark, Paperclip, Pencil, Plus, Trash2, Wrench, X } from 'lucide-react'
import { toast } from 'sonner'
import { formatCurrency } from '@/lib/utils'
import { todayInAppTimeZone } from '@/lib/account-balance'
import { CAR_COST_KINDS, type CarCostKind } from '@/lib/rideshare/car-costs'
import { readReceiptValues, uploadReceipt } from './receipt-upload'

export interface CarCost {
  id: string
  costDate: string
  kind: CarCostKind
  description: string | null
  amount: string
  gst: string | null
  interest: string | null
  receiptId: string | null
  source: 'manual' | 'bank'
  status: 'active' | 'dismissed'
  notes: string | null
}

function dayLabel(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: '2-digit' })
}

function CostDialog({ open, onOpenChange, cost, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; cost: CarCost | null; onSaved: () => void }) {
  const fromBank = cost?.source === 'bank'
  const [costDate, setCostDate] = useState(todayInAppTimeZone())
  const [kind, setKind] = useState<CarCostKind>('service')
  const [description, setDescription] = useState('')
  const [amount, setAmount] = useState('')
  const [interest, setInterest] = useState('')
  const [notes, setNotes] = useState('')
  const [receiptId, setReceiptId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setCostDate(cost?.costDate ?? todayInAppTimeZone())
    setKind(cost?.kind ?? 'service')
    setDescription(cost?.description ?? '')
    setAmount(cost ? parseFloat(cost.amount).toFixed(2) : '')
    setInterest(cost?.interest ? parseFloat(cost.interest).toFixed(2) : '')
    setNotes(cost?.notes ?? '')
    setReceiptId(cost?.receiptId ?? null)
  }, [open, cost])

  async function upload(file: File) {
    setBusy(true)
    try {
      const saved = await uploadReceipt(file)
      setReceiptId(saved.id)
      const { values } = await readReceiptValues(saved.id)
      if (values) {
        if (!fromBank && values.total) setAmount(v => v || values.total!.toFixed(2))
        if (!fromBank && values.date && values.date <= todayInAppTimeZone()) setCostDate(values.date)
        if (values.merchant) setDescription(v => v || values.merchant!)
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Upload failed')
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    const amt = Number(amount)
    if (!(amt > 0)) return toast.error('Enter the amount paid')
    setBusy(true)
    try {
      const res = await fetch(cost ? `/api/rideshare/costs/${cost.id}` : '/api/rideshare/costs', {
        method: cost ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          costDate,
          kind,
          description: description || null,
          amount: amt,
          interest: kind === 'loan' && interest !== '' ? Number(interest) : null,
          receiptId,
          notes: notes || null,
        }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'Failed to save')
      toast.success('Car cost saved')
      onOpenChange(false)
      onSaved()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to save')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{cost ? 'Car cost' : 'Add car cost'}</DialogTitle>
          <DialogDescription>
            {fromBank ? 'From your bank import. You can change the type, add the receipt or, for the loan, the interest.' : 'Insurance, rego, servicing, tyres, tolls, parking and similar.'}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="c-date">Date</Label>
              <Input id="c-date" type="date" value={costDate} disabled={fromBank} max={todayInAppTimeZone()} onChange={e => setCostDate(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label>Type</Label>
              <Select value={kind} onValueChange={v => setKind(v as CarCostKind)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(CAR_COST_KINDS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="c-desc">Description</Label>
            <Input id="c-desc" value={description} onChange={e => setDescription(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="c-amount">Amount $</Label>
              <Input id="c-amount" type="number" inputMode="decimal" step="0.01" value={amount} disabled={fromBank} onChange={e => setAmount(e.target.value)} />
            </div>
            {kind === 'loan' && (
              <div className="grid gap-2">
                <Label htmlFor="c-interest">Interest in it $</Label>
                <Input id="c-interest" type="number" inputMode="decimal" step="0.01" value={interest} onChange={e => setInterest(e.target.value)} />
              </div>
            )}
          </div>
          {kind === 'loan' && (
            <p className="text-xs text-muted-foreground">
              Only the interest is a car cost; the rest pays off the car. Find it on your Nissan Financial Services statement.
            </p>
          )}
          <div className="grid gap-2">
            <Label>Receipt</Label>
            {receiptId ? (
              <div className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                <a href={`/api/rideshare/receipts/${receiptId}`} target="_blank" rel="noreferrer" className="flex items-center gap-2 hover:underline">
                  <FileText className="h-4 w-4" /> Receipt attached
                </a>
                <Button variant="ghost" size="icon" aria-label="Remove receipt" onClick={() => setReceiptId(null)}><X className="h-4 w-4" /></Button>
              </div>
            ) : (
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed px-3 py-4 text-sm text-muted-foreground hover:bg-muted/50">
                <Camera className="h-4 w-4" /> {busy ? 'Working…' : 'Take a photo or choose a file'}
                <input type="file" accept="image/*,application/pdf" capture="environment" className="hidden" disabled={busy}
                  onChange={e => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = '' }} />
              </label>
            )}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="c-notes">Notes</Label>
            <Input id="c-notes" value={notes} onChange={e => setNotes(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
          <Button onClick={save} disabled={busy}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function CarCostsCard({ costs, businessUsePct, onChanged }: { costs: CarCost[]; businessUsePct: number | null; onChanged: () => void }) {
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<CarCost | null>(null)
  const [showDismissed, setShowDismissed] = useState(false)

  const active = costs.filter(c => c.status === 'active')
  const shown = costs.filter(c => showDismissed || c.status === 'active')
  const dismissed = costs.length - active.length
  const countable = active.reduce((s, c) => s + (c.kind === 'loan' ? parseFloat(c.interest ?? '0') : parseFloat(c.amount)), 0)
  const loansWithoutInterest = active.filter(c => c.kind === 'loan' && c.interest === null).length

  async function act(cost: CarCost, method: 'PATCH' | 'DELETE', status?: 'active' | 'dismissed') {
    const res = await fetch(`/api/rideshare/costs/${cost.id}`, {
      method,
      headers: status ? { 'Content-Type': 'application/json' } : undefined,
      body: status ? JSON.stringify({ status }) : undefined,
    })
    if (!res.ok) return toast.error('Failed to update')
    onChanged()
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2"><Wrench className="h-5 w-5" /> Other car costs</CardTitle>
          <CardDescription>
            {formatCurrency(countable)} so far{businessUsePct !== null ? `, ${businessUsePct}% counted for Uber` : ''}. Picked up from your bank imports, or add them here.
          </CardDescription>
        </div>
        <Button size="sm" onClick={() => { setEditing(null); setOpen(true) }}><Plus className="mr-2 h-4 w-4" /> Add</Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {loansWithoutInterest > 0 && (
          <p className="rounded-md bg-muted/60 p-3 text-xs text-muted-foreground">
            {loansWithoutInterest} car loan repayment{loansWithoutInterest === 1 ? '' : 's'} without the interest amount. Only interest is a car cost, so they count as $0 until you add it.
          </p>
        )}
        {shown.length === 0 ? (
          <p className="py-4 text-center text-sm text-muted-foreground">No car costs yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map(c => (
                  <TableRow key={c.id} className={c.status === 'dismissed' ? 'opacity-50' : ''}>
                    <TableCell className="whitespace-nowrap">{dayLabel(c.costDate)}</TableCell>
                    <TableCell><Badge variant="outline">{CAR_COST_KINDS[c.kind] ?? c.kind}</Badge></TableCell>
                    <TableCell className="max-w-[220px]">
                      <div className="flex items-center gap-2">
                        <span className="truncate">{c.description ?? '—'}</span>
                        {c.source === 'bank' && <Landmark className="h-3 w-3 shrink-0 text-muted-foreground" aria-label="From bank" />}
                        {c.receiptId && (
                          <a href={`/api/rideshare/receipts/${c.receiptId}`} target="_blank" rel="noreferrer" aria-label="Open receipt"><Paperclip className="h-4 w-4 text-muted-foreground" /></a>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      {formatCurrency(c.amount)}
                      {c.kind === 'loan' && <div className="text-xs text-muted-foreground">interest {c.interest ? formatCurrency(c.interest) : '?'}</div>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right">
                      {c.status === 'active' ? (
                        <>
                          <Button variant="ghost" size="icon" aria-label="Edit" onClick={() => { setEditing(c); setOpen(true) }}><Pencil className="h-4 w-4" /></Button>
                          {c.source === 'bank' ? (
                            <Button variant="ghost" size="icon" aria-label="Not a car cost" title="Not a car cost" onClick={() => void act(c, 'PATCH', 'dismissed')}><EyeOff className="h-4 w-4" /></Button>
                          ) : (
                            <Button variant="ghost" size="icon" aria-label="Delete" onClick={() => void act(c, 'DELETE')}><Trash2 className="h-4 w-4" /></Button>
                          )}
                        </>
                      ) : (
                        <Button variant="ghost" size="icon" aria-label="Restore" title="Restore" onClick={() => void act(c, 'PATCH', 'active')}><Eye className="h-4 w-4" /></Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {dismissed > 0 && (
          <Button variant="link" size="sm" className="px-0" onClick={() => setShowDismissed(v => !v)}>
            {showDismissed ? 'Hide' : 'Show'} {dismissed} marked as not a car cost
          </Button>
        )}
      </CardContent>
      <CostDialog open={open} onOpenChange={setOpen} cost={editing} onSaved={onChanged} />
    </Card>
  )
}
