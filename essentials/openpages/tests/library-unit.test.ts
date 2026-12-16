import { describe, expect, it } from 'vitest'
import { linkedPages } from '../server/library'
import { byTitle, groupHits, hitDate, ofType, privatePages, sharedPages, sinceOf, sortPages } from '../src/library'

const now = new Date('2026-11-25T15:00:00.000Z')
const at = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString()

describe('library lists', () => {
  it('groups search hits by how recently their page changed, newest group first, leaving out empty groups', () => {
    const hits = [{ id: 'old', updatedAt: at(90) }, { id: 'now', updatedAt: now.toISOString() }, { id: 'days', updatedAt: at(3) }, { id: 'weeks', updatedAt: at(20) }]
    expect(groupHits(hits, now).map((g) => [g.group, g.hits.map((h) => h.id)])).toEqual([
      ['today', ['now']],
      ['week', ['days']],
      ['month', ['weeks']],
      ['older', ['old']],
    ])
    expect(groupHits([{ id: 'x', updatedAt: at(2) }], now).map((g) => g.group)).toEqual(['week'])
  })

  it('keeps the selected date and result order when switching between creation and last edit', () => {
    const old = { id: 'old', createdAt: at(60), updatedAt: at(0) }
    const middle = { id: 'middle', createdAt: at(5), updatedAt: at(1) }
    const newest = { id: 'new', createdAt: at(3), updatedAt: at(2) }
    const created = [newest, middle, old]
    const edited = [old, middle, newest]
    const byCreation = [
      { group: 'week', hits: [newest, middle] },
      { group: 'older', hits: [old] },
    ]
    expect(groupHits(created, now, 'created')).toEqual(byCreation)
    expect(hitDate(old, 'created')).toBe(at(60))
    expect(groupHits(edited, now, 'edited')).toEqual([
      { group: 'today', hits: [old] },
      { group: 'week', hits: [middle, newest] },
    ])
    expect(hitDate(old, 'edited')).toBe(at(0))
    expect(groupHits(created, now, 'created')).toEqual(byCreation)
  })

  it('turns a date chip into the time pages must have changed since', () => {
    expect(sinceOf('week', now)).toBe(at(7))
    expect(sinceOf('month', now)).toBe(at(30))
    expect(sinceOf('year', now)).toBe(at(365))
    expect(Date.parse(sinceOf('today', now))).toBeLessThanOrEqual(now.getTime())
    expect(now.getTime() - Date.parse(sinceOf('today', now))).toBeLessThan(86_400_000)
  })

  it('finds the pages shared with the person and their private pages in the tree, and filters a list by title', () => {
    const nodes = [
      { id: 'space', title: 'Team', parent: null, kind: 'space' },
      { id: 'own', title: 'Private', parent: null, kind: 'space' },
      { id: 'a', title: 'Roadmap', parent: 'space', kind: 'page' },
      { id: 'b', title: 'Trip notes', parent: 'own', kind: 'page' },
      { id: 'c', title: 'Shared budget', parent: 'elsewhere', kind: 'page' },
      { id: 'd', title: 'Shared table', parent: 'elsewhere', kind: 'database' },
    ]
    expect(sharedPages(nodes).map((n) => n.id)).toEqual(['c', 'd'])
    expect(privatePages(nodes, 'own').map((n) => n.id)).toEqual(['b'])
    expect(privatePages(nodes, null)).toEqual([])
    expect(byTitle(nodes, ' shared ').map((n) => n.id)).toEqual(['c', 'd'])
    expect(byTitle(nodes, '')).toHaveLength(nodes.length)
  })

  it('sorts all pages by hand, by last edit or by title, and keeps only pages or only databases', () => {
    const nodes = [
      { id: 'b', title: 'Zebra notes', kind: 'page', edited: at(5) },
      { id: 'a', title: 'apple budget', kind: 'database', edited: at(1) },
      { id: 'c', title: 'Mango plan', kind: 'page', edited: at(9) },
    ]
    expect(sortPages(nodes, 'manual', 'en').map((n) => n.id)).toEqual(['b', 'a', 'c'])
    expect(sortPages(nodes, 'edited', 'en').map((n) => n.id)).toEqual(['a', 'b', 'c'])
    expect(sortPages(nodes, 'title', 'en').map((n) => n.id)).toEqual(['a', 'c', 'b'])
    expect(ofType(nodes, 'pages').map((n) => n.id)).toEqual(['b', 'c'])
    expect(ofType(nodes, 'databases').map((n) => n.id)).toEqual(['a'])
  })

  it('counts the open share links of each page with who made them and until when they work', () => {
    const rows = [
      { page: 'p', createdBy: 'ann', expiresAt: null, revokedAt: null },
      { page: 'p', createdBy: 'bob', expiresAt: '2027-01-01T00:00:00.000Z', revokedAt: null },
      { page: 'q', createdBy: 'ann', expiresAt: '2027-03-01T00:00:00.000Z', revokedAt: null },
      { page: 'q', createdBy: 'ann', expiresAt: '2027-02-01T00:00:00.000Z', revokedAt: null },
      { page: 'r', createdBy: 'ann', expiresAt: '2026-01-01T00:00:00.000Z', revokedAt: null },
      { page: 's', createdBy: 'ann', expiresAt: null, revokedAt: '2026-11-01T00:00:00.000Z' },
    ]
    expect(linkedPages(rows, now.toISOString())).toEqual([
      { page: 'p', links: 2, ends: null, by: ['ann', 'bob'] },
      { page: 'q', links: 2, ends: '2027-03-01T00:00:00.000Z', by: ['ann'] },
    ])
  })
})
