'use client'

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { ArrowLeftRight, ArrowRight, Link2, RefreshCw, Unlink } from 'lucide-react'
import { toast } from 'sonner'
import { formatCurrency } from '@/lib/utils'
import type { InboxTx, TransferInbox } from '@/lib/transfers/server'

function dateLabel(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })
}

function TxLine({ tx }: { tx: InboxTx }) {
  return (
    <div className="min-w-0">
      <p className="truncate text-sm font-medium">{tx.description || '(no description)'}</p>
      <p className="text-xs text-muted-foreground">
        {tx.accountName} · {dateLabel(tx.date)}
      </p>
    </div>
  )
}

function Amount({ value }: { value: number }) {
  return <span className={`whitespace-nowrap text-sm font-semibold ${value < 0 ? 'text-red-600' : 'text-green-600'}`}>{formatCurrency(value)}</span>
}

async function post(body: unknown) {
  const res = await fetch('/api/transfers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || 'Something went wrong')
  return data
}

export default function TransfersPage() {
  const [inbox, setInbox] = useState<TransferInbox | null>(null)
  const [busy, setBusy] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())

  const load = useCallback(async () => {
    const res = await fetch('/api/transfers')
    if (!res.ok) return toast.error('Failed to load transfers')
    setInbox(await res.json())
    setSelected(new Set())
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function act(body: unknown, success: (data: Record<string, number>) => string) {
    setBusy(true)
    try {
      toast.success(success(await post(body)))
      await load()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Something went wrong')
    } finally {
      setBusy(false)
    }
  }

  const runNow = () =>
    act({ action: 'run' }, d =>
      d.paired ? `Paired ${d.paired} transfer${d.paired === 1 ? '' : 's'}` : 'No new transfers to pair',
    )

  const mark = (ids: string[], as: 'external' | 'untracked') =>
    act({ action: 'mark', ids, as }, d =>
      as === 'external'
        ? `${d.updated} counted as money in or out`
        : `${d.updated} kept as transfers to accounts not in the app`,
    )

  const unmatched = inbox?.unmatched ?? []
  const allSelected = unmatched.length > 0 && unmatched.every(t => selected.has(t.id))
  const toggle = (id: string) =>
    setSelected(s => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <div className="flex-1 space-y-6 p-4 pt-6 md:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-3xl font-bold tracking-tight"><ArrowLeftRight className="h-7 w-7" /> Transfers</h2>
          <p className="text-sm text-muted-foreground">
            Money moved between your own accounts is paired up so it doesn&apos;t count as spending or income.
          </p>
        </div>
        <Button onClick={runNow} disabled={busy}><RefreshCw className={`mr-2 h-4 w-4 ${busy ? 'animate-spin' : ''}`} /> Find pairs now</Button>
      </div>

      {inbox && (
        <div className="grid gap-4 sm:grid-cols-3">
          <Card><CardHeader className="pb-2"><CardDescription>Paired transfers</CardDescription><CardTitle className="text-2xl">{inbox.counts.paired}</CardTitle></CardHeader>
            <CardContent className="text-xs text-muted-foreground">{inbox.counts.autoPaired} found automatically</CardContent></Card>
          <Card><CardHeader className="pb-2"><CardDescription>Pick the match</CardDescription><CardTitle className="text-2xl">{inbox.counts.choose}</CardTitle></CardHeader>
            <CardContent className="text-xs text-muted-foreground">More than one account received the same amount</CardContent></Card>
          <Card><CardHeader className="pb-2"><CardDescription>No match found</CardDescription><CardTitle className="text-2xl">{inbox.counts.unmatched}</CardTitle></CardHeader>
            <CardContent className="text-xs text-muted-foreground">Marked as transfers, but no other leg in your accounts</CardContent></Card>
        </div>
      )}

      {inbox && inbox.choose.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Pick the match</CardTitle>
            <CardDescription>The same amount arrived in more than one account around that date. Choose where this money went.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {inbox.choose.map(c => (
              <div key={c.tx.id} className="rounded-md border p-3">
                <div className="flex items-center justify-between gap-3">
                  <TxLine tx={c.tx} />
                  <Amount value={c.tx.amount} />
                </div>
                <div className="mt-3 space-y-2 border-t pt-3">
                  {c.candidates.map(m => (
                    <div key={m.id} className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2">
                        <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                        <TxLine tx={m} />
                      </div>
                      <Button size="sm" variant="secondary" disabled={busy} onClick={() => void act({ action: 'link', outId: c.tx.id, inId: m.id }, () => 'Transfer paired')}>
                        <Link2 className="mr-1 h-4 w-4" /> This one
                      </Button>
                    </div>
                  ))}
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void mark([c.tx.id], 'external')}>None of these: it went to someone else</Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {inbox && unmatched.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>No match found</CardTitle>
            <CardDescription>
              These look like transfers from their description, but the other side isn&apos;t in any of your accounts, so they
              are left out of your spending and income. Payments to or from other people should count: mark those as money in
              or out. If one moved money to your own account that isn&apos;t in the app, keep it as a transfer. Importing that
              account&apos;s statement would pair them instead.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={allSelected}
                  onCheckedChange={v => setSelected(v ? new Set(unmatched.map(t => t.id)) : new Set())}
                />
                Select all
              </label>
              <Button size="sm" disabled={busy || selected.size === 0} onClick={() => void mark([...selected], 'external')}>
                Count as money in/out ({selected.size})
              </Button>
              <Button size="sm" variant="outline" disabled={busy || selected.size === 0} onClick={() => void mark([...selected], 'untracked')}>
                Keep as transfer ({selected.size})
              </Button>
            </div>
            <div className="max-h-[480px] space-y-1 overflow-y-auto">
              {unmatched.map(t => (
                <label key={t.id} className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-1.5 hover:bg-muted/50">
                  <Checkbox checked={selected.has(t.id)} onCheckedChange={() => toggle(t.id)} />
                  <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                    <TxLine tx={t} />
                    <Amount value={t.amount} />
                  </div>
                </label>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {inbox && inbox.autoPaired.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Paired automatically</CardTitle>
            <CardDescription>
              Same amount out of one account and into another within 3 days. If one is wrong, unpair it: both will count as
              money in and out again and won&apos;t be paired automatically.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {inbox.autoPaired.map(p => (
              <div key={p.pairId} className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <TxLine tx={p.out} />
                  <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <TxLine tx={p.in} />
                </div>
                <div className="flex items-center gap-3">
                  <Badge variant="secondary">{formatCurrency(Math.abs(p.out.amount))}</Badge>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act({ action: 'unpair', pairId: p.pairId }, () => 'Unpaired')}>
                    <Unlink className="mr-1 h-4 w-4" /> Unpair
                  </Button>
                </div>
              </div>
            ))}
            {inbox.counts.autoPaired > inbox.autoPaired.length && (
              <p className="text-xs text-muted-foreground">Showing the latest {inbox.autoPaired.length} of {inbox.counts.autoPaired}.</p>
            )}
          </CardContent>
        </Card>
      )}

      {inbox && inbox.choose.length === 0 && unmatched.length === 0 && inbox.autoPaired.length === 0 && (
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            Nothing to review. Transfers are paired automatically after every import; press &quot;Find pairs now&quot; to check
            transactions imported before this feature.
          </CardContent>
        </Card>
      )}
    </div>
  )
}
