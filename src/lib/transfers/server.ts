// Database side of transfer pairing: load the user's unpaired transactions,
// pair what is clear, and apply the user's decisions from the Transfers page.

import { randomUUID } from 'crypto'
import { and, eq, inArray, isNull, ne, or, notInArray, sql, type SQL } from 'drizzle-orm'
import { db } from '@/db'
import { accounts, categories, transactions } from '@/db/schema'
import { findTransferPairs, type PairableTx, type PairingResult } from './match'
import {
  MANAGED_CATEGORIES,
  PEOPLE_IN,
  PEOPLE_OUT,
  TRANSFERS,
  classifyUnpaired,
  isReplaceableCategory,
  peopleCategoryFor,
} from './people'

/** Decisions that take a transaction out of auto-pairing for good. */
export const DECIDED = ['external', 'untracked'] as const

const isoDate = (d: Date) => d.toISOString().slice(0, 10)

/** The user's categories by lower-case name, and which ones these rules may overwrite. */
interface CategoryCtx {
  userId: string
  byName: Map<string, string>
  replaceable: Set<string>
}

async function loadCategories(userId: string): Promise<CategoryCtx> {
  const rows = await db.select({ id: categories.id, name: categories.name }).from(categories).where(eq(categories.userId, userId))
  return {
    userId,
    byName: new Map(rows.map(r => [r.name.trim().toLowerCase(), r.id])),
    replaceable: new Set(rows.filter(r => isReplaceableCategory(r.name)).map(r => r.id)),
  }
}

/** Id of one of the categories these rules use, creating it the first time. */
async function ensureCategory(ctx: CategoryCtx, name: string): Promise<string> {
  const existing = ctx.byName.get(name.toLowerCase())
  if (existing) return existing
  const [row] = await db
    .insert(categories)
    .values({ userId: ctx.userId, name, ...MANAGED_CATEGORIES[name] })
    .returning({ id: categories.id })
  ctx.byName.set(name.toLowerCase(), row.id)
  ctx.replaceable.add(row.id)
  return row.id
}

/** Set the category to `targetId`, unless the user (or a rule) already chose a real one. */
function categoryUnlessChosen(ctx: CategoryCtx, targetId: string): SQL {
  const ids = [...ctx.replaceable]
  const inReplaceable = ids.length
    ? sql` OR ${transactions.categoryId} IN (${sql.join(ids.map(id => sql`${id}::uuid`), sql`, `)})`
    : sql``
  return sql`CASE WHEN ${transactions.categoryId} IS NULL${inReplaceable} THEN ${targetId}::uuid ELSE ${transactions.categoryId} END`
}

/** Put money in/out rows under the people categories (by sign), where their category is generic. */
async function setPeopleCategories(ctx: CategoryCtx, rows: { id: string; amount: number }[], extra: Partial<typeof transactions.$inferInsert>) {
  for (const name of [PEOPLE_OUT, PEOPLE_IN]) {
    const ids = rows.filter(r => peopleCategoryFor(r.amount) === name).map(r => r.id)
    if (ids.length === 0) continue
    const target = await ensureCategory(ctx, name)
    for (let i = 0; i < ids.length; i += 500) {
      await db
        .update(transactions)
        .set({ ...extra, categoryId: categoryUnlessChosen(ctx, target), updatedAt: new Date() })
        .where(and(eq(transactions.userId, ctx.userId), inArray(transactions.id, ids.slice(i, i + 500))))
    }
  }
}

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
async function setPair(userId: string, outId: string, inId: string, how: 'auto' | 'manual', ctx: CategoryCtx, transfersId: string) {
  const transferPairId = randomUUID()
  await db
    .update(transactions)
    .set({ transferPairId, isTransfer: true, transferMatch: how, categoryId: categoryUnlessChosen(ctx, transfersId), updatedAt: new Date() })
    // The null check keeps two imports running at once from pairing a leg twice
    .where(and(eq(transactions.userId, userId), inArray(transactions.id, [outId, inId]), isNull(transactions.transferPairId)))
  return transferPairId
}

export interface AutoPairOutcome {
  paired: number
  ambiguous: number
  /** Unpaired transfer-like rows now counted as money to/from people. */
  toPeople: number
}

/**
 * Pair every clear transfer between the user's own accounts, then count the
 * transfer-like rows that have no partner as money to/from people. Safe to run any time.
 */
export async function autoPairTransfers(userId: string): Promise<AutoPairOutcome> {
  const result: PairingResult = findTransferPairs(await loadPairable(userId))
  const ctx = await loadCategories(userId)
  if (result.pairs.length > 0) {
    const transfersId = await ensureCategory(ctx, TRANSFERS)
    // A few at a time: each pair is one small update
    for (let i = 0; i < result.pairs.length; i += 10) {
      await Promise.all(result.pairs.slice(i, i + 10).map(p => setPair(userId, p.outId, p.inId, 'auto', ctx, transfersId)))
    }
  }
  const toPeople = await moveUnpairedToPeople(ctx)
  return { paired: result.pairs.length, ambiguous: result.ambiguous.length, toPeople }
}

