'use client'

import { useEffect, useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Copy, Download, FileText } from 'lucide-react'
import { toast } from 'sonner'
import { formatCurrency } from '@/lib/utils'
import type { BasResult } from '@/lib/rideshare/bas'

interface BasResponse {
  quarters: BasResult[]
  businessUsePctAssumed?: boolean
  today?: string
}

function dueLabel(due: string) {
  return new Date(`${due}T12:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })
}

function asText(r: BasResult) {
  return [
    `BAS ${r.quarter.label} (simpler GST reporting, estimate)`,
    `G1 Total sales (incl. GST): ${r.g1.toFixed(0)}`,
    `1A GST on sales: ${r.label1A.toFixed(0)}`,
    `1B GST on purchases: ${r.label1B.toFixed(0)}`,
    `  Uber service fee GST: ${r.credits.uberServiceFee.toFixed(2)}`,
    `  Fuel GST (business ${r.businessUsePct}%): ${r.credits.fuel.toFixed(2)}`,
    `  Other car costs GST (business ${r.businessUsePct}%): ${r.credits.carCosts.toFixed(2)}`,
    `Net GST ${r.netGst >= 0 ? 'payable' : 'refund'}: ${Math.abs(r.netGst).toFixed(2)}`,
    `Not in G1, check with agent: quests/promotions ${r.otherIncome.promotions.toFixed(2)}, tips ${r.otherIncome.tips.toFixed(2)}, toll reimbursements ${r.otherIncome.tollReimbursements.toFixed(2)}`,
    `Due (lodging yourself): ${r.quarter.due}`,
  ].join('\n')
}

function asCsv(rows: BasResult[]) {
  const head = 'quarter,start,end,due,G1,1A,1B,net_gst,service_fee_gst,fuel_gst,car_costs_gst,business_use_pct,promotions,tips,toll_reimbursements,missing_tax_invoices'
  const lines = rows.map(r => [
    r.quarter.label, r.quarter.start, r.quarter.end, r.quarter.due, r.g1, r.label1A, r.label1B, r.netGst,
    r.credits.uberServiceFee, r.credits.fuel, r.credits.carCosts, r.businessUsePct,
    r.otherIncome.promotions, r.otherIncome.tips, r.otherIncome.tollReimbursements, r.missingTaxInvoices.length,
  ].join(','))
  return [head, ...lines].join('\n')
}

export function BasCard({ refreshKey }: { refreshKey: number }) {
  const [data, setData] = useState<BasResponse | null>(null)
  const [key, setKey] = useState<string>('')

  useEffect(() => {
    let cancelled = false
    fetch('/api/rideshare/bas')
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('Failed to load BAS'))))
      .then((d: BasResponse) => {
        if (cancelled) return
        setData(d)
        // Default to the most recent quarter that has already ended (the one to lodge next)
        const today = d.today ?? ''
        const ended = d.quarters.find(q => q.quarter.end < today)
        setKey(k => k || (ended ?? d.quarters[0])?.quarter.key || '')
      })
      .catch(() => !cancelled && setData({ quarters: [] }))
    return () => { cancelled = true }
  }, [refreshKey])

  if (!data || data.quarters.length === 0) return null
  const r = data.quarters.find(q => q.quarter.key === key) ?? data.quarters[0]
  const today = data.today ?? ''
  const status =
    r.quarter.end >= today ? { text: 'In progress', variant: 'secondary' as const }
      : r.quarter.due < today ? { text: 'Past due date', variant: 'destructive' as const }
        : { text: `Due ${dueLabel(r.quarter.due)}`, variant: 'default' as const }

  function copy() {
    void navigator.clipboard.writeText(asText(r)).then(() => toast.success('Copied'))
  }
  function download() {
    const blob = new Blob([asCsv(data!.quarters)], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'bas-quarters.csv'
    a.click()
    URL.revokeObjectURL(a.href)
  }

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2"><FileText className="h-5 w-5" /> BAS helper (GST)</CardTitle>
          <CardDescription>
            The figures to type into your quarterly Business Activity Statement once you are registered for GST.
            Estimates from your Uber statements and car costs: check them with your tax or BAS agent before lodging.
          </CardDescription>
        </div>
        <div className="flex gap-2">
          <Select value={r.quarter.key} onValueChange={setKey}>
            <SelectTrigger className="w-[150px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              {data.quarters.map(q => <SelectItem key={q.quarter.key} value={q.quarter.key}>{q.quarter.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button variant="outline" size="icon" aria-label="Copy figures" onClick={copy}><Copy className="h-4 w-4" /></Button>
          <Button variant="outline" size="icon" aria-label="Download CSV" onClick={download}><Download className="h-4 w-4" /></Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant={status.variant}>{status.text}</Badge>
          <span className="text-muted-foreground">{r.weeks} Uber weeks, {r.purchases} car purchases</span>
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <div className="rounded-md border p-3">
            <p className="text-xs text-muted-foreground">G1 Total sales</p>
            <p className="text-xl font-semibold">{formatCurrency(Math.round(r.g1))}</p>
            <p className="text-xs text-muted-foreground">Uber fares incl. GST</p>
          </div>
          <div className="rounded-md border p-3">
            <p className="text-xs text-muted-foreground">1A GST on sales</p>
            <p className="text-xl font-semibold">{formatCurrency(Math.round(r.label1A))}</p>
            <p className="text-xs text-muted-foreground">1/11 of G1</p>
          </div>
          <div className="rounded-md border p-3">
            <p className="text-xs text-muted-foreground">1B GST on purchases</p>
            <p className="text-xl font-semibold">{formatCurrency(Math.round(r.label1B))}</p>
            <p className="text-xs text-muted-foreground">Credits you claim</p>
          </div>
          <div className="rounded-md border bg-muted/50 p-3">
            <p className="text-xs text-muted-foreground">{r.netGst >= 0 ? 'You pay the ATO' : 'ATO refunds you'}</p>
            <p className="text-xl font-semibold">{formatCurrency(Math.abs(r.netGst))}</p>
            <p className="text-xs text-muted-foreground">1A minus 1B</p>
          </div>
        </div>

        <div className="grid gap-4 text-sm md:grid-cols-2">
          <div>
            <p className="mb-1 font-medium">What makes up 1B</p>
            <ul className="space-y-1 text-muted-foreground">
              <li className="flex justify-between"><span>GST in the Uber service fee</span><span>{formatCurrency(r.credits.uberServiceFee)}</span></li>
              <li className="flex justify-between"><span>Fuel GST × {r.businessUsePct}%</span><span>{formatCurrency(r.credits.fuel)}</span></li>
              <li className="flex justify-between"><span>Other car costs GST × {r.businessUsePct}%</span><span>{formatCurrency(r.credits.carCosts)}</span></li>
            </ul>
            {data.businessUsePctAssumed && (
              <p className="mt-1 text-xs text-amber-600">No business-use % set for your car, so 100% is assumed. Set it in car settings or from your logbook.</p>
            )}
          </div>
          <div>
            <p className="mb-1 font-medium">Not counted in G1: ask your agent</p>
            <ul className="space-y-1 text-muted-foreground">
              <li className="flex justify-between"><span>Quests and promotions</span><span>{formatCurrency(r.otherIncome.promotions)}</span></li>
              <li className="flex justify-between"><span>Tips</span><span>{formatCurrency(r.otherIncome.tips)}</span></li>
              <li className="flex justify-between"><span>Toll reimbursements</span><span>{formatCurrency(r.otherIncome.tollReimbursements)}</span></li>
            </ul>
          </div>
        </div>

        {r.missingTaxInvoices.length > 0 && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
            <p className="font-medium">{r.missingTaxInvoices.length} purchase{r.missingTaxInvoices.length === 1 ? '' : 's'} over $82.50 without a receipt</p>
            <p className="text-muted-foreground">You need a tax invoice to claim the GST on these. Attach the receipt in the fuel log or car costs.</p>
            <ul className="mt-1 space-y-0.5">
              {r.missingTaxInvoices.slice(0, 8).map((p, i) => (
                <li key={`${p.date}-${i}`} className="flex justify-between gap-2">
                  <span className="truncate">{p.date} {p.description ?? ''}</span><span>{formatCurrency(p.amount)}</span>
                </li>
              ))}
              {r.missingTaxInvoices.length > 8 && <li className="text-muted-foreground">and {r.missingTaxInvoices.length - 8} more</li>}
            </ul>
          </div>
        )}

        <p className="text-xs text-muted-foreground">
          Assumes cash accounting and the simpler BAS (only G1, 1A and 1B). Lodge by the due date shown, or later if you use a
          registered agent. Uber&apos;s yearly tax summary also lists the GST on your fares, so compare it with these figures. If
          you have PAYG instalments, they go on the same form.
        </p>
      </CardContent>
    </Card>
  )
}
