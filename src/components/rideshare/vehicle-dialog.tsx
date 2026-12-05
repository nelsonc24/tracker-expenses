'use client'

import { useEffect, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { toast } from 'sonner'

export interface Vehicle {
  id: string
  name: string
  rego: string | null
  fuelType: string | null
  startOdometer: number | null
  startDate: string | null
  businessUsePct: string | null
}

export const FUEL_TYPES: Record<string, string> = {
  unleaded_91: 'Unleaded 91',
  e10: 'E10',
  unleaded_95: 'Premium 95',
  unleaded_98: 'Premium 98',
  diesel: 'Diesel',
  lpg: 'LPG',
  hybrid: 'Hybrid',
}

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  vehicle: Vehicle | null
  onSaved: () => void
}

export function VehicleDialog({ open, onOpenChange, vehicle, onSaved }: Props) {
  const [name, setName] = useState('')
  const [rego, setRego] = useState('')
  const [fuelType, setFuelType] = useState('unleaded_91')
  const [startDate, setStartDate] = useState('')
  const [startOdometer, setStartOdometer] = useState('')
  const [businessUsePct, setBusinessUsePct] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setName(vehicle?.name ?? '')
    setRego(vehicle?.rego ?? '')
    setFuelType(vehicle?.fuelType ?? 'unleaded_91')
    setStartDate(vehicle?.startDate ?? '')
    setStartOdometer(vehicle?.startOdometer?.toString() ?? '')
    setBusinessUsePct(vehicle?.businessUsePct ? String(parseFloat(vehicle.businessUsePct)) : '')
  }, [open, vehicle])

  async function save() {
    if (!name.trim()) {
      toast.error('Give the car a name, e.g. "Nissan X-Trail"')
      return
    }
    const pct = businessUsePct === '' ? null : Number(businessUsePct)
    if (pct !== null && (Number.isNaN(pct) || pct < 0 || pct > 100)) {
      toast.error('Business use must be between 0 and 100%')
      return
    }
    setSaving(true)
    try {
      const res = await fetch('/api/rideshare/vehicle', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          rego: rego || null,
          fuelType,
          startDate: startDate || null,
          startOdometer: startOdometer === '' ? null : Math.round(Number(startOdometer)),
          businessUsePct: pct,
        }),
      })
      if (!res.ok) throw new Error((await res.json()).error || 'Failed to save')
      toast.success('Car saved')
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
      <DialogContent className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{vehicle ? 'Edit car' : 'Set up your car'}</DialogTitle>
          <DialogDescription>
            Fuel bought with your cards from the start date onwards is added to the fuel log automatically when you
            import your bank transactions.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <div className="grid gap-2">
            <Label htmlFor="v-name">Car</Label>
            <Input id="v-name" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Nissan X-Trail" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="v-rego">Rego (optional)</Label>
              <Input id="v-rego" value={rego} onChange={e => setRego(e.target.value.toUpperCase())} />
            </div>
            <div className="grid gap-2">
              <Label>Fuel</Label>
              <Select value={fuelType} onValueChange={setFuelType}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(FUEL_TYPES).map(([k, v]) => (
                    <SelectItem key={k} value={k}>{v}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="v-start">Started driving</Label>
              <Input id="v-start" type="date" value={startDate} onChange={e => setStartDate(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="v-odo">Odometer then (km)</Label>
              <Input id="v-odo" type="number" inputMode="numeric" value={startOdometer} onChange={e => setStartOdometer(e.target.value)} />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="v-pct">Business use % (from your logbook)</Label>
            <Input
              id="v-pct"
              type="number"
              inputMode="decimal"
              min={0}
              max={100}
              value={businessUsePct}
              onChange={e => setBusinessUsePct(e.target.value)}
              placeholder="Leave empty until you have a logbook"
            />
            <p className="text-xs text-muted-foreground">
              The share of all km that were driven for Uber. It splits shared costs like fuel between Uber and
              personal use. Until it is set, 100% is assumed in the profit figures.
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
