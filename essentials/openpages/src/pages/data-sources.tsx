import { useEffect, useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, List, ListItem, Select, Stack, Text, TextField, type PageView } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useCall } from '../call'
import type { DataSource, DataSourcesResult } from '../../server/data-sources'
import type { TreeResult } from '../../server/index'
import { fill, useStrings } from '../i18n'
import { DatabaseView, VIEW_ICONS, type DatabaseTabs } from './database-view'
import { aboutDatabases, treeTouches, useLiveRead } from '../live-touches'

type Run = (call: () => Promise<unknown>, done?: string) => Promise<void>

const WATCHED = ['pages', 'views'] as const

const tabOf = (v: DataSource['views'][number], prefix: string | null): PageView => ({ value: v.id, label: `${prefix ? `${prefix} · ` : ''}${v.icon ? `${v.icon} ` : ''}${v.name}`, icon: VIEW_ICONS[v.type] as PageView['icon'] })

export function SourcedDatabase({ database, run, viewId, onViewId, onTabs }: { database: string; run: Run; viewId: string | null; onViewId: (id: string | null) => void; onTabs: (tabs: DatabaseTabs | null) => void }) {
  const listed = useReadAction<DataSourcesResult>(app, 'dataSources', { database }, { collections: WATCHED, touches: (c) => c.collection === 'views' || c.record?.kind === 'database' || aboutDatabases([database])(c) })
  const [own, setOwn] = useState<DatabaseTabs | null>(null)
  const sources = listed.data?.sources ?? []
  const shown = sources.find((s) => s.views.some((v) => v.id === viewId))?.id ?? database
  const key = sources.map((s) => `${s.id}:${s.title}:${s.views.map((v) => `${v.id}:${v.name}:${v.type}:${v.icon ?? ''}`).join(',')}`).join('|')
  const mainKey = listed.data ? listed.data.main.views.map((v) => `${v.id}:${v.name}:${v.type}:${v.icon ?? ''}`).join(',') : ''
  useEffect(() => {
    if (!own || !sources.length || !listed.data) return onTabs(own)
    const main = shown === database ? own.views : listed.data.main.views.map((v) => tabOf(v, null))
    const others = sources.flatMap((s) => (s.id === shown ? own.views.map((v) => ({ ...v, label: `${s.title} · ${v.label}` })) : s.views.map((v) => tabOf(v, s.title))))
    onTabs({ ...own, title: listed.data.main.title, views: [...main, ...others] })
  }, [own, key, mainKey, shown])
  return <DatabaseView key={shown} database={shown} run={run} viewId={viewId} onViewId={onViewId} onTabs={setOwn} sourcesOf={database} />
}

export function DataSourcesDialog({ database, open, onClose, run }: { database: string; open: boolean; onClose: () => void; run: Run }) {
  const t = useStrings()
  const listed = useReadAction<DataSourcesResult>(app, 'dataSources', open ? { database } : null, { collections: WATCHED, touches: (c) => c.collection === 'views' || c.record?.kind === 'database' || aboutDatabases([database])(c) })
  const tree = useLiveRead<TreeResult>('tree', open ? {} : null, ['pages'], (data, c) => treeTouches(data.nodes)(c))
  const add = useCall('addDataSource')
  const remove = useCall('removeDataSource')
  const [title, setTitle] = useState('')
  const data = listed.data
  const taken = new Set([database, ...(data?.sources ?? []).map((s) => s.id)])
  const others = (tree.data?.nodes ?? []).filter((n) => n.kind === 'database' && !taken.has(n.id))
  const full = (data?.sources.length ?? 0) >= 5
  const act = (call: () => Promise<unknown>, done?: string) => run(async () => {
    await call()
    await listed.refresh()
  }, done)
  return (
    <Dialog open={open} title={t.dataSources} onClose={onClose} actions={<Button onPress={onClose}>{t.close}</Button>}>
      <Stack gap="md">
        <Text tone="muted">{t.dataSourcesHint}</Text>
        {data ? (
          <List>
            <ListItem icon="sheet" title={`${data.main.icon ? `${data.main.icon} ` : ''}${data.main.title || t.untitled}`} subtitle={fill(t.dataSourceViews, { n: data.main.views.length })} />
            {data.sources.map((s) => (
              <ListItem
                key={s.id}
                icon="sheet"
                title={`${s.icon ? `${s.icon} ` : ''}${s.title || t.untitled}`}
                subtitle={fill(t.dataSourceViews, { n: s.views.length })}
                actions={data.writable ? <Button variant="ghost" icon="trash" label={t.dataSourceRemove} onPress={() => void act(() => remove.run({ database, source: s.id }))} /> : undefined}
              />
            ))}
          </List>
        ) : null}
        {data?.writable && !full ? (
          <Stack gap="sm">
            <Stack direction="horizontal" gap="xs" align="end">
              <Stack grow>
                <TextField label={t.dataSourceNew} value={title} onChange={setTitle} />
              </Stack>
              <Button
                disabled={!title.trim()}
                onPress={() => {
                  const name = title.trim()
                  setTitle('')
                  void act(() => add.run({ database, title: name }), t.dataSourceAdded)
                }}
              >
                {t.dataSourceCreate}
              </Button>
            </Stack>
            {others.length ? <Select label={t.dataSourceExisting} searchable value={undefined} options={others.map((n) => ({ value: n.id, label: n.title || t.untitled, icon: 'sheet' }))} onChange={(source) => void act(() => add.run({ database, source }), t.dataSourceAdded)} /> : null}
          </Stack>
        ) : null}
      </Stack>
    </Dialog>
  )
}
