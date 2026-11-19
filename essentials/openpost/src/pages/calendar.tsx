import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Button, Calendar, Page, useNavigate, type CalendarEvent } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Post, PostDetail, VariantState } from '../../shared/openpost'
import { useT } from '../i18n'
import { attempt, preview, STATE_TONES } from '../ui'

type Entry = { post: Post; variants: { id: string; channel: string; state: VariantState; url: string | null }[] }

function weekAround(now: Date): { from: string; to: string } {
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 7)
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 42)
  return { from: from.toISOString(), to: to.toISOString() }
}

export function CalendarPage() {
  const { t } = useT()
  const navigate = useNavigate()
  const [range, setRange] = useState(() => weekAround(new Date()))
  const entries = useReadAction<Entry[]>(app, 'calendar', range, { collections: ['posts', 'variants'] })
  const save = useAction<PostDetail>(app, 'savePost')
  const schedule = useAction(app, 'schedulePost')
  const events: CalendarEvent[] = (entries.data ?? []).flatMap(({ post }) => {
    if (!post.at) return []
    const end = new Date(new Date(post.at).getTime() + 30 * 60_000).toISOString()
    return [{ id: post.id, title: preview(post.text, 60) || t('untitled'), start: post.at, end, tone: STATE_TONES[post.state] }]
  })
  const create = (at: string) =>
    void attempt(save.run({ text: '', channels: [], at }), t).then((made) => made && navigate(`/posts/${made.post.id}`))
  const move = (id: string, at: string) => {
    const entry = entries.data?.find((e) => e.post.id === id)
    if (!entry) return
    const planned = entry.post.state === 'scheduled' || entry.post.state === 'review'
    void attempt(planned ? schedule.run({ id, when: 'at', at }) : save.run({ id, channels: entry.post.channels, at }), t).then(() => entries.refresh())
  }
  return (
    <Page
      title={t('calendar')}
      width="full"
      onRefresh={entries.refresh}
      actions={
        <Button variant="primary" icon="add" onPress={() => create(new Date(Date.now() + 3_600_000).toISOString())}>
          {t('newPost')}
        </Button>
      }
    >
      <Calendar
        view="week"
        fill
        editable
        weekStartsOn={1}
        label={t('calendar')}
        events={events}
        onSelect={(id) => navigate(`/posts/${id}`)}
        onCreate={({ start }) => create(start)}
        onMove={({ id, start }) => move(id, start)}
        onNavigate={({ from, to }) => setRange({ from: new Date(from).toISOString(), to: new Date(to).toISOString() })}
      />
    </Page>
  )
}
