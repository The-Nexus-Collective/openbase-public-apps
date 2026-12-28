import { describe, expect, it } from 'vitest'
import { serializeEnvelope } from '../shared/blocks/envelope'
import type { Block } from '../shared/blocks/types'
import { guardStore } from '../src/canvas/guard'

const cell = (text: string) => ({ type: 'tableCell' as const, content: [{ type: 'text' as const, text, styles: {} }], props: {} })
const table = (rows: number, cols: number): Block => ({
  id: 't1',
  type: 'table',
  props: {},
  content: { type: 'tableContent', rows: Array.from({ length: rows }, (_, r) => ({ cells: Array.from({ length: cols }, (_, c) => cell(`${r}.${c}`)) })) },
  children: [],
})
const bytes = (blocks: Block[]) => new TextEncoder().encode(serializeEnvelope({ v: 1, blocks, provenance: {} }))

function guarded(answers: boolean[] = []) {
  const seen = { saves: 0, large: [] as boolean[], refused: 0 }
  const store = guardStore({
    save: async () => {
      seen.saves += 1
      return answers.shift() ?? true
    },
    large: (large) => void seen.large.push(large),
    refused: () => {
      seen.refused += 1
    },
  })
  return { seen, store }
}

describe('saving what the editor holds', () => {
  it('stores nothing a content file cannot hold, says so once, and stores again once it fits', async () => {
    const { seen, store } = guarded()
    for (const [rows, cols] of [[20_001, 3], [5, 101]] as const) expect(await store(bytes([table(rows, cols)]))).toBe(false)
    let nested: Block = { id: 'n41', type: 'bulletListItem', props: {}, content: [], children: [] }
    for (let i = 40; i >= 0; i--) nested = { id: `n${i}`, type: 'bulletListItem', props: {}, content: [], children: [nested] }
    expect(await store(bytes([nested]))).toBe(false)
    expect(seen).toEqual({ saves: 0, large: [true], refused: 0 })
    expect(await store(bytes([table(20_000, 3)]))).toBe(true)
    expect(seen).toEqual({ saves: 1, large: [true, false], refused: 0 })
  })

  it('tells once when saves keep being refused, and again only after one went through', async () => {
    const { seen, store } = guarded([false, false, false, true, false, false])
    const page = bytes([table(1, 1)])
    for (let i = 0; i < 3; i++) expect(await store(page)).toBe(false)
    expect(seen.refused).toBe(1)
    expect(await store(page)).toBe(true)
    await store(page)
    expect(seen.refused).toBe(1)
    await store(page)
    expect(seen.refused).toBe(2)
  })
})
