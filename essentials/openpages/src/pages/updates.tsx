import { useCollection, usePeople } from '@openbase/app-sdk/react'
import { aboutPages, useLiveRead } from '../live-touches'
import { Banner, EmptyState, List, ListItem, notify, Page, useNavigate, type MenuEntry } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useCall } from '../call'
import type { UpdatesResult } from '../../server/index'
import { fill, useDate, useStrings } from '../i18n'
import { QuickFind } from '../quick-find'
import { errorText } from '../shared'

const LEVELS = ['updates', 'all', 'replies', 'off'] as const
type Level = (typeof LEVELS)[number]
const WORDS = { updates: 'notifyUpdates', all: 'notifyAll', replies: 'notifyReplies', off: 'notifyOff' } as const
type Follow = { page: string; on: boolean; comments?: 'all' | 'replies' | null; updates?: boolean | null }

export const levelOf = (f: Follow | undefined): Level => (!f || !f.on ? 'off' : f.updates ? 'updates' : f.comments === 'replies' ? 'replies' : 'all')

export function followInput(page: string, level: Level) {
  return { page, on: level !== 'off', ...(level === 'updates' || level === 'replies' ? { level } : level === 'all' ? { level: 'comments' } : {}) }
}

export function UpdatesPage() {
  const t = useStrings()
  const date = useDate()
  const navigate = useNavigate()
  const updates = useLiveRead<UpdatesResult>('updates', {}, ['follows', 'edits', 'comments', 'pages'], (data, c) => c.collection !== 'pages' || aboutPages(data.updates.map((u) => u.page.id))(c))
  const list = updates.data?.updates ?? []
  const people = usePeople(app, { ids: [...new Set(list.map((u) => u.by).filter((b): b is string => Boolean(b)))] })
  const who = (id: string | null) => (id ? people.name(id) : t.someoneElse)
  const follows = useCollection(app, 'follows', { limit: 500 })
  const follow = useCall('follow')
  const levels = new Map((follows.items as Follow[]).map((f) => [f.page, levelOf(f)]))
  const menu = (page: string): MenuEntry[] => [{ id: 'title', label: t.notifyMe, disabled: true }, ...LEVELS.map((l) => ({ id: l, label: t[WORDS[l]], checked: (levels.get(page) ?? 'off') === l }))]
  const choose = async (page: string, level: string) => {
    if (!(LEVELS as readonly string[]).includes(level)) return
    try {
      await follow.run(followInput(page, level as Level))
      await Promise.all([follows.refresh(), updates.refresh()])
    } catch (err) {
      void notify(errorText(err, t))
    }
  }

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
              menu={menu(u.page.id)}
              onMenuSelect={(level) => void choose(u.page.id, level)}
            />
          ))}
        </List>
      ) : null}
    </Page>
  )
}
