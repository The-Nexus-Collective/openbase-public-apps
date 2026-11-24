import { useReadAction, usePeople } from '@openbase/app-sdk/react'
import { Banner, EmptyState, List, ListItem, Page, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { UpdatesResult } from '../../server/index'
import { fill, useDate, useStrings } from '../i18n'
import { QuickFind } from '../quick-find'
import { errorText } from '../shared'

export function UpdatesPage() {
  const t = useStrings()
  const date = useDate()
  const navigate = useNavigate()
  const updates = useReadAction<UpdatesResult>(app, 'updates', {}, { collections: ['follows', 'edits', 'comments', 'pages'] })
  const list = updates.data?.updates ?? []
  const people = usePeople(app, { ids: [...new Set(list.map((u) => u.by).filter((b): b is string => Boolean(b)))] })
  const who = (id: string | null) => (id ? people.name(id) : t.someoneElse)

  return (
    <Page title={t.updates} subtitle={t.updatesSubtitle} onRefresh={updates.refresh}>
      <QuickFind />
      {updates.error ? <Banner tone="danger">{errorText(updates.error, t)}</Banner> : null}
      {updates.data && !list.length ? <EmptyState icon="bell" title={t.noUpdates} description={t.noUpdatesHint} /> : null}
      {list.length ? (
        <List>
          {list.map((u) => (
            <ListItem
              key={`${u.kind}:${u.id}`}
              title={u.page.icon ? `${u.page.icon} ${u.page.title}` : u.page.title}
              subtitle={u.kind === 'change' ? fill(t.changedPage, { name: who(u.by) }) : `${fill(u.thread ? t.repliedPage : t.commentedPage, { name: who(u.by) })}: ${u.text}`}
              meta={date(u.at)}
              icon={u.kind === 'change' ? 'edit' : 'message'}
              onPress={() => navigate(`/pages/${u.page.id}`)}
            />
          ))}
        </List>
      ) : null}
    </Page>
  )
}
