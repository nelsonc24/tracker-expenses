import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  MIN_DETECTION_CONFIDENCE,
  detectBankFormat,
  bankFormats,
  detectBankFormatFromText,
  formatHasHeaderRow,
  parseCSVLine,
  splitCsvLines,
  validateTransactionRow,
  withFormatAliases,
} from '@/lib/csv-processing'

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures', 'csv', name), 'utf8')

describe('detectBankFormatFromText', () => {
  test.each([
    ['commonwealth.csv', 'commonwealth'],
    ['westpac.csv', 'westpac'],
    ['anz.csv', 'anz'],
    ['nab.csv', 'nab'],
    ['ubank.csv', 'ubank'],
    ['latitude.csv', 'latitud'],
  ])('%s is detected as %s with high confidence', (file, expected) => {
    const result = detectBankFormatFromText(fixture(file))
    expect(result.format).toBe(expected)
    expect(result.confidence).toBeGreaterThanOrEqual(MIN_DETECTION_CONFIDENCE)
  })

  test('handles CRLF line endings', () => {
    const result = detectBankFormatFromText(fixture('ubank.csv').replace(/\n/g, '\r\n'))
    expect(result.format).toBe('ubank')
  })

  test('the generic Date,Description,Amount layout is low confidence', () => {
    const result = detectBankFormatFromText(fixture('creditcard.csv'))
    expect(result.format).toBe('creditcard')
    expect(result.confidence).toBeLessThan(MIN_DETECTION_CONFIDENCE)
  })

  test('unknown headers give no format', () => {
    expect(detectBankFormatFromText(fixture('unknown.csv'))).toEqual({ format: null, confidence: 0 })
  })

  test('empty input gives no format', () => {
    expect(detectBankFormatFromText('')).toEqual({ format: null, confidence: 0 })
  })
})

describe('detectBankFormat (headerless CommBank)', () => {
  const row = ['12/09/2025', '-508.02', 'Direct Debit', '+586.72']

  test('a single data row is detected with moderate-high confidence', () => {
    const result = detectBankFormat(row, [])
    expect(result.format).toBe('commonwealth')
    expect(result.confidence).toBeGreaterThanOrEqual(MIN_DETECTION_CONFIDENCE)
  })

  test('rows that break the shape lower the confidence', () => {
    const result = detectBankFormat(row, [['not a date', 'x', 'y']])
    expect(result.confidence).toBeLessThan(MIN_DETECTION_CONFIDENCE)
  })
})

describe('CommBank export with a header row', () => {
  const csv = [
    '"Transaction Date","Description","Amount","Balance"',
    '"06/12/2026","Coffee Shop","-6.18","25.58"',
    '"05/12/2026","Fast Transfer from Someone To PayID Phone","25","31.76"',
    '"05/12/2026","Supermarket","-0.5","6.76"',
  ].join('\n')

  test('is detected confidently, not mistaken for the header-less layout', () => {
    expect(detectBankFormatFromText(csv)).toEqual({ format: 'commbank', confidence: 0.97 })
  })

  test('rows map to date, description, amount and balance', () => {
    const format = bankFormats.commbank
    expect(formatHasHeaderRow(format)).toBe(true)
    const lines = splitCsvLines(csv)
    const headers = parseCSVLine(lines[0])
    const fields = parseCSVLine(lines[1])
    const row = Object.fromEntries(headers.map((h, i) => [h, fields[i]]))
    const tx = validateTransactionRow(withFormatAliases(row, format), format, 0)
    expect(tx.errors).toEqual([])
    expect(tx).toMatchObject({ date: '2026-12-06', description: 'Coffee Shop', amount: -6.18, balance: 25.58 })
  })
})
