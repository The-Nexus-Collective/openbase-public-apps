import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { csvRows, parseCsv, UnknownCsvError } from '../../src/import/csv'

type Case = { name: string; includeArchived: boolean; input: string; expected: { error?: string; vaults?: unknown } }
const vectors = JSON.parse(readFileSync(fileURLToPath(new URL('../../desktop/vectors/csv.json', import.meta.url)), 'utf8')) as { format: string; cases: Case[] }
const reasons = { archived: 'skipArchived', tooLarge: 'skipTooLarge' }

it('reads quotes, a BOM, CRLF and cells over several lines', () => {
  expect(csvRows('﻿a,"b, c","say ""hi"""\r\n1,"two\r\nlines",\r\n"",x\n')).toEqual([['a', 'b, c', 'say "hi"'], ['1', 'two\r\nlines', ''], ['', 'x']])
})

it('parses the shared CSV vectors exactly as Vault for Mac', () => {
  expect(vectors.format).toBe('vault-csv-vectors-v1')
  for (const c of vectors.cases) {
    const bytes = new TextEncoder().encode(c.input)
    if (c.expected.error) {
      expect(() => parseCsv(bytes, { includeArchived: c.includeArchived, reasons }), c.name).toThrow(UnknownCsvError)
    } else {
      expect(parseCsv(bytes, { includeArchived: c.includeArchived, reasons }).vaults.map((v) => ({ ...v, items: v.items.map((i) => ({ source: i.source, content: i.content })) })), c.name).toEqual(c.expected.vaults)
    }
  }
})

it('zeroes the file bytes after reading them', () => {
  const bytes = new TextEncoder().encode('Title,Password\nA,Fake-Pass-1\n')
  parseCsv(bytes, { includeArchived: false, reasons })
  expect(bytes.every((b) => b === 0)).toBe(true)
})
