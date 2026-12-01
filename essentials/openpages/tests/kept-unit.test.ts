import { describe, expect, it } from 'vitest'
import { keep } from '../src/canvas/kept'

describe('keeping the editor props that did not change', () => {
  it('hands back the earlier objects for parts that are equal and new ones only where something changed', () => {
    const before = { pages: [{ id: 'a', title: 'Alpha' }, { id: 'b', title: 'Beta' }], head: { title: 'Plan', icon: null }, threads: [{ block: 'x', count: 1 }] }
    const after = { pages: [{ id: 'a', title: 'Alpha' }, { id: 'b', title: 'Beta' }], head: { title: 'Plan', icon: '📄' }, threads: [{ block: 'x', count: 1 }] }
    const kept = keep(before, after)
    expect(kept).toEqual(after)
    expect(kept).not.toBe(before)
    expect(kept.pages).toBe(before.pages)
    expect(kept.threads).toBe(before.threads)
    expect(kept.head).not.toBe(before.head)
  })

  it('hands back the earlier value whole when nothing changed', () => {
    const before = { pages: [{ id: 'a' }], locked: false, focus: null }
    expect(keep(before, { pages: [{ id: 'a' }], locked: false, focus: null })).toBe(before)
  })

  it('takes the new value where keys, lengths or kinds differ', () => {
    const before = { list: [1, 2], extra: 1 } as Record<string, unknown>
    const after = { list: [1, 2, 3] } as Record<string, unknown>
    const kept = keep(before, after)
    expect(kept).toEqual(after)
    expect('extra' in kept).toBe(false)
    expect(keep({ a: undefined }, { b: undefined })).toEqual({ b: undefined })
    expect(keep([1], { 0: 1 })).toEqual({ 0: 1 })
    expect(keep(null, { a: 1 })).toEqual({ a: 1 })
  })
})
