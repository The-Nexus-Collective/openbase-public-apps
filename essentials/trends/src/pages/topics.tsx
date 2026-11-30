import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Checkbox, EmptyState, Form, List, ListItem, Page, Section, Select, Stack, Switch, Text, TextField, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { DEFAULT_IDEAS_PER_RUN, PLATFORMS, type Platform } from '../../shared/trends'
import { useT } from '../i18n'
import { Missing } from '../missing'
import { topicPayload, type TopicDraft } from '../topic-form'
import type { Overview, Topic } from '../types'
import { attempt, formatWhen, lines, PLATFORM_KEYS, useStrategist } from '../ui'

export function TopicsPage() {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const strategist = useStrategist()
  const topics = useCollection(app, 'topics', { orderBy: { field: 'name', direction: 'asc' }, limit: 100 })
  const overview = useReadAction<Overview>(app, 'overview', {}, { collections: ['settings', 'providers', 'topics'] })
  const items = topics.items as unknown as Topic[]
  return (
    <Page
      title={t('topics')}
      onRefresh={topics.refresh}
      actions={
        strategist ? (
          <Button variant="primary" icon="add" onPress={() => navigate('/topics/new')}>
            {t('newTopic')}
          </Button>
        ) : null
      }
    >
      <Missing codes={(overview.data?.missing ?? []).filter((c) => c !== 'no_topic' || !items.length)} />
      {!topics.loading && !items.length ? <EmptyState icon="search" title={t('noTopics')} description={t('noTopicsText')} /> : null}
      <List>
        {items.map((x) => (
          <ListItem
            key={x.id}
            title={x.name}
            subtitle={[(x.platforms?.length ? x.platforms : PLATFORMS).map((p) => t(PLATFORM_KEYS[p])).join(' · '), [...lines(x.keywords), ...lines(x.hashtags).map((h) => `#${h.replace(/^#/, '')}`)].join(', ')]
              .filter(Boolean)
              .join(' – ')}
            meta={x.lastRunAt ? t('lastRun', { when: formatWhen(x.lastRunAt, locale) }) : t('noRunYet')}
            actions={<Badge tone={x.state === 'active' ? 'success' : 'neutral'}>{t(x.state === 'active' ? 'listening' : 'paused')}</Badge>}
            onPress={() => navigate(`/topics/${x.id}`)}
          />
        ))}
      </List>
    </Page>
  )
}

type Draft = TopicDraft

const draftOf = (x: Topic | null, language: string): Draft => ({
  name: x?.name ?? '',
  language: x?.language ?? language,
  keywords: x?.keywords ?? '',
  hashtags: x?.hashtags ?? '',
  mustMatch: x?.mustMatch ?? '',
  exclude: x?.exclude ?? '',
  platforms: x?.platforms?.length ? [...x.platforms] : [...PLATFORMS],
  ideasPerRun: String(x?.ideasPerRun ?? DEFAULT_IDEAS_PER_RUN),
  active: (x?.state ?? 'active') === 'active',
  market: x?.market ?? '',
  purpose: x?.purpose ?? '',
  website: x?.website ?? '',
  audience: x?.audience ?? '',
  tone: x?.tone ?? '',
  avoid: x?.avoid ?? '',
})

const merge = (text: string, extra: string[]) => {
  const have = new Set(lines(text).map((l) => l.toLowerCase()))
  return [...lines(text), ...extra.filter((e) => !have.has(e.toLowerCase()))].join('\n')
}

