import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, EmptyState, Form, List, ListItem, Page, Section, Select, Stack, Tabs, Text, TextField, Tooltip, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { IDEA_KINDS, type IdeaState } from '../../shared/trends'
import { useT, type Key, type T } from '../i18n'
import type { HandOver, Idea, SourcePost, Topic } from '../types'
import { attempt, formatNumber, formatWhen, PLATFORM_KEYS, preview, useReviewer } from '../ui'

const percent = (overlap: number | null | undefined, locale: string) => formatNumber((overlap ?? 0) * 100, locale)
/** The current revision was handed over: a newer one has to be approved before it can be handed over again. */
const handedNow = (idea: Idea) => !!idea.handedRef && idea.handedRevision === idea.revision

const TABS: Array<{ value: IdeaState; label: Key }> = [
  { value: 'new', label: 'tabNew' },
  { value: 'approved', label: 'tabApproved' },
  { value: 'dismissed', label: 'tabDismissed' },
]

const KIND_KEYS: Record<Idea['kind'], Key> = { reel: 'kind_reel', short: 'kind_short', post: 'kind_post' }
const HIGH_OVERLAP = 0.3

export function IdeasPage() {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const [tab, setTab] = useState<IdeaState>('new')
  const ideas = useCollection(app, 'ideas', { where: { state: tab }, orderBy: { field: 'createdAt', direction: 'desc' }, limit: 200 })
  const fresh = useCollection(app, 'ideas', { where: { state: 'new' }, limit: 200 })
  const topics = useCollection(app, 'topics', { orderBy: { field: 'name', direction: 'asc' }, limit: 100 })
  const names = new Map((topics.items as unknown as Topic[]).map((x) => [x.id, x.name]))
  const items = ideas.items as unknown as Idea[]
  return (
    <Page title={t('ideas')} onRefresh={ideas.refresh}>
      <Tabs
        value={tab}
        onChange={(v) => setTab(v as IdeaState)}
        label={t('ideas')}
        tabs={TABS.map((x) => ({ value: x.value, label: t(x.label), ...(x.value === 'new' && fresh.items.length ? { count: fresh.items.length } : {}) }))}
      />
      {!ideas.loading && !items.length ? <EmptyState icon="sparkles" title={t('noIdeas')} description={t('noIdeasText')} /> : null}
      <List>
        {items.map((idea) => (
          <ListItem
            key={idea.id}
            title={idea.title}
            subtitle={preview(idea.hook) || undefined}
            meta={[names.get(idea.topic), formatWhen(idea.createdAt, locale)].filter(Boolean).join(' · ')}
            actions={
              <Stack direction="horizontal" gap="xs">
                {idea.state === 'approved' && handedNow(idea) ? <Badge tone="success">{t('handedBadge')}</Badge> : null}
                <Badge tone="neutral">{t(KIND_KEYS[idea.kind])}</Badge>
                {(idea.overlap ?? 0) >= HIGH_OVERLAP ? (
                  <Tooltip text={t('overlapFact', { n: percent(idea.overlap, locale) })}>
                    <Badge tone="warning">{t('overlap', { n: percent(idea.overlap, locale) })}</Badge>
                  </Tooltip>
                ) : null}
              </Stack>
            }
            onPress={() => navigate(`/ideas/${idea.id}`)}
          />
        ))}
      </List>
    </Page>
  )
}

type Draft = { title: string; kind: Idea['kind']; hook: string; beats: string; onScreen: string; caption: string; hashtags: string; cta: string }

const draftOf = (idea: Idea): Draft => ({
  title: idea.title,
  kind: idea.kind,
  hook: idea.hook ?? '',
  beats: idea.beats ?? '',
  onScreen: idea.onScreen ?? '',
  caption: idea.caption ?? '',
  hashtags: idea.hashtags ?? '',
  cta: idea.cta ?? '',
})

