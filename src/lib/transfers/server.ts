// Database side of transfer pairing: load the user's unpaired transactions,
// pair what is clear, and apply the user's decisions from the Transfers page.

import { randomUUID } from 'crypto'
import { and, eq, inArray, isNull, ne, or, notInArray, sql } from 'drizzle-orm'
import { db } from '@/db'
import { accounts, transactions } from '@/db/schema'
import { findTransferPairs, type PairableTx, type PairingResult } from './match'

/** Decisions that take a transaction out of auto-pairing for good. */
export const DECIDED = ['external', 'untracked'] as const

const isoDate = (d: Date) => d.toISOString().slice(0, 10)

/** Unpaired, undecided, not-cancelled transactions of the user, ready for the matcher. */
export async function loadPairable(userId: string): Promise<PairableTx[]> {
  const rows = await db
    .select({
      id: transactions.id,
      accountId: transactions.accountId,
      amount: transactions.amount,
      date: transactions.transactionDate,
      description: transactions.description,
      isTransfer: transactions.isTransfer,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.userId, userId),
        isNull(transactions.transferPairId),
        ne(transactions.status, 'cancelled'),
        or(isNull(transactions.transferMatch), notInArray(transactions.transferMatch, [...DECIDED])),
      ),
    )
  return rows.map(r => ({ ...r, amount: parseFloat(r.amount), date: isoDate(r.date) }))
}

/** Link two transactions as the two legs of one transfer. */
async function setPair(userId: string, outId: string, inId: string, how: 'auto' | 'manual') {
  const transferPairId = randomUUID()
  await db
    .update(transactions)
    .set({ transferPairId, isTransfer: true, transferMatch: how, updatedAt: new Date() })
    // The null check keeps two imports running at once from pairing a leg twice
    .where(and(eq(transactions.userId, userId), inArray(transactions.id, [outId, inId]), isNull(transactions.transferPairId)))
  return transferPairId
}

export interface AutoPairOutcome {
  paired: number
  ambiguous: number
}

/** Pair every clear transfer between the user's own accounts. Safe to run any time. */
export async function autoPairTransfers(userId: string): Promise<AutoPairOutcome> {
  const result: PairingResult = findTransferPairs(await loadPairable(userId))
  // A few at a time: each pair is one small update
  for (let i = 0; i < result.pairs.length; i += 10) {
    await Promise.all(result.pairs.slice(i, i + 10).map(p => setPair(userId, p.outId, p.inId, 'auto')))
  }
  return { paired: result.pairs.length, ambiguous: result.ambiguous.length }
}

export class TransferActionError extends Error {}

/** The user picked the other leg of a transfer. */
export async function linkTransfer(userId: string, outId: string, inId: string) {
  const rows = await db
    .select({ id: transactions.id, accountId: transactions.accountId, amount: transactions.amount, transferPairId: transactions.transferPairId })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), inArray(transactions.id, [outId, inId])))
  const out = rows.find(r => r.id === outId)
  const inn = rows.find(r => r.id === inId)
  if (!out || !inn) throw new TransferActionError('Transaction not found')
  if (out.transferPairId || inn.transferPairId) throw new TransferActionError('One of these is already paired')
  if (out.accountId === inn.accountId) throw new TransferActionError('Both are in the same account')
  const a = parseFloat(out.amount)
  const b = parseFloat(inn.amount)
  if (!(a < 0 && b > 0)) throw new TransferActionError('Pick one payment out and one payment in')
  if (Math.round(Math.abs(a) * 100) !== Math.round(b * 100)) throw new TransferActionError('The amounts are different')
  return setPair(userId, outId, inId, 'manual')
}

/**
 * Undo a pair. Both legs become ordinary money in/out and are never paired
 * automatically again; they can still be linked by hand.
 */
export async function unpairTransfer(userId: string, transferPairId: string) {
  const updated = await db
    .update(transactions)
    .set({ transferPairId: null, isTransfer: false, transferMatch: 'external', updatedAt: new Date() })
    .where(and(eq(transactions.userId, userId), eq(transactions.transferPairId, transferPairId)))
    .returning({ id: transactions.id })
  if (updated.length === 0) throw new TransferActionError('Transfer not found')
  return updated.length
}

/**
 * Decide unpaired transactions:
 *  - 'external': money really left or arrived (a payment to or from someone else); counts as spending/income
 *  - 'untracked': a transfer to or from an own account that isn't in the app; stays out of spending/income
 */
export async function markTransactions(userId: string, ids: string[], as: (typeof DECIDED)[number]) {
  const updated = await db
    .update(transactions)
    .set({ isTransfer: as === 'untracked', transferMatch: as, updatedAt: new Date() })
    .where(and(eq(transactions.userId, userId), inArray(transactions.id, ids), isNull(transactions.transferPairId)))
    .returning({ id: transactions.id })
  return updated.length
}

