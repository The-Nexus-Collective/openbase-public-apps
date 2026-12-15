import { useState } from 'react'
import type { FindPagesResult, SidebarTreeResult } from '../server/index'
import type { FindKind } from '../server/tree'
import { useDebounced } from './debounced'
import { sidebarTouches, treeTouches, useLiveRead } from './live-touches'

export type Place = FindPagesResult['pages'][number]

const LISTED = 200
const FOUND = 20
const MOST_OPEN = 200

export function usePlaces(kinds: FindKind[], enabled = true): { places: Place[]; loading: boolean } {
  const read = useLiveRead<FindPagesResult>('findPages', enabled ? { kinds, limit: LISTED } : null, ['pages'], (data, c) => treeTouches(data.pages)(c))
  return { places: read.data?.pages ?? [], loading: read.loading }
}

export function useFoundPages(query: string, kinds: FindKind[] = ['page'], enabled = true): Place[] {
  const words = useDebounced(query.trim())
  const read = useLiveRead<FindPagesResult>('findPages', enabled && words ? { query: words, kinds, limit: FOUND } : null, ['pages'], (data, c) => treeTouches(data.pages)(c))
  return enabled && words ? (read.data?.pages ?? []) : []
}

export function usePlaceTree(enabled: boolean): { nodes: SidebarTreeResult['nodes']; own: string | null; company: string | null; web: string[]; toggle: (detail: { id: string; open: boolean }) => void; refresh: () => Promise<void> } {
  const [open, setOpen] = useState<string[]>([])
  const read = useLiveRead<SidebarTreeResult>('sidebarTree', enabled ? { open } : null, ['pages'], (data, c) => sidebarTouches(data.nodes, null)(c))
  return {
    nodes: read.data?.nodes ?? [],
    own: read.data?.own ?? null,
    company: read.data?.company ?? null,
    web: read.data?.web ?? [],
    toggle: ({ id, open: opened }) => {
      if (opened) setOpen((list) => (list.includes(id) ? list : [...list, id].slice(-MOST_OPEN)))
    },
    refresh: read.refresh,
  }
}

export function useNamedPages(ids: string[], kinds: FindKind[] = ['page', 'database', 'space']): Place[] {
  const read = useLiveRead<FindPagesResult>('findPages', ids.length ? { ids, kinds, limit: ids.length } : null, ['pages'], (data, c) => treeTouches(data.pages)(c))
  return ids.length ? (read.data?.pages ?? []) : []
}
