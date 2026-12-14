// Money to and from other people.
//
// Banks describe a payment to a friend and a transfer to your own account the
// same way ("Transfer to ...", "Fast Transfer from ...", PayID, Osko), so the
// description alone can't tell them apart. After auto-pairing:
//   - paired                                  -> a transfer between own accounts
//   - unpaired, mentions another own account  -> still a transfer, waiting for
//                                                that account's statement
//   - any other unpaired transfer-like row    -> money to/from people: counts as
//     spending or income under its own category, so it doesn't distort others
// Such rows stay undecided, so they still pair if the other leg is imported later.

import { isTransferTransaction } from '@/lib/csv-processing'

export const PEOPLE_OUT = 'Payments to people'
export const PEOPLE_IN = 'Money from people'
export const TRANSFERS = 'Transfers'

export const MANAGED_CATEGORIES: Record<string, { color: string; icon: string }> = {
  [PEOPLE_OUT]: { color: '#f97316', icon: 'users' },
  [PEOPLE_IN]: { color: '#14b8a6', icon: 'hand-coins' },
  [TRANSFERS]: { color: '#64748b', icon: 'arrow-left-right' },
}

export const peopleCategoryFor = (amount: number) => (amount < 0 ? PEOPLE_OUT : PEOPLE_IN)

/** Categories that only say "we don't know" or "it moved money", which these rules may replace. */
const REPLACEABLE = new Set(['', 'general', 'uncategorized', 'uncategorised', 'other', 'transfer', 'transfers', PEOPLE_OUT.toLowerCase(), PEOPLE_IN.toLowerCase()])
export const isReplaceableCategory = (name: string | null | undefined) => REPLACEABLE.has((name ?? '').trim().toLowerCase())

/** Wording that only fits moving money between your own accounts. */
const OWN_ACCOUNT_TEXT = /internal transfer|own account|between (my )?accounts|to my (savings|account)/i

// Words in account names that say nothing about which bank or account it is
const STOPWORDS = new Set([
  'the', 'and', 'bank', 'account', 'acc', 'acct', 'card', 'credit', 'debit', 'savings', 'saver', 'everyday', 'spend',
  'main', 'transaction', 'cheque', 'checking', 'loan', 'personal', 'joint', 'bills', 'mastercard', 'visa', 'financial',
  'services', 'limited', 'ltd', 'australia', 'my', 'new', 'old', 'transfer', 'payment', 'pay', 'app',
])

export interface OwnAccount {
  id: string
  name: string
  institution: string | null
}

/** Distinctive words (bank names, nicknames) of each account, e.g. "ubank", "latitude". */
export function accountWords(account: OwnAccount): string[] {
  const words = `${account.name} ${account.institution ?? ''}`.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? []
  return [...new Set(words.filter(w => !STOPWORDS.has(w)))]
}

/**
 * Does the description point at one of the user's OTHER accounts? Words of the
 * row's own account are ignored ("CommBank app" on a CommBank row says nothing).
 */
export function mentionsOtherOwnAccount(description: string, rowAccountId: string, accounts: OwnAccount[]): boolean {
  const own = new Set(accounts.filter(a => a.id === rowAccountId).flatMap(accountWords))
  const text = ` ${description.toLowerCase().replace(/[^a-z0-9]+/g, ' ')} `
  return accounts
    .filter(a => a.id !== rowAccountId)
    .flatMap(accountWords)
    .some(w => !own.has(w) && text.includes(` ${w} `))
}

export type UnpairedVerdict = 'people' | 'transfer'

/**
 * What an unpaired row flagged as a transfer most likely is. Only rows whose
 * description looks like a transfer are converted; anything flagged some other
 * way (by hand) is left alone.
 */
export function classifyUnpaired(row: { description: string; accountId: string }, accounts: OwnAccount[]): UnpairedVerdict | null {
  if (!isTransferTransaction(row.description)) return null
  if (OWN_ACCOUNT_TEXT.test(row.description)) return 'transfer'
  if (mentionsOtherOwnAccount(row.description, row.accountId, accounts)) return 'transfer'
  return 'people'
}
