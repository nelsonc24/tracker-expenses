'use client'

import { useEffect, useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { BookOpen, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { todayInAppTimeZone } from '@/lib/account-balance'

export interface Shift {
  id: string
  logDate: string
  startOdometer: number
  endOdometer: number
  businessKm: number
  purpose: string
  notes: string | null
}

export interface LogbookSummary {
  firstDate: string | null
  lastDate: string | null
  days: number
  shifts: number
  businessKm: number
  totalKm: number | null
  businessUsePct: number | null
  meetsTwelveWeeks: boolean
  warnings: string[]
}

function dayLabel(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })
}

function ShiftDialog({ open, onOpenChange, lastEnd, onSaved }: { open: boolean; onOpenChange: (o: boolean) => void; lastEnd: number | null; onSaved: () => void }) {
  const [logDate, setLogDate] = useState(todayInAppTimeZone())
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [personal, setPersonal] = useState('')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setLogDate(todayInAppTimeZone())
    setStart(lastEnd !== null ? String(lastEnd) : '')
    setEnd('')
    setPersonal('')
    setNotes('')
  }, [open, lastEnd])

  const driven = start !== '' && end !== '' ? Number(end) - Number(start) : null
  const business = driven !== null ? driven - (Number(personal) || 0) : null

  async function save() {
    if (driven === null || driven < 0) return toast.error('Enter start and end odometer (end at least start)')
    if (business === null || business < 0) return toast.error('Personal km cannot be more than the km driven')
    setSaving(true)
    try {
      const res = await fetch('/api/rideshare/logbook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          logDate,
          startOdometer: Math.round(Number(start)),
          endOdometer: Math.round(Number(end)),
          businessKm: business,
          notes: notes || null,
        }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'Failed to save')
      toast.success('Shift logged')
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
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>Log a shift</DialogTitle>
          <DialogDescription>Odometer when you start driving for Uber and when you finish.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="s-date">Date</Label>
            <Input id="s-date" type="date" value={logDate} max={todayInAppTimeZone()} onChange={e => setLogDate(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="s-start">Start odometer</Label>
              <Input id="s-start" type="number" inputMode="numeric" value={start} onChange={e => setStart(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="s-end">End odometer</Label>
              <Input id="s-end" type="number" inputMode="numeric" value={end} onChange={e => setEnd(e.target.value)} />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="s-personal">Personal km during the shift (optional)</Label>
            <Input id="s-personal" type="number" inputMode="numeric" value={personal} onChange={e => setPersonal(e.target.value)} placeholder="e.g. a detour to the shops" />
          </div>
          {driven !== null && driven >= 0 && (
            <p className="text-sm">{driven} km driven, <strong>{Math.max(0, business ?? 0)} km for Uber</strong></p>
          )}
          <div className="grid gap-2">
            <Label htmlFor="s-notes">Notes</Label>
            <Input id="s-notes" value={notes} onChange={e => setNotes(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function LogbookCard({
  shifts,
  summary,
  currentPct,
  onChanged,
  onUsePct,
}: {
  shifts: Shift[]
  summary: LogbookSummary
  currentPct: number | null
  onChanged: () => void
  onUsePct: (pct: number) => void
}) {
  const [open, setOpen] = useState(false)
  const lastEnd = shifts.length ? Math.max(...shifts.map(s => s.endOdometer)) : null
  const weeks = Math.min(12, Math.floor(summary.days / 7))

  async function remove(id: string) {
    const res = await fetch(`/api/rideshare/logbook/${id}`, { method: 'DELETE' })
    if (!res.ok) return toast.error('Failed to delete')
    onChanged()
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle className="flex items-center gap-2"><BookOpen className="h-5 w-5" /> Logbook</CardTitle>
          <CardDescription>
            Backs up your business-use %. The ATO logbook method needs 12 continuous weeks; then it is valid for 5 years
            unless your driving changes.
          </CardDescription>
        </div>
        <Button size="sm" onClick={() => setOpen(true)}><Plus className="mr-2 h-4 w-4" /> Log shift</Button>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1">
          <div className="flex justify-between text-sm">
            <span>{weeks} of 12 weeks</span>
            <span className="text-muted-foreground">{summary.shifts} shifts</span>
          </div>
          <Progress value={(weeks / 12) * 100} />
        </div>

        <div className="grid grid-cols-3 gap-3 text-sm">
          <div><p className="text-muted-foreground">Uber km</p><p className="font-semibold">{summary.businessKm.toLocaleString('en-AU')}</p></div>
          <div><p className="text-muted-foreground">Total km</p><p className="font-semibold">{summary.totalKm?.toLocaleString('en-AU') ?? '—'}</p></div>
          <div><p className="text-muted-foreground">Business use</p><p className="font-semibold">{summary.businessUsePct !== null ? `${summary.businessUsePct}%` : '—'}</p></div>
        </div>

        {summary.businessUsePct !== null && summary.businessUsePct !== currentPct && (
          <div className="flex flex-col gap-2 rounded-md bg-muted/60 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <span>
              Your logbook shows {summary.businessUsePct}%{currentPct !== null ? ` (car settings say ${currentPct}%)` : ''}.
              {!summary.meetsTwelveWeeks && ' Keep logging until 12 weeks are covered.'}
            </span>
            <Button size="sm" variant="secondary" onClick={() => onUsePct(summary.businessUsePct as number)}>Use {summary.businessUsePct}%</Button>
          </div>
        )}
        {summary.warnings.map(w => <p key={w} className="text-xs text-red-600">{w}</p>)}
        <p className="text-xs text-muted-foreground">
          Total km is measured from all odometer readings in the period (shifts and fuel fill-ups), so log the odometer
          at fill-ups too. Km while logged in to the app usually count as business; trips before you log on may not.
          Check with your tax agent.
        </p>

        {shifts.length > 0 && (
          <div className="max-h-72 overflow-y-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead className="text-right">Start</TableHead>
                  <TableHead className="text-right">End</TableHead>
                  <TableHead className="text-right">Uber km</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {shifts.map(s => (
                  <TableRow key={s.id}>
                    <TableCell className="whitespace-nowrap">{dayLabel(s.logDate)}</TableCell>
                    <TableCell className="text-right">{s.startOdometer.toLocaleString('en-AU')}</TableCell>
                    <TableCell className="text-right">{s.endOdometer.toLocaleString('en-AU')}</TableCell>
                    <TableCell className="text-right">{s.businessKm}</TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="icon" aria-label="Delete shift" onClick={() => void remove(s.id)}><Trash2 className="h-4 w-4" /></Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
      <ShiftDialog open={open} onOpenChange={setOpen} lastEnd={lastEnd} onSaved={onChanged} />
    </Card>
  )
}