export function TopicPage({ params }: { params: Record<string, string> }) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const strategist = useStrategist()
  const id = params.id && params.id !== 'new' ? params.id : null
  const topics = useCollection(app, 'topics', { orderBy: { field: 'name', direction: 'asc' }, limit: 100 })
  const overview = useReadAction<Overview>(app, 'overview', {}, { collections: ['settings', 'providers', 'topics'] })
  const topic = id ? ((topics.items as unknown as Topic[]).find((x) => x.id === id) ?? null) : null
  const language = locale.slice(0, 2).toLowerCase()
  const [draft, setDraft] = useState<Draft>(() => draftOf(topic, language))
  const [suggestions, setSuggestions] = useState<{ keywords: string[]; hashtags: string[] } | null>(null)
  const save = useAction<Topic>(app, 'saveTopic')
  const suggest = useAction<{ keywords: string[]; hashtags: string[] }>(app, 'suggestTopicTerms')

  useEffect(() => {
    if (topic) setDraft(draftOf(topic, language))
    // The form follows the saved topic when it loads or another change arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic?.id, (topic as { version?: number } | null)?.version])

  if (id && !topic) {
    return (
      <Page title={t('topic')} breadcrumbs={[{ label: t('topics'), path: '/topics' }]}>
        {topics.loading ? <Text tone="muted">{t('loading')}</Text> : <EmptyState icon="search" title={t('notFound')} description={t('notFoundText')} />}
      </Page>
    )
  }

  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch })
  const togglePlatform = (p: Platform, on: boolean) => set({ platforms: on ? PLATFORMS.filter((x) => x === p || draft.platforms.includes(x)) : draft.platforms.filter((x) => x !== p) })
  const submit = async () => {
    const saved = await attempt(save.run(topicPayload(draft, id)), t)
    if (!saved) return
    void notify({ message: t('saved'), tone: 'success' })
    if (!id) navigate(`/topics/${saved.id}`, { replace: true })
  }
  const askSuggestions = async () => {
    if (!id) return
    const r = await attempt(suggest.run({ topic: id }), t)
    if (r) setSuggestions(r)
  }

  const markets = overview.data?.markets ?? []
  return (
    <Page title={id ? draft.name || t('topic') : t('newTopic')} breadcrumbs={[{ label: t('topics'), path: '/topics' }]}>
      <Stack gap="lg">
        {!strategist ? <Banner tone="info">{t('strategistsOnly')}</Banner> : null}
        <Form onSubmit={() => void submit()}>
          <Stack gap="lg">
            <Section>
              <Stack gap="md">
                <TextField label={t('name')} value={draft.name} required disabled={!strategist} onChange={(v) => set({ name: v })} />
                <Switch label={t('listening')} checked={draft.active} disabled={!strategist} onChange={(v) => set({ active: v })} />
                <TextField label={t('language')} value={draft.language} required disabled={!strategist} onChange={(v) => set({ language: v })} />
              </Stack>
            </Section>
            <Section title={t('platforms')}>
              <Stack gap="xs">
                {PLATFORMS.map((p) => (
                  <Checkbox key={p} label={t(PLATFORM_KEYS[p])} checked={draft.platforms.includes(p)} disabled={!strategist} onChange={(on) => togglePlatform(p, on)} />
                ))}
              </Stack>
            </Section>
            <Section
              title={t('searchTerms')}
              actions={
                strategist && id ? (
                  <Button variant="secondary" size="sm" icon="sparkles" loading={suggest.loading} onPress={() => void askSuggestions()}>
                    {t('suggestTerms')}
                  </Button>
                ) : null
              }
            >
              <Stack gap="md">
                {suggestions ? (
                  <Banner tone="info" title={t('suggestions')}>
                    <Stack gap="sm">
                      <Text>{[...suggestions.keywords, ...suggestions.hashtags.map((h) => `#${h}`)].join(', ')}</Text>
                      <Button
                        variant="secondary"
                        size="sm"
                        onPress={() => {
                          set({ keywords: merge(draft.keywords, suggestions.keywords), hashtags: merge(draft.hashtags, suggestions.hashtags) })
                          setSuggestions(null)
                        }}
                      >
                        {t('addSuggestions')}
                      </Button>
                    </Stack>
                  </Banner>
                ) : null}
                <TextField label={t('keywords')} multiline value={draft.keywords} disabled={!strategist} onChange={(v) => set({ keywords: v })} />
                <TextField label={t('hashtagsField')} multiline value={draft.hashtags} disabled={!strategist} onChange={(v) => set({ hashtags: v })} />
                <TextField label={t('mustMatch')} multiline value={draft.mustMatch} disabled={!strategist} onChange={(v) => set({ mustMatch: v })} />
                <TextField label={t('exclude')} multiline value={draft.exclude} disabled={!strategist} onChange={(v) => set({ exclude: v })} />
              </Stack>
            </Section>
            <Section title={t('briefing')} description={t('briefingText')}>
              <Stack gap="md">
                <TextField label={t('ideasPerRun')} type="number" min="0" max="10" value={draft.ideasPerRun} disabled={!strategist} onChange={(v) => set({ ideasPerRun: v })} />
                {markets.length ? (
                  <Select
                    label={t('market')}
                    value={draft.market}
                    disabled={!strategist}
                    options={[{ value: '', label: t('noMarket') }, ...markets]}
                    onChange={(v) => set({ market: v })}
                  />
                ) : null}
                <TextField label={t('purpose')} multiline value={draft.purpose} disabled={!strategist} onChange={(v) => set({ purpose: v })} />
                <TextField label={t('website')} type="url" value={draft.website} disabled={!strategist} onChange={(v) => set({ website: v })} />
                <TextField label={t('audience')} multiline value={draft.audience} disabled={!strategist} onChange={(v) => set({ audience: v })} />
                <TextField label={t('tone')} value={draft.tone} disabled={!strategist} onChange={(v) => set({ tone: v })} />
                <TextField label={t('avoid')} multiline value={draft.avoid} disabled={!strategist} onChange={(v) => set({ avoid: v })} />
              </Stack>
            </Section>
            {strategist ? (
              <Button variant="primary" type="submit" loading={save.loading}>
                {t('save')}
              </Button>
            ) : null}
          </Stack>
        </Form>
      </Stack>
    </Page>
  )
}
