import { describe, expect, test } from 'vitest'
import { findTransferPairs, looksLikeTransferText, type PairableTx } from '@/lib/transfers/match'
import { classifyCarCost } from '@/lib/rideshare/car-costs'

let n = 0
const tx = (accountId: string, amount: number, date: string, description = '', isTransfer = false): PairableTx => ({
  id: `t${++n}`, accountId, amount, date, description, isTransfer,
})

describe('findTransferPairs', () => {
  test('pairs money out of one account with the same amount into another, with no description', () => {
    const out = tx('ubank', -500, '2026-11-03')
    const inn = tx('cba', 500, '2026-11-04')
    const r = findTransferPairs([out, inn, tx('cba', -42.1, '2026-11-04', 'WOOLWORTHS')])
    expect(r.pairs).toEqual([{ outId: out.id, inId: inn.id, daysApart: 1 }])
    expect(r.ambiguous).toEqual([])
  })

  test('a credit card payment pairs the bank debit with the card credit', () => {
    const out = tx('ubank', -1200, '2026-11-10', 'Payment to Latitude')
    const inn = tx('latitude', 1200, '2026-11-12', 'PAYMENT - THANK YOU')
    expect(findTransferPairs([out, inn]).pairs).toHaveLength(1)
  })

  test('not paired: same account, same sign, different amount, or too far apart', () => {
    expect(findTransferPairs([tx('a', -100, '2026-11-01'), tx('a', 100, '2026-11-01')]).pairs).toEqual([])
    expect(findTransferPairs([tx('a', -100, '2026-11-01'), tx('b', -100, '2026-11-01')]).pairs).toEqual([])
    expect(findTransferPairs([tx('a', -100, '2026-11-01'), tx('b', 100.01, '2026-11-01')]).pairs).toEqual([])
    expect(findTransferPairs([tx('a', -100, '2026-11-01'), tx('b', 100, '2026-11-05')]).pairs).toEqual([])
  })

  test('the closer date wins when one candidate is clearly better', () => {
    const out = tx('a', -200, '2026-11-10')
    const near = tx('b', 200, '2026-11-10')
    const far = tx('c', 200, '2026-11-12')
    const r = findTransferPairs([out, near, far])
    expect(r.pairs).toEqual([{ outId: out.id, inId: near.id, daysApart: 0 }])
    expect(r.ambiguous).toEqual([])
  })

  test('two equally good candidates are left for the user', () => {
    const out = tx('a', -50, '2026-11-10')
    const b = tx('b', 50, '2026-11-11')
    const c = tx('c', 50, '2026-11-09')
    const r = findTransferPairs([out, b, c])
    expect(r.pairs).toEqual([])
    expect(r.ambiguous).toEqual([{ txId: out.id, candidateIds: expect.arrayContaining([b.id, c.id]) }])
  })

  test('a text hint breaks a tie', () => {
    const out = tx('a', -50, '2026-11-10')
    const b = tx('b', 50, '2026-11-11', 'Transfer from UBank')
    const c = tx('c', 50, '2026-11-09', 'Refund')
    expect(findTransferPairs([out, b, c]).pairs).toEqual([{ outId: out.id, inId: b.id, daysApart: 1 }])
  })

  test('weekly transfers of the same amount each pair with their own week', () => {
    const rows = [
      tx('a', -300, '2026-11-02'), tx('b', 300, '2026-11-03'),
      tx('a', -300, '2026-11-09'), tx('b', 300, '2026-11-09'),
      tx('a', -300, '2026-11-16'), tx('b', 300, '2026-11-17'),
    ]
    const r = findTransferPairs(rows)
    expect(r.pairs).toHaveLength(3)
    expect(r.pairs.every(p => Number(p.inId.slice(1)) === Number(p.outId.slice(1)) + 1)).toBe(true)
  })

  test('pairing one transfer resolves its neighbour', () => {
    // out1 could go to in1 (same day) or in2; out2 only to in2 once in1 is taken... both clear
    const out1 = tx('a', -80, '2026-11-10')
    const out2 = tx('a', -80, '2026-11-12')
    const in1 = tx('b', 80, '2026-11-10')
    const in2 = tx('b', 80, '2026-11-12')
    const r = findTransferPairs([out1, out2, in1, in2])
    expect(r.pairs).toEqual(expect.arrayContaining([
      { outId: out1.id, inId: in1.id, daysApart: 0 },
      { outId: out2.id, inId: in2.id, daysApart: 0 },
    ]))
  })

  test('two identical transfers on the same day stay ambiguous rather than guess', () => {
    const rows = [tx('a', -20, '2026-11-10'), tx('a', -20, '2026-11-10'), tx('b', 20, '2026-11-10'), tx('b', 20, '2026-11-10')]
    const r = findTransferPairs(rows)
    expect(r.pairs).toEqual([])
    expect(r.ambiguous).toHaveLength(2)
  })
})

describe('looksLikeTransferText', () => {
  test.each(['Transfer to savings', 'PAYMENT - THANK YOU', 'NetBank TFR', 'Osko to John'])('%s', d => {
    expect(looksLikeTransferText(d)).toBe(true)
  })
  test('ordinary purchases are not', () => {
    expect(looksLikeTransferText('WOOLWORTHS METRO')).toBe(false)
  })
})

describe('loan repayments stay a car cost when paired as a transfer', () => {
  test('loan kept, other costs dropped', () => {
    expect(classifyCarCost({ description: 'Direct Debit Nissan Financial', amount: -508, isTransfer: true })).toBe('loan')
    expect(classifyCarCost({ description: 'NRMA INSURANCE', amount: -100, isTransfer: true })).toBeNull()
  })
})
