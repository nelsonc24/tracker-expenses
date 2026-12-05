'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Car, Fuel, Upload, Plus, Paperclip, Pencil, EyeOff, Eye, Trash2, Landmark, Info } from 'lucide-react'
import { toast } from 'sonner'
import { formatCurrency } from '@/lib/utils'
import { VehicleDialog, FUEL_TYPES, type Vehicle } from '@/components/rideshare/vehicle-dialog'
import { FuelDialog, type FuelLog } from '@/components/rideshare/fuel-dialog'

interface PeriodSummary {
  period: string
  grossFares: number
  serviceFee: number
  income: number
  fuel: number
  fuelBusiness: number
  profit: number
  trips: number
  profitPerTrip: number | null
  gstOnFares: number
  gstCredits: number
  gstEstimate: number
}

interface Summary {
  businessUsePct: number
  businessUsePctAssumed: boolean
  months: PeriodSummary[]
  total: PeriodSummary
  weeksImported: number
  lastWeek: string | null
}

interface FuelResponse {
  vehicle: Vehicle | null
  sync: { created: number; linked: number }
  logs: FuelLog[]
  stats: {
    totalSpent: number
    totalLitres: number
    fills: number
    fillsMissingDetails: number
    kmTracked: number | null
    litresPer100Km: number | null
    costPerKm: number | null
    averagePricePerLitre: number | null
    businessUsePct: number | null
    businessShare: number
    gstTotal: number
    missingReceipts: number
  }
}

function monthLabel(period: string) {
  const [y, m] = period.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-AU', { month: 'short', year: 'numeric', timeZone: 'UTC' })
}

function dayLabel(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' })
}

function Stat({ title, value, note, tone }: { title: string; value: string; note?: string; tone?: 'good' | 'bad' }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription>{title}</CardDescription>
        <CardTitle className={tone === 'good' ? 'text-green-600' : tone === 'bad' ? 'text-red-600' : ''}>{value}</CardTitle>
      </CardHeader>
      {note && <CardContent className="pt-0 text-xs text-muted-foreground">{note}</CardContent>}
    </Card>
  )
}

