import { useEffect, type Dispatch, type SetStateAction } from 'react'
import { useCollection } from '@openbase/app-sdk/react'
import app from '../openbase.app'
import type { Relation } from '../shared/project'

const IN_MAX = 50
const LINK_PAGE = 500
type Edge = Pick<Relation, 'task' | 'other'>
export type LinkPages = Map<string, Edge[]>

export function sourceBatches(ids: string[]) {
  return Array.from({ length: Math.ceil(ids.length / IN_MAX) }, (_, i) => ids.slice(i * IN_MAX, (i + 1) * IN_MAX))
}

export function visibleLinks(ids: string[], pages: LinkPages) {
  const shown = new Set(ids)
  const links = new Map<string, { from: string; to: string }>()
  for (const page of pages.values()) {
    for (const { task, other } of page) {
      if (shown.has(task) && shown.has(other)) links.set(`${task}:${other}`, { from: task, to: other })
    }
  }
  return [...links.values()]
}

// One live SDK query per batch, including further pages when a batch is densely linked.
export function LinkPage({ ids, offset = 0, update }: { ids: string[]; offset?: number; update: Dispatch<SetStateAction<LinkPages>> }) {
  const { items } = useCollection(app, 'relations', { where: { task: { in: ids }, kind: 'blocks' }, limit: LINK_PAGE, offset })
  const key = `${ids.join(',')}:${offset}`
  useEffect(() => {
    update((pages) => new Map(pages).set(key, items))
    return () => update((pages) => {
      const next = new Map(pages)
      next.delete(key)
      return next
    })
  }, [items, key, update])
  return items.length < LINK_PAGE ? null : <LinkPage ids={ids} offset={offset + LINK_PAGE} update={update} />
}