/**
 * Rows the importer flagged as transfers from their wording, with no partner and
 * no decision yet. Unless they point at another own account, they are payments
 * with other people: they count as spending/income again. They stay undecided,
 * so they still pair if the other side is imported later.
 */
async function moveUnpairedToPeople(ctx: CategoryCtx): Promise<number> {
  const flagged = await db
    .select({ id: transactions.id, accountId: transactions.accountId, amount: transactions.amount, description: transactions.description })
    .from(transactions)
    .where(and(
      eq(transactions.userId, ctx.userId),
      eq(transactions.isTransfer, true),
      isNull(transactions.transferPairId),
      isNull(transactions.transferMatch),
      ne(transactions.status, 'cancelled'),
    ))
  if (flagged.length === 0) return 0
  const own = await db
    .select({ id: accounts.id, name: accounts.name, institution: accounts.institution })
    .from(accounts)
    .where(eq(accounts.userId, ctx.userId))
  const people = flagged
    .filter(r => classifyUnpaired(r, own) === 'people')
    .map(r => ({ id: r.id, amount: parseFloat(r.amount) }))
  await setPeopleCategories(ctx, people, { isTransfer: false })
  return people.length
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
  const ctx = await loadCategories(userId)
  return setPair(userId, outId, inId, 'manual', ctx, await ensureCategory(ctx, TRANSFERS))
}

/**
 * Undo a pair. Both legs become ordinary money in/out and are never paired
 * automatically again; they can still be linked by hand.
 */
export async function unpairTransfer(userId: string, transferPairId: string) {
  const legs = await db
    .select({ id: transactions.id, amount: transactions.amount })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), eq(transactions.transferPairId, transferPairId)))
  if (legs.length === 0) throw new TransferActionError('Transfer not found')
  const ctx = await loadCategories(userId)
  await setPeopleCategories(
    ctx,
    legs.map(l => ({ id: l.id, amount: parseFloat(l.amount) })),
    { transferPairId: null, isTransfer: false, transferMatch: 'external' },
  )
  return legs.length
}

/**
 * Decide unpaired transactions:
 *  - 'external': money really left or arrived (a payment to or from someone else); counts as spending/income
 *  - 'untracked': a transfer to or from an own account that isn't in the app; stays out of spending/income
 */
export async function markTransactions(userId: string, ids: string[], as: (typeof DECIDED)[number]) {
  const rows = await db
    .select({ id: transactions.id, amount: transactions.amount })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), inArray(transactions.id, ids), isNull(transactions.transferPairId)))
  if (rows.length === 0) return 0
  const ctx = await loadCategories(userId)
  if (as === 'external') {
    await setPeopleCategories(ctx, rows.map(r => ({ id: r.id, amount: parseFloat(r.amount) })), { isTransfer: false, transferMatch: 'external' })
  } else {
    const transfersId = await ensureCategory(ctx, TRANSFERS)
    await db
      .update(transactions)
      .set({ isTransfer: true, transferMatch: 'untracked', categoryId: categoryUnlessChosen(ctx, transfersId), updatedAt: new Date() })
      .where(and(eq(transactions.userId, userId), inArray(transactions.id, rows.map(r => r.id))))
  }
  return rows.length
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
  /** Recent money to/from people that nobody has confirmed yet. */
  people: InboxTx[]
  counts: { paired: number; autoPaired: number; choose: number; unmatched: number; people: number }
}

export async function getTransferInbox(userId: string, autoPairedLimit = 50): Promise<TransferInbox> {
  const pairable = await loadPairable(userId)
  const { ambiguous } = findTransferPairs(pairable)
  const involved = new Set(ambiguous.flatMap(a => [a.txId, ...a.candidateIds]))

  const ctx = await loadCategories(userId)
  const peopleIds = [PEOPLE_OUT, PEOPLE_IN].map(n => ctx.byName.get(n.toLowerCase())).filter((id): id is string => !!id)
  const peopleWhere = and(
    eq(transactions.userId, userId),
    peopleIds.length ? inArray(transactions.categoryId, peopleIds) : sql`false`,
    isNull(transactions.transferPairId),
    isNull(transactions.transferMatch),
    ne(transactions.status, 'cancelled'),
  )

  const [details, unmatchedRows, pairedRows, counts, peopleRows, peopleCount] = await Promise.all([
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
    db.select(inboxColumns).from(transactions).innerJoin(accounts, eq(accounts.id, transactions.accountId))
      .where(peopleWhere)
      .orderBy(sql`${transactions.transactionDate} desc`)
      .limit(100),
    db.select({ n: sql<number>`count(*)` }).from(transactions).where(peopleWhere),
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
    people: peopleRows.map(toInbox),
    counts: {
      paired: Math.round(Number(counts[0]?.paired ?? 0) / 2),
      autoPaired: Math.round(Number(counts[0]?.autoPaired ?? 0) / 2),
      choose: choose.length,
      unmatched: unmatched.length,
      people: Number(peopleCount[0]?.n ?? 0),
    },
  }
}
