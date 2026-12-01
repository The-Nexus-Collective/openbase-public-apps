import { describe, expect, it } from 'vitest'
import type { DiffPart } from '../openbase.app'
import { changedBlocks } from '../server/versions'
import { partsOf } from '../server/translate'
import { aroundChanges, changesIn, decodeDiff, diffText, encodeDiff } from '../shared/diff'
import { matching, randomCover, randomEmoji, withTone } from '../src/canvas/pickers'
import { groupVersions } from '../src/pages/version-history'

const para = (id: string, words: string) => ({ id, type: 'paragraph', props: {}, content: [{ type: 'text', text: words, styles: {} }], children: [] })
const added = (parts: DiffPart[]) => parts.filter((p) => p.op === 'added').map((p) => p.text.trim())
const removed = (parts: DiffPart[]) => parts.filter((p) => p.op === 'removed').map((p) => p.text.trim())

describe('a diff of two texts', () => {
  it('finds the words added and removed, counts each change once and keeps only the text around them', () => {
    const parts = diffText('We meet on Monday at nine in the hall.', 'We meet on Tuesday at nine in the big hall.')
    expect(added(parts)).toEqual(['Tuesday', 'big'])
    expect(removed(parts)).toEqual(['Monday'])
    expect(changesIn(parts)).toBe(2)
    expect(parts.map((p) => p.text).join('').length).toBeGreaterThan(0)
    const long = `${'a '.repeat(200)}x${' b'.repeat(200)}`
    const around = aroundChanges(diffText(long, long.replace('x', 'y')), 10)
    expect(around[0]!.text.startsWith('…')).toBe(true)
    expect(around.at(-1)!.text.endsWith('…')).toBe(true)
    expect(diffText('same', 'same')).toEqual([{ op: 'same', text: 'same' }])
    expect(decodeDiff(encodeDiff(parts))).toEqual(parts)
    expect(encodeDiff(parts)).toContain('{+Tuesday+}')
  })

  it('outlines the blocks a version added or changed and counts the ones it removed', () => {
    const before = [para('a', 'one'), { ...para('b', 'two'), children: [para('c', 'three')] }]
    const after = [para('a', 'one'), { ...para('b', 'two!'), children: [] }, para('d', 'four')]
    expect(changedBlocks(before as never, after as never)).toEqual({ changed: ['b', 'd'], removed: 1 })
  })
})

describe('translating a page', () => {
  it('splits a long page at its paragraphs', () => {
    expect(partsOf('aaa\n\nbbb\n\nccc', 8)).toEqual(['aaa\n\nbbb', 'ccc'])
    expect(partsOf('one', 8)).toEqual(['one'])
  })
})

describe('the icon picker', () => {
  it('filters emoji by name and keyword, gives a skin tone to the ones that take it, and picks a random one', async () => {
    expect((await matching('rocket')).map((e) => e.emoji)).toContain('🚀')
    expect(await matching('   ')).toEqual([])
    expect(withTone('👋', 3)).toBe('👋🏽')
    expect(withTone('👋', 0)).toBe('👋')
    expect(await randomEmoji(() => 0)).not.toBe('')
    expect(randomCover(() => 0)).toBe('#e03e3e')
    expect(Array.isArray(randomCover(() => 0.99))).toBe(true)
  })
})

describe('versions grouped by time', () => {
  const v = (id: string, at: string, by: string, extra: { current?: boolean; name?: string | null } = {}) => ({ id, at, by, current: extra.current ?? false, name: extra.name ?? null })
  const versions = [
    v('v5', '2026-11-25T10:30:00Z', 'ann', { current: true }),
    v('v4', '2026-11-25T10:20:00Z', 'ann'),
    v('v3', '2026-11-25T10:19:30Z', 'bob'),
    v('v2', '2026-11-25T10:10:00Z', 'ann', { name: 'Draft' }),
    v('v1', '2026-11-25T09:00:00Z', 'bob'),
  ]

  it('keeps the current and named versions apart and folds the others within the window', () => {
    expect(groupVersions(versions, '1m').map((r) => [r.id, r.count])).toEqual([['v5', 1], ['v4', 2], ['v2', 1], ['v1', 1]])
    expect(groupVersions(versions, '15m').map((r) => [r.id, r.count, r.people])).toEqual([['v5', 1, ['ann']], ['v4', 2, ['ann', 'bob']], ['v2', 1, ['ann']], ['v1', 1, ['bob']]])
    expect(groupVersions(versions, '1h').map((r) => r.id)).toEqual(['v5', 'v4', 'v2', 'v1'])
    expect(groupVersions(versions, 'bookmarks').map((r) => r.id)).toEqual(['v5', 'v2'])
  })
})