/** When one leg is deleted, its partner goes back to undecided so it can be paired again. */
export async function releasePartner(userId: string, transferPairId: string, deletedId: string) {
  await db
    .update(transactions)
    .set({ transferPairId: null, transferMatch: null, updatedAt: new Date() })
    .where(and(eq(transactions.userId, userId), eq(transactions.transferPairId, transferPairId), ne(transactions.id, deletedId)))
}

export interface InboxTx {
  id: string
  accountId: string
  accountName: string
  amount: number
  date: string
  description: string
}

const inboxColumns = {
  id: transactions.id,
  accountId: transactions.accountId,
  accountName: accounts.name,
  amount: transactions.amount,
  date: transactions.transactionDate,
  description: transactions.description,
  transferPairId: transactions.transferPairId,
}

type InboxRow = { id: string; accountId: string; accountName: string; amount: string; date: Date; description: string; transferPairId: string | null }
const toInbox = (r: InboxRow): InboxTx => ({
  id: r.id,
  accountId: r.accountId,
  accountName: r.accountName,
  amount: parseFloat(r.amount),
  date: isoDate(r.date),
  description: r.description,
})

export interface TransferInbox {
  /** Several equally good partners: the user picks one. */
  choose: { tx: InboxTx; candidates: InboxTx[] }[]
  /** Looks like a transfer (from its text) but nothing matches in the user's accounts. */
  unmatched: InboxTx[]
  /** Recently paired automatically, for a quick check. */
  autoPaired: { pairId: string; out: InboxTx; in: InboxTx }[]
  counts: { paired: number; autoPaired: number; choose: number; unmatched: number }
}

export async function getTransferInbox(userId: string, autoPairedLimit = 50): Promise<TransferInbox> {
  const pairable = await loadPairable(userId)
  const { ambiguous } = findTransferPairs(pairable)
  const involved = new Set(ambiguous.flatMap(a => [a.txId, ...a.candidateIds]))

  const [details, unmatchedRows, pairedRows, counts] = await Promise.all([
    involved.size
      ? db.select(inboxColumns).from(transactions).innerJoin(accounts, eq(accounts.id, transactions.accountId))
          .where(and(eq(transactions.userId, userId), inArray(transactions.id, [...involved])))
      : Promise.resolve([]),
    db.select(inboxColumns).from(transactions).innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(and(
        eq(transactions.userId, userId),
        eq(transactions.isTransfer, true),
        isNull(transactions.transferPairId),
        isNull(transactions.transferMatch),
        ne(transactions.status, 'cancelled'),
      ))
      .orderBy(sql`${transactions.transactionDate} desc`),
    db.select(inboxColumns).from(transactions).innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(and(eq(transactions.userId, userId), eq(transactions.transferMatch, 'auto')))
      .orderBy(sql`${transactions.transactionDate} desc`)
      .limit(autoPairedLimit * 2),
    db.select({
      paired: sql<number>`count(*) filter (where ${transactions.transferPairId} is not null)`,
      autoPaired: sql<number>`count(*) filter (where ${transactions.transferMatch} = 'auto')`,
    }).from(transactions).where(eq(transactions.userId, userId)),
  ])

  const byId = new Map(details.map(d => [d.id, toInbox(d)]))
  const choose = ambiguous
    .map(a => ({ tx: byId.get(a.txId)!, candidates: a.candidateIds.map(id => byId.get(id)!).filter(Boolean) }))
    .filter(c => c.tx && c.candidates.length)
    .sort((a, b) => b.tx.date.localeCompare(a.tx.date))
  const inChoose = new Set(choose.flatMap(c => [c.tx.id, ...c.candidates.map(x => x.id)]))
  const unmatched = unmatchedRows.filter(r => !inChoose.has(r.id)).map(toInbox)

  // Group the auto-paired legs back into pairs (a pair can be cut by the limit: drop halves)
  const legs = new Map<string, InboxRow[]>()
  for (const r of pairedRows) if (r.transferPairId) legs.set(r.transferPairId, [...(legs.get(r.transferPairId) ?? []), r])
  const autoPaired = [...legs.entries()]
    .filter(([, l]) => l.length === 2)
    .map(([pairId, l]) => {
      const [a, b] = l.map(toInbox)
      return a.amount < 0 ? { pairId, out: a, in: b } : { pairId, out: b, in: a }
    })
    .slice(0, autoPairedLimit)

  return {
    choose,
    unmatched,
    autoPaired,
    counts: {
      paired: Math.round(Number(counts[0]?.paired ?? 0) / 2),
      autoPaired: Math.round(Number(counts[0]?.autoPaired ?? 0) / 2),
      choose: choose.length,
      unmatched: unmatched.length,
    },
  }
}
