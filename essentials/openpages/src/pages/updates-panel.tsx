import { useState } from 'react'
import { usePeople, useReadAction } from '@openbase/app-sdk/react'
import { Button, Divider, EmptyState, SegmentedControl, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { PageUpdate } from '../../server/updates'
import { fill, useDate, useStrings } from '../i18n'
import { MyViewHistory, PageAnalytics } from './page-analytics'
import { aboutPages } from '../live-touches'

export function UpdatesPanel({ page, mayChange, active, onVersion }: { page: string; mayChange: boolean; active: boolean; onVersion: (file: string) => void }) {
  const t = useStrings()
  const date = useDate()
  const [tab, setTab] = useState<'updates' | 'analytics'>('updates')
  const updates = useReadAction<{ updates: PageUpdate[] }>(app, 'pageUpdates', tab === 'updates' ? { page } : null, { collections: ['updates', 'pages'], touches: aboutPages([page]) })
  const list = updates.data?.updates ?? []
  const people = usePeople(app, { ids: [...new Set(list.map((u) => u.by).filter((by): by is string => Boolean(by)))] })
  const who = (by: string | null) => (by ? people.name(by) : t.someone)
  return (
    <Stack gap="sm">
      <SegmentedControl
        label={t.updatesAndAnalytics}
        value={tab}
        options={[
          { value: 'updates', label: t.updatesTab },
          { value: 'analytics', label: t.analyticsTab },
        ]}
        onChange={(v) => setTab(v === 'analytics' ? 'analytics' : 'updates')}
      />
      {tab === 'analytics' ? (
        mayChange && active ? <PageAnalytics page={page} /> : <MyViewHistory />
      ) : list.length ? (
        list.map((u, i) => (
          <Stack key={u.id} gap="xs">
            {i ? <Divider /> : null}
            <Text weight="medium">{fill(u.kind === 'title' ? t.updateTitle : u.kind === 'icon' ? t.updateIcon : t.updateText, { name: who(u.by) })}</Text>
            <Text tone="muted" size="sm">{date(u.at)}</Text>
            {u.kind === 'text' ? (
              u.diff.filter((p) => p.op !== 'same' && p.text.trim()).map((p, n) => (
                <Text key={n} size="sm" tone={p.op === 'added' ? 'success' : 'danger'}>{`${p.op === 'added' ? '+' : '−'} ${p.text.trim()}`}</Text>
              ))
            ) : (
              <>
                {u.before ? <Text size="sm" tone="danger">{`− ${u.before}`}</Text> : null}
                {u.after ? <Text size="sm" tone="success">{`+ ${u.after}`}</Text> : null}
              </>
            )}
            {u.file ? (
              <Button size="sm" variant="ghost" icon="history" onPress={() => onVersion(u.file!)}>
                {t.viewVersionOfUpdate}
              </Button>
            ) : null}
          </Stack>
        ))
      ) : (
        <EmptyState icon="history" title={updates.data ? t.noPageUpdates : t.loading} />
      )}
    </Stack>
  )
}
