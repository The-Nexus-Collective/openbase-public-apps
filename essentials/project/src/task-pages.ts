import { useEffect, useState } from 'react'
import { useClient, useReadAction } from '@openbase/app-sdk/react'
import app from '../openbase.app'
import type { TaskList } from '../shared/project'
import { useT } from './i18n'
import { attempt } from './project'

export const PAGE = 50
export const SPAN = 200
type Query = Record<string, unknown>
type Results = Pick<TaskList, 'tasks' | 'total'>
type Tail = { first: Results; pages: Results[] }

export function calendarQuery(query: Query, range: { from: string; to: string }) {
  const dueFrom = typeof query.dueFrom === 'string' && query.dueFrom > range.from ? query.dueFrom : range.from
  const dueBy = typeof query.dueBy === 'string' && query.dueBy < range.to ? query.dueBy : range.to
  return dueFrom > dueBy ? null : { ...query, dueFrom, dueBy, orderBy: 'due' }
}

export function pageRequest(query: Query, size: number, index: number) {
  return { ...query, limit: size, offset: size * index }
}

export function mergePages(first: Results, pages: Results[]): Results {
  const unique = new Map(first.tasks.map((item) => [item.task.id, item]))
  for (const page of pages) for (const item of page.tasks) unique.set(item.task.id, item)
  return { ...first, tasks: [...unique.values()], total: pages.at(-1)?.total ?? first.total }
}

export function useTaskPages(query: Query | null, size: number, wanted: number, start = 0, action: 'listTasks' | 'findTasks' = 'listTasks') {
  const client = useClient(app)
  const { t } = useT()
  const key = JSON.stringify(query)
  const read = useReadAction<Results>(app, action, query && pageRequest(query, size, start), {
    collections: ['tasks'], touches: (change) => !query?.space || !change.record || change.record.space === query?.space,
  })
  const [tail, setTail] = useState<Tail | null>(null)
  const first = query && !read.loading ? read.data : null
  const pages = first && tail?.first === first ? tail.pages : []
  const data = first && pages.length ? mergePages(first, pages) : first
  const next = start + pages.length + 1
  const more = !!data && next * size < data.total
  const load = more && next < start + wanted
  const [failed, setFailed] = useState<Results | null>(null)
  useEffect(() => {
    if (!load || !first || failed === first) return
    let cancelled = false
    const input = pageRequest(JSON.parse(key) as Query, size, next)
    void client.action<Results>(action, input).then(
      (page) => {
        if (!cancelled) setTail({ first, pages: [...pages, page] })
      },
      (error: unknown) => {
        if (!cancelled) {
          setFailed(first)
          void attempt(Promise.reject(error), t)
        }
      },
    )
    return () => { cancelled = true }
  }, [client, action, key, size, next, first, load, failed])
  return { data, more, loading: load && failed !== first, retry: () => setFailed(null), failed: !!first && failed === first }
}
