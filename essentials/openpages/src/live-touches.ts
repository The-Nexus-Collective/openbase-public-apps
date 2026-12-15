import type { LiveChange } from '@openbase/app-sdk/client'
import { useReadAction } from '@openbase/app-sdk/react'
import app from '../openbase.app'
import type { TreeNode } from '../server/tree'

type Touches = (change: LiveChange) => boolean
type Fields = Record<string, unknown>

export const text = (record: Fields | undefined, name: string): string | null => (typeof record?.[name] === 'string' ? (record[name] as string) : null)

export function touching(match: (change: LiveChange & { record: Fields }) => boolean): Touches {
  return (change) => !change.record || match(change as LiveChange & { record: Fields })
}

export function aboutPages(ids: Iterable<string>): Touches {
  const set = new Set(ids)
  return touching((c) => set.has(c.id) || set.has(text(c.record, 'page') ?? ''))
}

export function aboutDatabases(ids: Iterable<string>): Touches {
  const set = new Set(ids)
  if (!set.size) return () => false
  return touching((c) => (c.collection === 'pages' ? set.has(c.id) || set.has(text(c.record, 'parent') ?? '') : set.has(text(c.record, 'database') ?? '') || set.has(c.id)))
}

export function templateTouches(listed: readonly { id: string }[]): Touches {
  const ids = new Set(listed.map((t) => t.id))
  return touching((c) => c.record.template === true || ids.has(c.id))
}

export function pageViewTouches(page: string, related: { slug: string | null; pages: Iterable<string> }): Touches {
  const pages = new Set(related.pages)
  return touching((c) => {
    if (c.collection === 'pages') return c.id === page || text(c.record, 'parent') === page || pages.has(c.id)
    if (c.collection === 'links' && related.slug !== null && text(c.record, 'target') === related.slug) return true
    return text(c.record, 'page') === page
  })
}

const NAV_KINDS = new Set(['page', 'space', 'database'])

export function treeTouches(nodes: readonly TreeNode[] | null | undefined, options: { edits?: boolean } = {}): Touches {
  if (!nodes) return () => true
  const known = new Map(nodes.map((n) => [n.id, n]))
  return touching((c) => {
    if (c.collection === 'views') return !c.record.holder
    if (c.collection !== 'pages') return true
    const kind = text(c.record, 'kind')
    const node = known.get(c.id)
    if (!node) return c.record.status === 'active' && (kind === null || NAV_KINDS.has(kind))
    if (options.edits || c.record.status !== 'active') return true
    const privateOf = Array.isArray(c.record.privateOf) ? c.record.privateOf : []
    return (
      text(c.record, 'title') !== node.title ||
      text(c.record, 'slug') !== node.slug ||
      text(c.record, 'icon') !== node.icon ||
      (kind !== null && text(c.record, 'parent') !== node.parent) ||
      (kind ?? 'page') !== node.kind ||
      privateOf.length > 0 !== node.private ||
      (c.record.position ?? null) !== node.position
    )
  })
}

const SHARE_FIELDS = ['viewers', 'commenters', 'contributors', 'editors', 'adders']
const TEAM_FIELDS = ['viewerTeams', 'commenterTeams', 'contributorTeams', 'editorTeams', 'adderTeams']
const listed = (record: Fields, field: string): unknown[] => (Array.isArray(record[field]) ? (record[field] as unknown[]) : [])

export function sidebarTouches(nodes: readonly TreeNode[] | null | undefined, me: string | null, options: { edits?: boolean } = {}): Touches {
  if (!nodes) return () => true
  const known = new Set(nodes.map((n) => n.id))
  const tree = treeTouches(nodes, options)
  return touching((c) => {
    if (!tree(c)) return false
    if (c.collection !== 'pages' || known.has(c.id)) return true
    const parent = text(c.record, 'parent')
    return parent === null || known.has(parent) || SHARE_FIELDS.some((f) => listed(c.record, f).includes(me)) || TEAM_FIELDS.some((f) => listed(c.record, f).length > 0)
  })
}

export function useLiveRead<O, I = unknown>(name: string, input: I | null, collections: readonly string[], touches: (data: O, change: LiveChange) => boolean) {
  const seen: { data: O | null } = { data: null }
  const read = useReadAction<O, I>(app, name, input, { collections, touches: (change) => seen.data === null || touches(seen.data, change) })
  seen.data = read.data
  return read
}
