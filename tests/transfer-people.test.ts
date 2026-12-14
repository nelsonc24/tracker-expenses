import { describe, expect, test } from 'vitest'
import {
  PEOPLE_IN,
  PEOPLE_OUT,
  accountWords,
  classifyUnpaired,
  isReplaceableCategory,
  mentionsOtherOwnAccount,
  peopleCategoryFor,
} from '@/lib/transfers/people'

const accounts = [
  { id: 'cba', name: 'CommBank Everyday', institution: 'Commonwealth Bank' },
  { id: 'ubank', name: 'Bills Account', institution: 'UBank' },
  { id: 'lat', name: 'Latitude Mastercard', institution: 'Latitude Financial Services' },
]

describe('accountWords', () => {
  test('keeps bank names and nicknames, drops generic words', () => {
    expect(accountWords(accounts[0])).toEqual(['commbank', 'commonwealth'])
    expect(accountWords(accounts[1])).toEqual(['ubank'])
    expect(accountWords(accounts[2])).toEqual(['latitude'])
  })
})

describe('mentionsOtherOwnAccount', () => {
  test('a CommBank transfer naming UBank points at another own account', () => {
    expect(mentionsOtherOwnAccount('Transfer to Ubank Bills Account CommBank app', 'cba', accounts)).toBe(true)
  })
  test("the row's own bank name doesn't count", () => {
    expect(mentionsOtherOwnAccount('Transfer to John Smith CommBank app Rent', 'cba', accounts)).toBe(false)
  })
  test('whole words only', () => {
    expect(mentionsOtherOwnAccount('Transfer to Ubanking Pty', 'cba', accounts)).toBe(false)
  })
})

describe('classifyUnpaired', () => {
  test.each([
    ['Fast Transfer from Jane Doe To PayID Phone Food', 'cba', 'people'],
    ['Transfer to Jane Doe PayID Phone from CommBank app', 'cba', 'people'],
    ['Osko payment to J Smith', 'ubank', 'people'],
    ['Transfer to Ubank Bills Account CommBank app', 'cba', 'transfer'],
    ['Internal transfer', 'cba', 'transfer'],
  ])('%s -> %s', (description, accountId, verdict) => {
    expect(classifyUnpaired({ description, accountId }, accounts)).toBe(verdict)
  })

  test('rows not described as transfers are left alone', () => {
    expect(classifyUnpaired({ description: 'WOOLWORTHS METRO', accountId: 'cba' }, accounts)).toBeNull()
  })
})

describe('categories', () => {
  test('money out and in get their own categories', () => {
    expect(peopleCategoryFor(-20)).toBe(PEOPLE_OUT)
    expect(peopleCategoryFor(25)).toBe(PEOPLE_IN)
  })
  test('only empty or generic categories are replaced', () => {
    for (const name of [null, '', 'General', 'Other', 'Transfers', 'Transfer', PEOPLE_OUT]) expect(isReplaceableCategory(name)).toBe(true)
    for (const name of ['Rent', 'Groceries', 'Income']) expect(isReplaceableCategory(name)).toBe(false)
  })
})
