import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Button, Dialog, EmptyState, Form, List, ListItem, Page, Section, Select, Stack, Tabs, Text, TextField, Toggle, Tooltip, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { useT, type T } from '../i18n'
import { Missing, RunNotes } from '../missing'
import type { Overview, TodayPost, TodayView } from '../types'
import { SHORTS_MAX_SECONDS } from '../../shared/trends'
import { attempt, formatNumber, formatWhen, LABEL_KEYS, LABEL_TONES, PLATFORM_KEYS, preview, SOURCE_MARKERS, useReviewer, useStrategist } from '../ui'

const WATCHED = ['posts', 'topics', 'runs', 'creators', 'settings', 'providers']

function measures(p: TodayPost, t: T, locale: string): string {
  const parts: string[] = []
  if (p.multiple !== null) parts.push(t('timesUsual', { n: formatNumber(p.multiple, locale, 1) }))
  else if (p.perFollower !== null) parts.push(t('perFollower', { n: formatNumber(p.perFollower, locale, 2) }))
  if (p.viewsPerDay !== null) parts.push(t('perDay', { n: formatNumber(p.viewsPerDay, locale) }))
  else if (p.views !== null) parts.push(t('views', { n: formatNumber(p.views, locale) }))
  if (p.risePerDay !== null && p.risePerDay > 0) parts.push(t('risePerDay', { n: formatNumber(p.risePerDay, locale) }))
  return parts.join(' · ')
}

