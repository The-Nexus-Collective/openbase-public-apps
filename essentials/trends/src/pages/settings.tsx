import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Badge, Banner, Button, Card, EmptyState, Form, List, ListItem, Page, Section, Stack, Switch, Text, TextField, notify, type Tone } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { ANALYSED_PER_PLATFORM, DEFAULT_RETENTION_DAYS, TRANSCRIPT_USD_PER_MINUTE, type Provider } from '../../shared/trends'
import { useT, type Key } from '../i18n'
import { Missing, RunNotes } from '../missing'
import type { OriginState, Overview, SourceView, Topic } from '../types'
import { attempt, formatNumber, formatWhen, useAdmin, useStrategist } from '../ui'

const WATCHED = ['settings', 'providers', 'runs', 'charges', 'budgets', 'topics']

const ORIGIN_TONES: Record<OriginState, Tone> = { approved: 'success', pending: 'warning', rejected: 'danger', missing: 'neutral' }
const RUN_TONES: Record<string, Tone> = { active: 'info', done: 'success', failed: 'danger' }

function SourceCard({ provider, view, admin, onSaved }: { provider: Provider; view: SourceView | undefined; admin: boolean; onSaved: () => void }) {
  const { t, locale } = useT()
  const [key, setKey] = useState('')
  const [limit, setLimit] = useState('')
  const save = useAction(app, 'saveProvider')
  const remove = useAction(app, 'removeProvider')
  useEffect(() => {
    if (view?.limit !== null && view?.limit !== undefined) setLimit(String(view.limit))
  }, [view?.limit])
  const youtube = provider === 'youtube'
  const amount = (n: number) => formatNumber(n, locale, youtube ? 0 : 2)
  const submit = async () => {
    const n = limit.trim() === '' ? undefined : Number(limit)
    const r = await attempt(save.run({ provider, ...(key.trim() ? { key: key.trim() } : {}), ...(n !== undefined && Number.isFinite(n) ? (youtube ? { dailyUnits: Math.round(n) } : { monthlyUsd: n }) : {}) }), t)
    if (!r) return
    setKey('')
    void notify({ message: t('saved'), tone: 'success' })
    onSaved()
  }
  return (
    <Card>
      <Stack gap="md">
        <Stack direction="horizontal" justify="between" align="center" gap="sm" wrap>
          <Text weight="semibold">{t(youtube ? 'youtubeKey' : 'apifyToken')}</Text>
          <Stack direction="horizontal" gap="xs" wrap>
            <Badge tone={view?.saved ? 'success' : 'neutral'}>{t(view?.saved ? 'keySaved' : 'keyMissing')}</Badge>
            {view?.saved ? <Badge tone={ORIGIN_TONES[view.origin]}>{t(`origin_${view.origin}` as Key)}</Badge> : null}
          </Stack>
        </Stack>
        {view ? <Text tone="muted" size="sm">{view.limit !== null
              ? t(youtube ? 'usedUnitsToday' : 'usedUsdMonth', { used: amount(view.used), limit: amount(view.limit) })
              : t(youtube ? 'usedUnitsTodayNoLimit' : 'usedUsdMonthNoLimit', { used: amount(view.used) })}</Text> : null}
        {admin ? (
          <Form onSubmit={() => void submit()}>
            <Stack gap="sm">
              <TextField label={t(youtube ? 'youtubeKey' : 'apifyToken')} type="password" value={key} placeholder={view?.saved ? t('keyPlaceholder') : ''} onChange={setKey} />
              <TextField label={t(youtube ? 'dailyUnits' : 'monthlyUsd')} type="number" min="0" value={limit} onChange={setLimit} />
              <Stack direction="horizontal" gap="sm">
                <Button variant="primary" type="submit" loading={save.loading}>
                  {t('save')}
                </Button>
                {view?.saved ? (
                  <Button variant="ghost" loading={remove.loading} onPress={() => void attempt(remove.run({ provider }), t).then(onSaved)}>
                    {t('removeKey')}
                  </Button>
                ) : null}
              </Stack>
            </Stack>
          </Form>
        ) : null}
      </Stack>
    </Card>
  )
}

