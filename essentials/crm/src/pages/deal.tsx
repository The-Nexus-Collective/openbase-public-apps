import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { AuditLog, Banner, Button, CustomFields, EmptyState, Extensions, List, ListItem, Menu, Page, Properties, Property, Section, Skeleton, Stack, Tabs, isExtensionTab, notify, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { LostReasonDialog } from '../components/dialogs'
import { MailDialog, NotesSection, TasksSection, TimelineSection } from '../components/record-parts'
import { attempt, DEAL_COLLECTIONS, DEAL_STATE_TONES, labelOf, stateKey, toMajor, toMinor, useCrm, useSetup, type Crm, type Pipelines, type Rec } from '../lib'
import { useAuditLabels } from './history'

type HistoryEntry = { validFrom: string; validTo: string | null; pipeline: string; stage: string; owner: string | null; amount: number | null; currency: string | null }

export function DealPage({ params }: { params: Record<string, string> }) {
  const crm = useCrm()
  const { word } = useSetup()
  const { t, editor, language, money } = crm
  const navigate = useNavigate()
  const id = params.id ?? ''
  const found = useCollection(app, 'deals', { where: { id }, limit: 1 })
  const deal = found.items[0] ?? null
  const pipes = useReadAction<Pipelines>(app, 'listPipelines', {}, { collections: DEAL_COLLECTIONS })
  const parties = useCollection(app, 'people', deal?.person ? { where: { id: deal.person }, limit: 1 } : { where: { id: { in: [] } }, limit: 1 })
  const orgs = useCollection(app, 'organizations', deal?.organization ? { where: { id: deal.organization }, limit: 1 } : { where: { id: { in: [] } }, limit: 1 })
  const move = useAction(app, 'moveDeal')
  const [tab, setTab] = useState<string>('overview')
  const [losing, setLosing] = useState<string | null>(null)
  const [mailing, setMailing] = useState(false)
  const crumbs = [{ label: word('deals'), path: '/deals' }]

  if (found.loading) {
    return (
      <Page title={word('deal')} breadcrumbs={crumbs}>
        <Skeleton lines={8} />
      </Page>
    )
  }
  if (!deal) {
    return (
      <Page title={word('deal')} breadcrumbs={crumbs}>
        <EmptyState icon="lock" title={t('recordNotFound')} description={t('recordNotFoundHint')} />
      </Page>
    )
  }

  const stages = (pipes.data?.stages ?? []).filter((s) => s.pipeline === deal.pipeline)
  const stage = stages.find((s) => s.key === deal.stage)
  const pipeline = pipes.data?.pipelines.find((p) => p.key === deal.pipeline)
  const stageName = (key: string) => {
    const s = stages.find((x) => x.key === key)
    return s ? labelOf(s.labels, language, s.key) : key
  }
  const person = parties.items[0] ?? null
  const org = orgs.items[0] ?? null
  const firstOf = (kind: 'open' | 'won' | 'lost') => stages.find((s) => s.kind === kind)?.key
  const toStage = (key: string) => {
    if (stages.find((s) => s.key === key)?.kind === 'lost') return setLosing(key)
    void attempt(t, () => move.run({ deal: deal.id, stage: key }))
  }
  const tabs = [
    { value: 'overview', label: t('overview') },
    { value: 'timeline', label: t('timeline') },
    { value: 'notes', label: t('notes') },
    { value: 'tasks', label: t('tasks') },
    { value: 'history', label: t('history') },
  ]
  const won = firstOf('won')
  const lost = firstOf('lost')
  const reopen = firstOf('open')
  const actions = editor ? (
    <Stack direction="horizontal" gap="sm">
      {deal.state === 'open' && won ? (
        <Button variant="primary" icon="check" onPress={() => toStage(won)}>
          {t('markWon')}
        </Button>
      ) : null}
      <Menu
        label={t('actions')}
        icon="more"
        items={[
          ...(deal.state === 'open' && lost ? [{ id: `stage:${lost}`, label: t('markLost'), icon: 'x' }] : []),
          ...(deal.state !== 'open' && reopen ? [{ id: `stage:${reopen}`, label: t('reopenDeal'), icon: 'undo' }] : []),
          { id: 'mail', label: t('sendMail'), icon: 'mail' },
          { type: 'separator' },
          { id: 'copy', label: t('copyLink'), icon: 'link', share: { path: `/deals/${deal.id}`, title: deal.title } },
        ]}
        onSelect={(choice) => {
          if (choice.startsWith('stage:')) toStage(choice.slice(6))
          if (choice === 'mail') setMailing(true)
        }}
      />
    </Stack>
  ) : undefined

  return (
    <Page
      title={deal.title}
      subtitle={[org?.name, person?.name, typeof deal.amount === 'number' && deal.currency ? money(deal.amount, deal.currency) : ''].filter(Boolean).join(' · ') || undefined}
      icon="briefcase"
      breadcrumbs={crumbs}
      documentTitle={deal.title}
      actions={actions}
    >
      <Stack gap="lg">
        {deal.state === 'lost' && deal.lostReason ? <Banner tone="danger" title={t('dealLostBanner')}>{deal.lostReason}</Banner> : null}
        {deal.state === 'won' ? <Banner tone="success">{t('dealWonBanner')}</Banner> : null}
        <Tabs value={tab} tabs={tabs} label={word('deal')} extensions={{ collection: 'deals', id: deal.id }} onChange={setTab} />
        {isExtensionTab(tab) ? <Extensions collection="deals" id={deal.id} tab={tab} /> : null}
        {tab === 'overview' ? (
          <Overview crm={crm} deal={deal} stages={stages} pipelineName={pipeline ? labelOf(pipeline.labels, language, pipeline.key) : deal.pipeline} probability={stage?.probability ?? null} org={org} person={person} onStage={toStage} />
        ) : null}
        {tab === 'timeline' ? <TimelineSection target={{ deal: deal.id }} editable={editor} /> : null}
        {tab === 'notes' ? <NotesSection target={{ deal: deal.id }} editable={editor} /> : null}
        {tab === 'tasks' ? <TasksSection target={{ deal: deal.id }} editable={editor} /> : null}
        {tab === 'history' ? <DealHistoryView crm={crm} deal={deal} stageName={stageName} /> : null}
      </Stack>
      <LostReasonDialog open={losing !== null} onClose={() => setLosing(null)} onConfirm={(reason) => attempt(t, () => move.run({ deal: deal.id, stage: losing, lostReason: reason }))} />
      <MailDialog open={mailing} to={person?.primaryEmail ? [person.primaryEmail] : []} target={{ deal: deal.id, ...(person ? { person: person.id } : {}) }} onClose={() => setMailing(false)} />
    </Page>
  )
}

function Overview({
  crm,
  deal,
  stages,
  pipelineName,
  probability,
  org,
  person,
  onStage,
}: {
  crm: Crm
  deal: Rec<'deals'>
  stages: Pipelines['stages']
  pipelineName: string
  probability: number | null
  org: Rec<'organizations'> | null
  person: Rec<'people'> | null
  onStage: (key: string) => void
}) {
  const { t, editor, language, number } = crm
  const navigate = useNavigate()
  const rename = useAction(app, 'updateDeal')
  const move = useAction(app, 'moveDeal')
  const keep = { deal: deal.id, stage: deal.stage }
  const currency = deal.currency ?? ''
  const setMoney = (amountText: string, cur: string) => {
    const code = cur.trim().toUpperCase()
    if (!amountText.trim()) return void attempt(t, () => move.run({ ...keep, amount: null, currency: null }))
    const major = Number(amountText.replace(',', '.'))
    if (!Number.isFinite(major) || major < 0) return void notify({ message: t('amountInvalid'), tone: 'danger' })
    if (!/^[A-Z]{3}$/.test(code)) return void notify({ message: t('currencyInvalid'), tone: 'danger' })
    void attempt(t, () => move.run({ ...keep, amount: toMinor(major, code), currency: code }))
  }
  return (
    <Stack gap="lg">
      <Section title={t('details')}>
        <Properties>
          <Property label={t('dealTitle')} value={deal.title} readOnly={!editor} onChange={editor ? (v) => typeof v === 'string' && v.trim() && void attempt(t, () => rename.run({ deal: deal.id, title: v.trim() })) : undefined} />
          <Property label={t('dealState')} type="badge" value={t(stateKey(deal.state))} tones={{ [t(stateKey(deal.state))]: DEAL_STATE_TONES[deal.state] }} readOnly />
          <Property label={t('pipeline')} value={pipelineName} readOnly />
          <Property
            label={t('stage')}
            type="select"
            value={deal.stage}
            options={stages.map((s) => ({ value: s.key, label: labelOf(s.labels, language, s.key), state: s.kind === 'won' ? 'completed' : s.kind === 'lost' ? 'cancelled' : 'started' }))}
            readOnly={!editor}
            onChange={editor ? (v) => typeof v === 'string' && v !== deal.stage && onStage(v) : undefined}
          />
          {probability !== null ? <Property label={t('probability')} value={t('percent', { value: number(probability) })} readOnly /> : null}
          <Property
            label={t('amount')}
            type="number"
            value={typeof deal.amount === 'number' && currency ? String(toMajor(deal.amount, currency)) : ''}
            numberFormat={currency ? { style: 'currency', currency } : undefined}
            placeholder={t('amountNone')}
            readOnly={!editor}
            onChange={editor ? (v) => setMoney(String(v), currency || 'EUR') : undefined}
          />
          <Property label={t('currency')} value={currency} placeholder="EUR" readOnly={!editor} onChange={editor ? (v) => typeof deal.amount === 'number' && setMoney(String(toMajor(deal.amount, currency || String(v))), String(v)) : undefined} />
          <Property label={t('closeDate')} type="date" value={deal.closeDate ?? ''} readOnly={!editor} onChange={editor ? (v) => void attempt(t, () => move.run({ ...keep, closeDate: typeof v === 'string' && v ? v : null })) : undefined} />
          <Property label={t('owner')} type="person" value={deal.owner ?? ''} readOnly={!editor} onChange={editor ? (v) => void attempt(t, () => move.run({ ...keep, owner: typeof v === 'string' && v ? v : null })) : undefined} />
          {org ? <Property label={t('organization')} type="link" value={org.name} icon="building" onPress={() => navigate(`/organizations/${org.id}`)} /> : null}
          {person ? <Property label={t('person')} type="link" value={person.name} icon="user" onPress={() => navigate(`/people/${person.id}`)} /> : null}
          {deal.lostReason ? <Property label={t('lostReason')} value={deal.lostReason} readOnly /> : null}
        </Properties>
        <CustomFields app={app} collection="deals" record={deal} readOnly={!editor} />
      </Section>
      <TimelineSection target={{ deal: deal.id }} editable={editor} limit={5} />
    </Stack>
  )
}

function DealHistoryView({ crm, deal, stageName }: { crm: Crm; deal: Rec<'deals'>; stageName: (key: string) => string }) {
  const { t, date, money } = crm
  const { data } = useReadAction<{ entries: HistoryEntry[] }>(app, 'dealHistory', { deal: deal.id }, { collections: ['dealHistory', 'deals'] })
  const { labels, formatValue, hide } = useAuditLabels('deals', { currency: deal.currency, stageName })
  const entries = [...(data?.entries ?? [])].reverse()
  return (
    <Stack gap="lg">
      <Section title={t('stageHistory')} description={t('stageHistoryHint')}>
        <List>
          {entries.map((e, i) => (
            <ListItem
              key={`${e.validFrom}:${i}`}
              icon="history"
              title={stageName(e.stage)}
              subtitle={e.validTo ? t('periodFromTo', { from: date(e.validFrom), to: date(e.validTo) }) : t('periodSince', { from: date(e.validFrom) })}
              meta={typeof e.amount === 'number' && e.currency ? money(e.amount, e.currency) : undefined}
              {...(e.owner ? { person: e.owner } : {})}
            />
          ))}
        </List>
      </Section>
      <Section title={t('history')}>
        <AuditLog app={app} collection="deals" id={deal.id} version={deal.version} appName={t('appName')} labels={labels} formatValue={formatValue} hide={hide} />
      </Section>
    </Stack>
  )
}
