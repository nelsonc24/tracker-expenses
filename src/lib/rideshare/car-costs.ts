// Car costs other than fuel, recognised in bank transactions.
// Order matters: the first matching rule wins.

import { isFuelPurchase } from './fuel'

export const CAR_COST_KINDS = {
  insurance: 'Insurance',
  rego: 'Rego & CTP',
  service: 'Servicing & repairs',
  tyres: 'Tyres',
  tolls: 'Tolls',
  parking: 'Parking',
  carwash: 'Car wash',
  loan: 'Car loan',
  other: 'Other',
} as const

export type CarCostKind = keyof typeof CAR_COST_KINDS

const RULES: [CarCostKind, RegExp][] = [
  ['loan', /nissan financial|nissan finance/],
  ['tolls', /\blinkt\b|e-?toll|transurban|roam express|\bgo ?via\b|westlinkm7|\bm7 motorway|toll ?(top ?up|account|notice)/],
  ['rego', /service nsw.*(rego|registration)|\b(rms|transport for nsw|tfnsw)\b.*(rego|registration)|vicroads.*registration|\bcar rego\b|vehicle registration|\bctp\b|green slip/],
  ['insurance', /\b(nrma|aami|budget direct|youi|allianz|qbe|gio|suncorp|racv|racq|bingle|huddle|rideshare insurance)\b|car insurance|motor insurance/],
  ['tyres', /bob jane|beaurepaires|tyrepower|jax tyres|kmart tyre|tyre(s)? (shop|centre|center)|\btyres?\b/],
  ['service', /ultra ?tune|\bmidas\b|\bmycar\b|repco|supercheap auto|autobarn|mechanic|auto ?(electric|repairs?)|car service|nissan service|smash repair|panel beat|windscreen|o'?brien glass/],
  ['carwash', /car ?wash|hand wash|auto wash/],
  ['parking', /parking|easypark|wilson park|secure park|cellopark|paystay|care park/],
]

/** Kind of car cost for a spending transaction, or null if it is not one. Fuel is handled separately. */
export function classifyCarCost(tx: {
  description: string
  merchant?: string | null
  amount: number | string
  isTransfer?: boolean | null
}): CarCostKind | null {
  if (Number(tx.amount) >= 0) return null
  if (isFuelPurchase(tx)) return null
  const text = `${tx.description} ${tx.merchant ?? ''}`.toLowerCase()
  if (/\buber\b|refund/.test(text)) return null
  for (const [kind, re] of RULES) {
    if (!re.test(text)) continue
    // A loan repayment paired with the loan account is a transfer, but its interest is still a car cost
    if (tx.isTransfer && kind !== 'loan') return null
    return kind
  }
  return null
}

/** The part of a cost that counts: loan repayments count only their interest. */
export function countableAmount(cost: { kind: string; amount: number; interest: number | null }): number {
  if (cost.kind === 'loan') return cost.interest ?? 0
  return cost.amount
}
