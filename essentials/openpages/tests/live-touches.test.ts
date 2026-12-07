import { describe, expect, it, vi } from 'vitest'
import type { LiveChange } from '@openbase/app-sdk/client'

const h = vi.hoisted(() => ({ touches: null as ((change: LiveChange) => boolean) | null, data: null as unknown }))

vi.mock('@openbase/app-sdk/react', () => ({
  useReadAction: (_app: unknown, _name: string, _input: unknown, options: { touches: (change: LiveChange) => boolean }) => {
    h.touches = options.touches
    return { data: h.data }
  },
}))
vi.mock('../openbase.app', () => ({ default: {} }))

const { aboutDatabases, aboutPages, pageViewTouches, treeTouches, useLiveRead } = await import('../src/live-touches')

const change = (collection: string, id: string, record?: Record<string, unknown>): LiveChange => ({ type: 'change', seq: 1, op: record ? 'upsert' : 'delete', collection, id, version: 1, ...(record ? { record: { id, version: 1, ...record } } : {}) })
const node = (id: string, extra: Record<string, unknown> = {}) => ({ id, slug: id, title: id, parent: 'space', kind: 'page' as const, private: false, icon: null, position: 1, edited: '2026-12-07T10:00:00.000Z', ...extra })

describe('which live changes reload a read', () => {
  it('reloads the open page for itself, its children, the pages it shows and what sits on it, not for other pages', () => {
    const touches = pageViewTouches('open', { slug: 'open-slug', pages: ['parent', 'linked'] })
    expect(touches(change('pages', 'open', { status: 'active' }))).toBe(true)
    expect(touches(change('pages', 'child', { parent: 'open' }))).toBe(true)
    expect(touches(change('pages', 'linked', { parent: 'elsewhere' }))).toBe(true)
    expect(touches(change('comments', 'c1', { page: 'open' }))).toBe(true)
    expect(touches(change('links', 'l1', { page: 'other', target: 'open-slug' }))).toBe(true)
    expect(touches(change('pages', 'other', { parent: 'elsewhere', body: 'typing' }))).toBe(false)
    expect(touches(change('revisions', 'r1', { page: 'other' }))).toBe(false)
  })

  it('reloads when a change carries no record, since it cannot tell', () => {
    expect(pageViewTouches('open', { slug: null, pages: [] })(change('pages', 'gone'))).toBe(true)
    expect(aboutPages(['a'])(change('comments', 'gone'))).toBe(true)
    expect(aboutDatabases(['db'])(change('cells', 'gone'))).toBe(true)
  })

  it('reloads a database for its own rows, cells and views only', () => {
    const touches = aboutDatabases(['db'])
    expect(touches(change('pages', 'db', { kind: 'database' }))).toBe(true)
    expect(touches(change('pages', 'row', { parent: 'db', kind: 'row' }))).toBe(true)
    expect(touches(change('cells', 'cell', { page: 'row', database: 'db' }))).toBe(true)
    expect(touches(change('views', 'v', { database: 'db' }))).toBe(true)
    expect(touches(change('pages', 'row2', { parent: 'other', kind: 'row' }))).toBe(false)
    expect(touches(change('cells', 'cell2', { page: 'row2', database: 'other' }))).toBe(false)
  })

  it('reloads the sidebar only when something it shows changed, not when someone types in a page', () => {
    const touches = treeTouches([node('a')])
    expect(touches(change('pages', 'a', { status: 'active', title: 'a', slug: 'a', parent: 'space', kind: 'page', position: 1, body: 'new words' }))).toBe(false)
    expect(touches(change('pages', 'a', { status: 'active', title: 'Renamed', slug: 'a', parent: 'space', kind: 'page', position: 1 }))).toBe(true)
    expect(touches(change('pages', 'a', { status: 'active', title: 'a', slug: 'a', parent: 'space', kind: 'page', position: 2 }))).toBe(true)
    expect(touches(change('pages', 'a', { status: 'archived', title: 'a', slug: 'a', parent: 'space', kind: 'page', position: 1 }))).toBe(true)
    expect(touches(change('pages', 'new', { status: 'active', kind: 'page' }))).toBe(true)
    expect(touches(change('pages', 'row', { status: 'active', kind: 'row', parent: 'db' }))).toBe(false)
    expect(touches(change('views', 'v', { database: 'db', holder: 'p:b' }))).toBe(false)
    expect(treeTouches([node('a')], { edits: true })(change('pages', 'a', { status: 'active', title: 'a', slug: 'a', parent: 'space', kind: 'page', position: 1 }))).toBe(true)
  })

  it('judges changes against the data the read shows now, and reloads while nothing is loaded', () => {
    h.data = null
    useLiveRead<{ ids: string[] }>('read', {}, ['pages'], (data, c) => data.ids.includes(c.id))
    expect(h.touches!(change('pages', 'x', {}))).toBe(true)
    h.data = { ids: ['a'] }
    useLiveRead<{ ids: string[] }>('read', {}, ['pages'], (data, c) => data.ids.includes(c.id))
    expect(h.touches!(change('pages', 'a', {}))).toBe(true)
    expect(h.touches!(change('pages', 'x', {}))).toBe(false)
  })
})
