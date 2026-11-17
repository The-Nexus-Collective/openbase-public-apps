import { expect, it } from 'vitest'
import { MAX_BATCH, MAX_BATCH_CHARS, batches } from '../../src/batches'

const rows = (count: number, size: number) => Array.from({ length: count }, (_, i) => ({ id: i, payload: 'x'.repeat(size) }))

it('splits by item count', () => {
  const sizes = [...batches(rows(200, 10))].map((b) => b.length)
  expect(sizes).toEqual([MAX_BATCH, MAX_BATCH, 20])
})

it('splits by total payload characters', () => {
  const chunks = [...batches(rows(100, 10_000))]
  expect(chunks.every((b) => b.reduce((n, r) => n + r.payload.length, 0) <= MAX_BATCH_CHARS)).toBe(true)
  expect(chunks.map((b) => b.length)).toEqual([80, 20])
})

it('keeps order and drops nothing', () => {
  const input = rows(181, 5_000)
  expect([...batches(input)].flat()).toEqual(input)
})

it('encrypts lazily, one batch ahead at most', () => {
  let produced = 0
  function* source() { for (const row of rows(200, 10)) { produced++; yield row } }
  const it = batches(source())
  it.next()
  expect(produced).toBe(MAX_BATCH + 1)
})

it('yields nothing for no rows', () => {
  expect([...batches([])]).toEqual([])
})