export function SettingsPage() {
  const { t, locale } = useT()
  const admin = useAdmin()
  const strategist = useStrategist()
  const overview = useReadAction<Overview>(app, 'overview', {}, { collections: WATCHED })
  const topics = useCollection(app, 'topics', { limit: 100 })
  const saveSettings = useAction(app, 'saveSettings')
  const [days, setDays] = useState(String(DEFAULT_RETENTION_DAYS))
  const data = overview.data
  useEffect(() => {
    if (data) setDays(String(data.retentionDays))
  }, [data?.retentionDays])
  const names = new Map((topics.items as unknown as Topic[]).map((x) => [x.id, x.name]))
  const saveDays = async () => {
    const r = await attempt(saveSettings.run({ retentionDays: Math.round(Number(days)) }), t)
    if (r) void notify({ message: t('saved'), tone: 'success' })
  }
  const switchTranscripts = async (on: boolean) => {
    const r = await attempt(saveSettings.run({ transcripts: on }), t)
    if (r) void notify({ message: t('saved'), tone: 'success' })
    overview.refresh()
  }
  return (
    <Page title={t('settings')} onRefresh={overview.refresh}>
      <Missing codes={data?.missing ?? []} />
      <Section title={t('sourcesTitle')} description={t('sourcesText')}>
        <Stack gap="md">
          {!admin ? <Banner tone="info">{t('adminsOnly')}</Banner> : null}
          <SourceCard provider="youtube" view={data?.sources.youtube} admin={admin} onSaved={overview.refresh} />
          <SourceCard provider="apify" view={data?.sources.apify} admin={admin} onSaved={overview.refresh} />
        </Stack>
      </Section>
      <Section
        title={t('transcripts')}
        description={t('transcriptsText', { posts: ANALYSED_PER_PLATFORM, usd: formatNumber(TRANSCRIPT_USD_PER_MINUTE, locale, 3) })}
      >
        <Switch label={t('transcriptsSwitch')} checked={!!data?.transcripts} disabled={!strategist || !data || saveSettings.loading} onChange={(on) => void switchTranscripts(on)} />
      </Section>
      <Section title={t('retention')} description={t('retentionText')}>
        <Stack>
          <Form onSubmit={() => void saveDays()}>
            <Stack direction="horizontal" gap="sm" align="end">
              <TextField label={t('retentionDays')} type="number" min="7" max="365" value={days} disabled={!strategist} onChange={setDays} />
              {strategist ? (
                <Button variant="secondary" type="submit" loading={saveSettings.loading}>
                  {t('save')}
                </Button>
              ) : null}
            </Stack>
          </Form>
        </Stack>
      </Section>
      <Section title={t('runs')}>
        {data && !data.runs.length ? <EmptyState icon="history" title={t('noRuns')} /> : null}
        <List>
          {(data?.runs ?? []).map((r) => (
            <ListItem
              key={r.id}
              title={names.get(r.topic) ?? t('topic')}
              subtitle={[formatWhen(r.createdAt, locale), t(r.started === 'manual' ? 'started_manual' : 'started_schedule'), r.state === 'active' ? t(`step_${r.step}`) : null].filter(Boolean).join(' · ')}
              meta={[
                t('runSummary', { found: r.tally?.found ?? 0, kept: r.tally?.kept ?? 0, ideas: r.tally?.ideas ?? 0 }),
                r.providerUsd ? t('cost', { usd: formatNumber(r.providerUsd, locale, 2) }) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
              actions={<Badge tone={RUN_TONES[r.state] ?? 'neutral'}>{t(`run_${r.state}`)}</Badge>}
            />
          ))}
        </List>
        {data?.runs[0] ? <RunNotes note={data.runs[0].note} /> : null}
      </Section>
    </Page>
  )
}
