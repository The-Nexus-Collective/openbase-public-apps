import { expect, test, vi } from 'vitest'
import { boundedDeleted, boundedHistory, historyTruncation } from '../../src/recovery-limits'

test.each([499, 500, 501])('recently deleted distinguishes a complete list from truncated results at %i items', async (size) => {
  const rows = Array.from({ length: size }, (_, i) => ({ id: i }))
  const list = vi.fn(async (limit: number, offset: number) => rows.slice(offset, offset + limit))
  const result = await boundedDeleted(list)
  expect(result.items).toHaveLength(Math.min(500, size))
  expect(result.hasMore).toBe(size > 500)
  expect(list.mock.calls).toEqual(size < 500 ? [[500, 0]] : [[500, 0], [1, 500]])
})

test('history distinguishes the display limit from an incomplete underlying scan', () => {
  const versions = Array.from({ length: 101 }, (_, index) => ({ version: index + 1 }))
  const exact = boundedHistory(100, versions.slice(0, 100))
  expect(exact.truncation).toBeNull()
  const capped = boundedHistory(101, versions)
  expect(capped.versions.map(row => row.version)).toEqual(Array.from({ length: 100 }, (_, index) => 101 - index))
  expect(capped.truncation).toBe('display')
  expect(boundedHistory(500, versions.slice(0, 17)).truncation).toBe('scan')
})

test('older servers without the flag still disclose ambiguous or stale history', () => {
  const legacy = Array.from({ length: 100 }, (_, index) => ({ version: 400 - index }))
  expect(historyTruncation(undefined, legacy, 401)).toBe('scan')
  expect(historyTruncation(undefined, legacy, 400)).toBe('display')
  expect(historyTruncation(null, legacy, 400)).toBeNull()
  expect(historyTruncation('scan', [], 22)).toBe('scan')
})