export default function RidesharePage() {
  const [summary, setSummary] = useState<Summary | null>(null)
  const [fuel, setFuel] = useState<FuelResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [vehicleOpen, setVehicleOpen] = useState(false)
  const [fuelOpen, setFuelOpen] = useState(false)
  const [editing, setEditing] = useState<FuelLog | null>(null)
  const [showDismissed, setShowDismissed] = useState(false)
  const [importing, setImporting] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try {
      const [s, f] = await Promise.all([fetch('/api/rideshare/summary'), fetch('/api/rideshare/fuel')])
      if (!s.ok || !f.ok) throw new Error('Failed to load')
      const fuelData: FuelResponse = await f.json()
      setSummary(await s.json())
      setFuel(fuelData)
      const { created, linked } = fuelData.sync
      if (created + linked > 0) {
        toast.success(`${created + linked} fuel purchase${created + linked === 1 ? '' : 's'} added from your bank transactions`)
      }
    } catch {
      toast.error('Could not load rideshare data')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function importStatements(files: FileList) {
    setImporting(true)
    try {
      const form = new FormData()
      for (const f of Array.from(files)) form.append('file', f)
      const res = await fetch('/api/rideshare/weeks', { method: 'POST', body: form })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || 'Import failed')
      const parts = [`${body.created} new week${body.created === 1 ? '' : 's'}`, `${body.updated} updated`]
      if (body.duplicatePagesSkipped) parts.push(`${body.duplicatePagesSkipped} repeated pages skipped`)
      toast.success(`Uber statements imported: ${parts.join(', ')}`)
      if (body.notReconciled.length) {
        toast.warning(`Check these weeks, the totals did not add up: ${body.notReconciled.join(', ')}`)
      }
      await load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Import failed')
    } finally {
      setImporting(false)
    }
  }

  async function setStatus(log: FuelLog, status: 'active' | 'dismissed') {
    const res = await fetch(`/api/rideshare/fuel/${log.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    })
    if (!res.ok) return toast.error('Failed to update')
    toast.success(status === 'dismissed' ? 'Marked as not fuel' : 'Restored')
    await load()
  }

  async function remove(log: FuelLog) {
    const res = await fetch(`/api/rideshare/fuel/${log.id}`, { method: 'DELETE' })
    if (!res.ok) return toast.error('Failed to delete')
    toast.success('Fill-up deleted')
    await load()
  }

  const vehicle = fuel?.vehicle ?? null
  const total = summary?.total
  const logs = (fuel?.logs ?? []).filter(l => showDismissed || l.status === 'active')
  const dismissedCount = (fuel?.logs ?? []).filter(l => l.status === 'dismissed').length

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold sm:text-3xl">Rideshare</h1>
          <p className="text-sm text-muted-foreground">Uber earnings against what driving costs you.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf"
            multiple
            className="hidden"
            onChange={e => {
              if (e.target.files?.length) void importStatements(e.target.files)
              e.target.value = ''
            }}
          />
          <Button variant="outline" onClick={() => fileInput.current?.click()} disabled={importing}>
            <Upload className="mr-2 h-4 w-4" /> {importing ? 'Reading statements…' : 'Import Uber statements'}
          </Button>
          <Button onClick={() => { setEditing(null); setFuelOpen(true) }} disabled={!vehicle}>
            <Plus className="mr-2 h-4 w-4" /> Add fill-up
          </Button>
        </div>
      </div>

      {!loading && !vehicle && (
        <Card className="border-dashed">
          <CardContent className="flex flex-col gap-3 py-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <Car className="mt-0.5 h-5 w-5 text-muted-foreground" />
              <div>
                <p className="font-medium">Set up your car first</p>
                <p className="text-sm text-muted-foreground">
                  Then fuel bought with your cards is picked up from your bank imports automatically.
                </p>
              </div>
            </div>
            <Button onClick={() => setVehicleOpen(true)}>Set up car</Button>
          </CardContent>
        </Card>
      )}

      {total && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Stat title="Uber income" value={formatCurrency(total.income)} note={`${total.trips} trips · ${summary?.weeksImported ?? 0} weeks imported`} />
          <Stat
            title="Fuel (Uber share)"
            value={formatCurrency(total.fuelBusiness)}
            note={summary?.businessUsePctAssumed ? '100% assumed until you set business use %' : `${summary?.businessUsePct}% of ${formatCurrency(total.fuel)}`}
          />
          <Stat
            title="Profit so far"
            value={formatCurrency(total.profit)}
            tone={total.profit >= 0 ? 'good' : 'bad'}
            note={total.profitPerTrip !== null ? `${formatCurrency(total.profitPerTrip)} per trip · fuel only, other car costs not yet included` : 'Fuel only, other car costs not yet included'}
          />
          <Stat
            title="GST to set aside (estimate)"
            value={formatCurrency(Math.max(0, total.gstEstimate))}
            note={`1/11 of fares ${formatCurrency(total.gstOnFares)} less credits ${formatCurrency(total.gstCredits)}. Confirm with your tax agent.`}
          />
        </div>
      )}

      {summary && summary.months.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Month by month</CardTitle>
            <CardDescription>Income is Uber earnings plus toll reimbursements. Costs are fuel (Uber share) for now.</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Month</TableHead>
                  <TableHead className="text-right">Fares</TableHead>
                  <TableHead className="text-right">Uber fee</TableHead>
                  <TableHead className="text-right">Income</TableHead>
                  <TableHead className="text-right">Fuel</TableHead>
                  <TableHead className="text-right">Profit</TableHead>
                  <TableHead className="text-right">Trips</TableHead>
                  <TableHead className="text-right">GST est.</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {summary.months.map(m => (
                  <TableRow key={m.period}>
                    <TableCell>{monthLabel(m.period)}</TableCell>
                    <TableCell className="text-right">{formatCurrency(m.grossFares)}</TableCell>
                    <TableCell className="text-right text-muted-foreground">-{formatCurrency(m.serviceFee)}</TableCell>
                    <TableCell className="text-right">{formatCurrency(m.income)}</TableCell>
                    <TableCell className="text-right text-muted-foreground">-{formatCurrency(m.fuelBusiness)}</TableCell>
                    <TableCell className={`text-right font-medium ${m.profit >= 0 ? 'text-green-600' : 'text-red-600'}`}>{formatCurrency(m.profit)}</TableCell>
                    <TableCell className="text-right">{m.trips}</TableCell>
                    <TableCell className="text-right">{formatCurrency(Math.max(0, m.gstEstimate))}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {vehicle && fuel && (
        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div>
              <CardTitle className="flex items-center gap-2"><Fuel className="h-5 w-5" /> Fuel log</CardTitle>
              <CardDescription>
                {vehicle.name}
                {vehicle.fuelType ? ` · ${FUEL_TYPES[vehicle.fuelType] ?? vehicle.fuelType}` : ''}
                {vehicle.startDate ? ` · since ${dayLabel(vehicle.startDate)}` : ''}
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setVehicleOpen(true)}>
              <Car className="mr-2 h-4 w-4" /> Car settings
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <div><p className="text-muted-foreground">Spent on fuel</p><p className="font-semibold">{formatCurrency(fuel.stats.totalSpent)}</p></div>
              <div><p className="text-muted-foreground">Fuel use</p><p className="font-semibold">{fuel.stats.litresPer100Km !== null ? `${fuel.stats.litresPer100Km} L/100 km` : '—'}</p></div>
              <div><p className="text-muted-foreground">Fuel cost per km</p><p className="font-semibold">{fuel.stats.costPerKm !== null ? `${(fuel.stats.costPerKm * 100).toFixed(1)} c/km` : '—'}</p></div>
              <div><p className="text-muted-foreground">GST in fuel</p><p className="font-semibold">{formatCurrency(fuel.stats.gstTotal)}</p></div>
            </div>

            {(fuel.stats.fillsMissingDetails > 0 || fuel.stats.missingReceipts > 0) && (
              <p className="flex items-start gap-2 rounded-md bg-muted/60 p-3 text-xs text-muted-foreground">
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
                {fuel.stats.fillsMissingDetails} fill-ups need the odometer and litres (for fuel use and cost per km), and{' '}
                {fuel.stats.missingReceipts} have no receipt. Tap a fill-up to add them.
              </p>
            )}

            {logs.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No fill-ups yet. Import your bank transactions or add one.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Station</TableHead>
                      <TableHead className="text-right">Litres</TableHead>
                      <TableHead className="text-right">$/L</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="text-right">Odometer</TableHead>
                      <TableHead />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {logs.map(log => (
                      <TableRow key={log.id} className={log.status === 'dismissed' ? 'opacity-50' : ''}>
                        <TableCell className="whitespace-nowrap">{dayLabel(log.logDate)}</TableCell>
                        <TableCell className="max-w-[220px]">
                          <div className="flex items-center gap-2">
                            <span className="truncate">{log.station ?? '—'}</span>
                            {log.source === 'bank' && (
                              <Badge variant="secondary" className="shrink-0 gap-1"><Landmark className="h-3 w-3" />Bank</Badge>
                            )}
                            {log.receiptId && (
                              <a href={`/api/rideshare/receipts/${log.receiptId}`} target="_blank" rel="noreferrer" aria-label="Open receipt">
                                <Paperclip className="h-4 w-4 text-muted-foreground" />
                              </a>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">{log.litres ? parseFloat(log.litres).toFixed(2) : '—'}</TableCell>
                        <TableCell className="text-right">{log.pricePerLitre ? `$${parseFloat(log.pricePerLitre).toFixed(3)}` : '—'}</TableCell>
                        <TableCell className="text-right font-medium">{formatCurrency(log.total)}</TableCell>
                        <TableCell className="text-right">{log.odometer?.toLocaleString('en-AU') ?? '—'}</TableCell>
                        <TableCell className="whitespace-nowrap text-right">
                          {log.status === 'active' ? (
                            <>
                              <Button variant="ghost" size="icon" aria-label="Edit" onClick={() => { setEditing(log); setFuelOpen(true) }}>
                                <Pencil className="h-4 w-4" />
                              </Button>
                              {log.source === 'bank' ? (
                                <Button variant="ghost" size="icon" aria-label="Not fuel" title="Not fuel" onClick={() => void setStatus(log, 'dismissed')}>
                                  <EyeOff className="h-4 w-4" />
                                </Button>
                              ) : (
                                <Button variant="ghost" size="icon" aria-label="Delete" onClick={() => void remove(log)}>
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              )}
                            </>
                          ) : (
                            <Button variant="ghost" size="icon" aria-label="Restore" title="Restore" onClick={() => void setStatus(log, 'active')}>
                              <Eye className="h-4 w-4" />
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
            {dismissedCount > 0 && (
              <Button variant="link" size="sm" className="px-0" onClick={() => setShowDismissed(v => !v)}>
                {showDismissed ? 'Hide' : 'Show'} {dismissedCount} purchase{dismissedCount === 1 ? '' : 's'} marked as not fuel
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      <VehicleDialog open={vehicleOpen} onOpenChange={setVehicleOpen} vehicle={vehicle} onSaved={() => void load()} />
      <FuelDialog open={fuelOpen} onOpenChange={setFuelOpen} log={editing} onSaved={() => void load()} />
    </div>
  )
}