function sourceNumbers(p: SourcePost, t: T, locale: string): string {
  const parts: string[] = []
  if (p.multiple !== null && p.multiple !== undefined) parts.push(t('timesUsual', { n: formatNumber(p.multiple, locale, 1) }))
  if (p.viewsPerDay !== null && p.viewsPerDay !== undefined) parts.push(t('perDay', { n: formatNumber(p.viewsPerDay, locale) }))
  else if (p.views !== null && p.views !== undefined) parts.push(t('views', { n: formatNumber(p.views, locale) }))
  return parts.join(' · ')
}

export function IdeaPage({ params }: { params: Record<string, string> }) {
  const { t, locale } = useT()
  const reviewer = useReviewer()
  const id = params.id ?? ''
  const found = useReadAction<{ idea: Idea; sources: SourcePost[] }>(app, 'ideaDetail', id ? { idea: id } : null, { collections: ['ideas', 'posts'] })
  const idea = found.data?.idea ?? null
  const sources = found.data?.sources ?? []
  const [draft, setDraft] = useState<Draft | null>(null)
  const [copy, setCopy] = useState<HandOver['copy'] | null>(null)
  const approve = useAction(app, 'approveIdea')
  const dismiss = useAction(app, 'dismissIdea')
  const edit = useAction<{ state: IdeaState; revision: number }>(app, 'editIdea')
  const handOver = useAction<HandOver>(app, 'handOverIdea')

  useEffect(() => {
    if (idea) setDraft(draftOf(idea))
    // The form follows the saved idea only when another revision arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idea?.id, idea?.version])

  if (!idea) {
    return (
      <Page title={t('idea')} breadcrumbs={[{ label: t('ideas'), path: '/ideas' }]}>
        {found.loading ? <Text tone="muted">{t('loading')}</Text> : <EmptyState icon="sparkles" title={t('notFound')} description={t('notFoundText')} />}
      </Page>
    )
  }

  const current = draft ?? draftOf(idea)
  const changed = JSON.stringify(current) !== JSON.stringify(draftOf(idea))
  const approved = idea.state === 'approved' && idea.approvedRevision === idea.revision
  const handed = handedNow(idea)
  const handedEarlier = !!idea.handedRef && !handed && idea.handedRevision !== null && idea.handedRevision !== undefined
  const overlap = idea.overlap ?? null
  const set = (patch: Partial<Draft>) => setDraft({ ...current, ...patch })

  const save = async () => {
    const before = draftOf(idea)
    const patch = Object.fromEntries(Object.entries(current).filter(([k, v]) => before[k as keyof Draft] !== v))
    const r = await attempt(edit.run({ idea: idea.id, version: idea.version, ...patch }), t)
    if (r) void notify({ message: t('saved'), tone: 'success' })
    found.refresh()
  }
  const hand = async () => {
    const r = await attempt(handOver.run({ idea: idea.id }), t)
    if (!r) return
    if (r.status === 'none') setCopy(r.copy)
    else void notify({ message: t('handedOver'), tone: 'success' })
    found.refresh()
  }

  return (
    <Page
      title={idea.title}
      subtitle={t('revision', { n: idea.revision })}
      breadcrumbs={[{ label: t('ideas'), path: '/ideas' }]}
      onRefresh={found.refresh}
      actions={
        reviewer ? (
          <Stack direction="horizontal" gap="sm">
            {idea.state !== 'dismissed' ? (
              <Button variant="secondary" loading={dismiss.loading} onPress={() => void attempt(dismiss.run({ idea: idea.id }), t).then(found.refresh)}>
                {t('dismiss')}
              </Button>
            ) : null}
            {handed ? null : approved ? (
              <Button variant="primary" icon="send" loading={handOver.loading} onPress={() => void hand()}>
                {t('handOver')}
              </Button>
            ) : (
              <Button variant="primary" icon="check" disabled={changed} loading={approve.loading} onPress={() => void attempt(approve.run({ idea: idea.id, revision: idea.revision }), t).then(found.refresh)}>
                {t('approve')}
              </Button>
            )}
          </Stack>
        ) : null
      }
    >
      <Stack gap="lg">
        {!reviewer ? <Banner tone="info">{t('reviewersOnly')}</Banner> : null}
        {handed ? (
          <Banner tone="success" title={t('handedTitle')}>
            {idea.handedAt ? t('handedOverAt', { when: formatWhen(idea.handedAt, locale) }) : t('handedOver')}
          </Banner>
        ) : null}
        {handedEarlier ? <Banner tone="info">{t('handedEarlier', { n: idea.handedRevision ?? 0, when: formatWhen(idea.handedAt, locale) })}</Banner> : null}
        {overlap !== null && overlap >= HIGH_OVERLAP ? <Banner tone="warning">{t('overlapHigh', { n: percent(overlap, locale) })}</Banner> : null}
        {copy ? (
          <Banner tone="info" title={t('noPostApp')}>
            <Stack gap="sm">
              <Text>{t('noPostAppText')}</Text>
              <Stack direction="horizontal" gap="sm" wrap>
                <Button variant="secondary" size="sm" icon="copy" copy={copy.caption}>
                  {t('caption')}
                </Button>
                <Button variant="secondary" size="sm" icon="copy" copy={copy.script}>
                  {t('script')}
                </Button>
              </Stack>
            </Stack>
          </Banner>
        ) : null}
        {sources.length || idea.rationale ? (
          <Section title={t('sources')} description={idea.rationale ?? undefined}>
            <Stack gap="sm">
              {sources.length ? (
                <List>
                  {sources.map((p) => (
                    <ListItem
                      key={p.id}
                      title={preview(p.caption, 110) || (p.url ?? '')}
                      subtitle={[t(PLATFORM_KEYS[p.platform]), p.creator, sourceNumbers(p, t, locale)].filter(Boolean).join(' · ')}
                      actions={p.url ? <Button variant="ghost" size="sm" icon="external" label={t('open')} href={p.url} /> : null}
                    />
                  ))}
                </List>
              ) : (
                <Text tone="muted" size="sm">{t('sourcesGone')}</Text>
              )}
              {overlap !== null && overlap < HIGH_OVERLAP ? <Text tone="muted" size="sm">{t('overlapFact', { n: percent(overlap, locale) })}</Text> : null}
            </Stack>
          </Section>
        ) : null}
        <Form onSubmit={() => void save()}>
          <Stack gap="md">
            <TextField label={t('ideaTitle')} value={current.title} disabled={!reviewer} onChange={(v) => set({ title: v })} />
            <Select label={t('kind')} value={current.kind} disabled={!reviewer} options={IDEA_KINDS.map((k) => ({ value: k, label: t(KIND_KEYS[k]) }))} onChange={(v) => set({ kind: v as Idea['kind'] })} />
            <TextField label={t('hook')} multiline value={current.hook} disabled={!reviewer} onChange={(v) => set({ hook: v })} />
            <TextField label={t('beats')} multiline value={current.beats} disabled={!reviewer} onChange={(v) => set({ beats: v })} />
            <TextField label={t('onScreen')} multiline value={current.onScreen} disabled={!reviewer} onChange={(v) => set({ onScreen: v })} />
            <TextField label={t('caption')} multiline value={current.caption} disabled={!reviewer} onChange={(v) => set({ caption: v })} />
            <TextField label={t('hashtags')} value={current.hashtags} disabled={!reviewer} onChange={(v) => set({ hashtags: v })} />
            <TextField label={t('cta')} value={current.cta} disabled={!reviewer} onChange={(v) => set({ cta: v })} />
            {reviewer && changed ? (
              <Stack gap="xs">
                {idea.state === 'approved' ? <Text tone="muted" size="sm">{t('editResets')}</Text> : null}
                <Button variant="primary" type="submit" loading={edit.loading}>
                  {t('saveEdit')}
                </Button>
              </Stack>
            ) : null}
          </Stack>
        </Form>
      </Stack>
    </Page>
  )
}