export function TodayPage() {
  const { t, locale } = useT()
  const strategist = useStrategist()
  const marker = useReviewer() || strategist
  const [topicId, setTopicId] = useState<string | null>(null)
  const [platform, setPlatform] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [address, setAddress] = useState('')
  const view = useReadAction<TodayView>(app, 'today', topicId ? { topic: topicId } : {}, { collections: WATCHED })
  const overview = useReadAction<Overview>(app, 'overview', {}, { collections: WATCHED })
  const runNow = useAction<{ state: 'started' | 'running' | 'queued' }>(app, 'runNow')
  const markPost = useAction(app, 'markPost')
  const addSeed = useAction<{ measured: boolean; measuredLater: boolean; bookmark: boolean }>(app, 'addSeed')
  const data = view.data
  const topic = data?.topic ?? null
  const lists = data?.platforms ?? []
  const shown = lists.find((l) => l.platform === platform) ?? lists[0]
  const active = overview.data?.active && topic && overview.data.active.topic === topic.id ? overview.data.active : null
  const lastRun = overview.data?.runs.find((r) => topic && r.topic === topic.id && r.state !== 'active')

  const refresh = () => {
    view.refresh()
    overview.refresh()
  }
  const run = async () => {
    if (!topic) return
    const r = await attempt(runNow.run({ topic: topic.id }), t)
    if (r) void notify({ message: t(r.state === 'queued' ? 'runQueued' : 'runStarted'), tone: 'success' })
    refresh()
  }
  const mark = async (post: string, patch: { saved?: boolean; dismissed?: boolean }) => {
    await attempt(markPost.run({ post, ...patch }), t)
    view.refresh()
  }
  const add = async () => {
    if (!topic || !address.trim()) return
    const r = await attempt(addSeed.run({ topic: topic.id, url: address.trim() }), t)
    if (!r) return
    void notify({ message: t(r.measured ? 'postAdded' : r.measuredLater ? 'postAddedLater' : 'postBookmarked'), tone: 'success' })
    setAddress('')
    setAdding(false)
    view.refresh()
  }

  return (
    <Page
      title={t('today')}
      subtitle={active ? t('running', { step: t(`step_${active.step}`) }) : topic?.lastRunAt ? t('lastRun', { when: formatWhen(topic.lastRunAt, locale) }) : topic ? t('noRunYet') : undefined}
      onRefresh={refresh}
      actions={
        strategist && topic ? (
          <Stack direction="horizontal" gap="sm">
            <Button variant="secondary" icon="add" onPress={() => setAdding(true)}>
              {t('addPost')}
            </Button>
            <Button variant="primary" icon="play" loading={runNow.loading} disabled={!!active} onPress={() => void run()}>
              {t('runNow')}
            </Button>
          </Stack>
        ) : null
      }
    >
      <Missing codes={data?.missing ?? overview.data?.missing ?? []} />
      {data && data.topics.length > 1 ? (
        <Select label={t('chooseTopic')} value={topic?.id ?? ''} options={data.topics.map((x) => ({ value: x.id, label: x.name }))} onChange={(v) => setTopicId(v)} />
      ) : null}
      {lastRun ? <RunNotes note={lastRun.note} /> : null}
      {lists.length > 1 ? (
        <Tabs
          value={shown?.platform ?? ''}
          onChange={setPlatform}
          label={t('today')}
          tabs={lists.map((l) => ({ value: l.platform, label: t(PLATFORM_KEYS[l.platform]), ...(l.posts.length ? { count: l.posts.length } : {}) }))}
        />
      ) : null}
      {!view.loading && topic && !shown?.posts.length && !shown?.bookmarks?.length ? <EmptyState icon="chart" title={t('noPosts')} description={t('noPostsText')} /> : null}
      {shown?.platform === 'youtube' && shown.posts.length ? <Text tone="muted" size="sm">{t('shortsNote', { s: SHORTS_MAX_SECONDS })}</Text> : null}
      <List>
        {(shown?.posts ?? []).map((p) => (
          <ListItem
            key={p.id}
            title={preview(p.caption, 110) || (p.url ?? '')}
            subtitle={[p.creator?.name, measures(p, t, locale)].filter(Boolean).join(' · ')}
            meta={p.postedAt ? formatWhen(p.postedAt, locale) : undefined}
            {...(p.source !== 'discovery' ? { marker: SOURCE_MARKERS[p.source], markerLabel: t(p.source === 'seed' ? 'fromSeed' : 'fromWatch') } : {})}
            actions={
              <Stack direction="horizontal" gap="xs" align="center">
                {p.label !== 'none' ? <Badge tone={LABEL_TONES[p.label]}>{t(LABEL_KEYS[p.label])}</Badge> : null}
                {p.early ? (
                  <Tooltip text={t('earlyHint')}>
                    <Badge tone="neutral">{t('early')}</Badge>
                  </Tooltip>
                ) : null}
                {shown?.platform === 'youtube' && p.shortsCandidate === false ?<Badge tone="neutral">{t('notShort')}</Badge> : null}
                {p.url ? <Button variant="ghost" size="sm" icon="external" label={t('open')} href={p.url} /> : null}
                {marker || p.saved ? (
                  <Toggle size="sm" icon={p.saved ? 'star-filled' : 'star'} label={t('savePost')} pressed={p.saved} disabled={!marker} onChange={(on) => void mark(p.id, { saved: on })} />
                ) : null}
                {marker ? <Button variant="ghost" size="sm" icon="x" label={t('dismissPost')} onPress={() => void mark(p.id, { dismissed: true })} /> : null}
              </Stack>
            }
          />
        ))}
      </List>
      {shown?.bookmarks?.length ? (
        <Section title={t('bookmarks')} description={t(shown.unmeasured === 'no_source' ? 'bookmark_no_source' : 'bookmark_next_run')}>
          <List>
            {shown.bookmarks.map((p) => (
              <ListItem
                key={p.id}
                title={preview(p.caption, 110) || (p.url ?? '')}
                subtitle={p.creator?.name ?? undefined}
                actions={
                  <Stack direction="horizontal" gap="xs" align="center">
                    {p.url ? <Button variant="ghost" size="sm" icon="external" label={t('open')} href={p.url} /> : null}
                    {marker ? <Button variant="ghost" size="sm" icon="x" label={t('dismissPost')} onPress={() => void mark(p.id, { dismissed: true })} /> : null}
                  </Stack>
                }
              />
            ))}
          </List>
        </Section>
      ) : null}
      <Dialog
        open={adding}
        title={t('addPost')}
        description={t('addPostText')}
        onClose={() => setAdding(false)}
        actions={
          <>
            <Button variant="secondary" onPress={() => setAdding(false)}>
              {t('cancel')}
            </Button>
            <Button variant="primary" type="submit" loading={addSeed.loading}>
              {t('addPost')}
            </Button>
          </>
        }
      >
        <Form onSubmit={() => void add()}>
          <TextField label={t('postAddress')} type="url" value={address} onChange={setAddress} autoFocus required />
          {topic ? <Text tone="muted" size="sm">{topic.name}</Text> : null}
        </Form>
      </Dialog>
    </Page>
  )
}
