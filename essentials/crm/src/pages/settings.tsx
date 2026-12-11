import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, Form, List, ListItem, Page, Properties, Property, Section, Select, SegmentedControl, Skeleton, Stack, Switch, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { CRM_CUSTOMER_MODES, CRM_DEAL_TERMS, CRM_LOCALES, STAGE_KINDS, type CrmLocale, type StageKind } from '../../shared/constants'
import type { Key } from '../../shared/strings'
import { attempt, DEAL_COLLECTIONS, labelOf, useCrm, useSetup, type Pipelines, type Stage } from '../lib'

const LANGUAGE_KEYS: Record<CrmLocale, Key> = { en: 'language.en', de: 'language.de', pl: 'language.pl', nb: 'language.nb' }
const KIND_KEYS: Record<StageKind, Key> = { open: 'stageKind.open', won: 'stageKind.won', lost: 'stageKind.lost' }

type Labels = Record<CrmLocale, string>
const emptyLabels = (): Labels => ({ en: '', de: '', pl: '', nb: '' })

/** A key from the English name: lowercase letters, digits and _, starting with a letter, unused. */
function keyFrom(name: string, taken: readonly string[]): string {
  const base = (name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'item').replace(/^[^a-z]+/, '').slice(0, 50) || 'item'
  let key = base
  for (let i = 2; taken.includes(key); i++) key = `${base}_${i}`
  return key
}

export function SettingsPage() {
  const { t, admin } = useCrm()
  const setup = useSetup()
  const navigate = useNavigate()
  if (!admin) {
    return (
      <Page title={t('settings')} icon="settings">
        <EmptyState icon="lock" title={t('settingsAdminOnly')} description={t('settingsAdminOnlyHint')} />
      </Page>
    )
  }
  return (
    <Page title={t('settings')} icon="settings">
      <Stack gap="xl">
        <HowYouWork />
        {setup.showsDeals ? <PipelinesSettings /> : null}
        <CustomerNumbers />
        <AppAccess />
        <Section title={t('import')} description={t('importHint')}>
          <List>
            <ListItem icon="building" title={t('importOrganizations')} onPress={() => navigate('/import/organizations')} path="/import/organizations" />
            <ListItem icon="users" title={t('importPeople')} onPress={() => navigate('/import/people')} path="/import/people" />
            {setup.showsDeals ? <ListItem icon="briefcase" title={t('importDeals')} onPress={() => navigate('/import/deals')} path="/import/deals" /> : null}
          </List>
        </Section>
      </Stack>
    </Page>
  )
}

/** Who the customers are and whether inquiries show (ADR 0095 §14); the assistant changes the same settings through `configureCrm`. */
function HowYouWork() {
  const { t } = useCrm()
  const setup = useSetup()
  const configure = useAction(app, 'configureCrm')
  const save = (patch: Record<string, unknown>) => void attempt(t, () => configure.run(patch), t('setupSaved'))
  if (!setup.loaded) return <Skeleton variant="list" lines={3} />
  return (
    <Section title={t('howYouWork')} description={t('howYouWorkHint')}>
      <Stack gap="md">
        <SegmentedControl
          label={t('customersSetting')}
          value={setup.customers}
          options={CRM_CUSTOMER_MODES.map((m) => ({ value: m, label: t(`customers.${m}`), icon: m === 'private' ? 'user' : m === 'business' ? 'building' : 'users' }))}
          onChange={(v) => save({ customers: v })}
        />
        <Switch label={t('inquiriesSetting')} description={t('inquiriesSettingHint')} checked={setup.inquiries} onChange={(on) => save({ inquiries: on })} />
        {setup.inquiries ? (
          <Select
            label={t('dealTermSetting')}
            value={setup.dealTerm}
            options={CRM_DEAL_TERMS.map((term) => ({ value: term, label: t(term === 'deals' ? 'dealTerm.deals' : `deals.${term}`) }))}
            onChange={(v) => save({ dealTerm: v })}
          />
        ) : null}
      </Stack>
    </Section>
  )
}

function PipelinesSettings() {
  const { t, language, number } = useCrm()
  const { data, loading } = useReadAction<Pipelines>(app, 'listPipelines', {}, { collections: DEAL_COLLECTIONS })
  const savePipeline = useAction(app, 'savePipeline')
  const saveStage = useAction(app, 'saveStage')
  const deleteStage = useAction(app, 'deleteStage')
  const [chosen, setChosen] = useState('')
  const [editingPipeline, setEditingPipeline] = useState<{ key: string; labels: Labels; isDefault: boolean } | null>(null)
  const [editingStage, setEditingStage] = useState<{ stage: Stage | null } | null>(null)
  if (loading && !data) return <Skeleton variant="list" lines={5} />
  const pipelines = data?.pipelines ?? []
  const current = pipelines.find((p) => p.key === chosen) ?? pipelines.find((p) => p.isDefault) ?? pipelines[0]
  const stages = (data?.stages ?? []).filter((s) => s.pipeline === current?.key)

  async function swap(a: Stage, b: Stage) {
    // Equal orders (imported or new stages) get distinct ones first, so the swap always moves.
    const [x, y] = a.order === b.order ? [b.order + 1, a.order] : [b.order, a.order]
    await attempt(t, async () => {
      await saveStage.run({ pipeline: a.pipeline, key: a.key, sortOrder: x, probability: a.probability, kind: a.kind, labels: a.labels })
      await saveStage.run({ pipeline: b.pipeline, key: b.key, sortOrder: y, probability: b.probability, kind: b.kind, labels: b.labels })
    })
  }

  return (
    <Section
      title={t('pipelines')}
      description={t('pipelinesHint')}
      actions={
        <Button icon="add" onPress={() => setEditingPipeline({ key: '', labels: emptyLabels(), isDefault: false })}>
          {t('newPipeline')}
        </Button>
      }
    >
      <Stack gap="md">
        {pipelines.length > 1 ? (
          <SegmentedControl value={current?.key ?? ''} options={pipelines.map((p) => ({ value: p.key, label: labelOf(p.labels, language, p.key) }))} onChange={setChosen} />
        ) : null}
        {current ? (
          <>
            <Properties>
              <Property label={t('pipelineName')} value={labelOf(current.labels, language, current.key)} onPress={() => setEditingPipeline({ key: current.key, labels: { ...emptyLabels(), ...current.labels }, isDefault: current.isDefault })} readOnly />
              <Property
                label={t('defaultPipeline')}
                type="switch"
                value={String(current.isDefault)}
                readOnly={current.isDefault}
                onChange={(v) => v === 'true' && void attempt(t, () => savePipeline.run({ key: current.key, labels: current.labels, isDefault: true }))}
              />
            </Properties>
            <List>
              {stages.map((s, i) => (
                <ListItem
                  key={s.key}
                  icon={s.kind === 'won' ? 'check' : s.kind === 'lost' ? 'x' : 'circle'}
                  title={labelOf(s.labels, language, s.key)}
                  subtitle={`${t(KIND_KEYS[s.kind])} · ${t('percent', { value: number(s.probability) })}`}
                  onPress={() => setEditingStage({ stage: s })}
                  menu={[
                    { id: 'edit', label: t('edit'), icon: 'edit' },
                    ...(i > 0 ? [{ id: 'up', label: t('moveUp'), icon: 'chevron-up' }] : []),
                    ...(i < stages.length - 1 ? [{ id: 'down', label: t('moveDown'), icon: 'chevron-down' }] : []),
                    { type: 'separator' as const },
                    { id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const },
                  ]}
                  onMenuSelect={(id) => {
                    if (id === 'edit') setEditingStage({ stage: s })
                    if (id === 'up' && stages[i - 1]) void swap(s, stages[i - 1]!)
                    if (id === 'down' && stages[i + 1]) void swap(s, stages[i + 1]!)
                    if (id === 'delete') void attempt(t, () => deleteStage.run({ pipeline: s.pipeline, key: s.key }), t('stageDeleted'))
                  }}
                />
              ))}
            </List>
            <Stack direction="horizontal" gap="sm">
              <Button icon="add" onPress={() => setEditingStage({ stage: null })}>
                {t('newStage')}
              </Button>
            </Stack>
            <Text size="sm" tone="muted">
              {t('stageDeleteHint')}
            </Text>
          </>
        ) : null}
      </Stack>
      <PipelineDialog
        value={editingPipeline}
        taken={pipelines.map((p) => p.key)}
        onClose={() => setEditingPipeline(null)}
        onSaved={(key) => {
          setChosen(key)
          setEditingPipeline(null)
        }}
      />
      {current ? <StageDialog value={editingStage} pipeline={current.key} stages={stages} onClose={() => setEditingStage(null)} /> : null}
    </Section>
  )
}

function LabelFields({ labels, onChange }: { labels: Labels; onChange: (labels: Labels) => void }) {
  const { t } = useCrm()
  return (
    <>
      {CRM_LOCALES.map((l, i) => (
        <TextField key={l} label={t('nameIn', { language: t(LANGUAGE_KEYS[l]) })} value={labels[l]} required={l === 'en'} autoFocus={i === 0} onChange={(v) => onChange({ ...labels, [l]: v })} />
      ))}
      <Text size="sm" tone="muted">
        {t('labelsHint')}
      </Text>
    </>
  )
}

const filled = (labels: Labels): Labels => ({ en: labels.en.trim(), de: labels.de.trim() || labels.en.trim(), pl: labels.pl.trim() || labels.en.trim(), nb: labels.nb.trim() || labels.en.trim() })

function PipelineDialog({ value, taken, onClose, onSaved }: { value: { key: string; labels: Labels; isDefault: boolean } | null; taken: string[]; onClose: () => void; onSaved: (key: string) => void }) {
  const { t } = useCrm()
  const save = useAction(app, 'savePipeline')
  const [labels, setLabels] = useState<Labels>(emptyLabels())
  const [isDefault, setIsDefault] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!value) return
    setLabels(value.labels)
    setIsDefault(value.isDefault)
  }, [value])
  async function submit() {
    if (!value || !labels.en.trim()) return
    setBusy(true)
    const key = value.key || keyFrom(labels.en, taken)
    const ok = await attempt(t, () => save.run({ key, labels: filled(labels), isDefault }), t('saved'))
    setBusy(false)
    if (ok) onSaved(key)
  }
  return (
    <Dialog
      open={value !== null}
      title={value?.key ? t('editPipeline') : t('newPipeline')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" loading={busy} disabled={!labels.en.trim()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <LabelFields labels={labels} onChange={setLabels} />
          <Switch label={t('defaultPipeline')} checked={isDefault} disabled={value?.isDefault} onChange={setIsDefault} />
          {!value?.key ? <Banner tone="info">{t('newPipelineHint')}</Banner> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}

function StageDialog({ value, pipeline, stages, onClose }: { value: { stage: Stage | null } | null; pipeline: string; stages: Stage[]; onClose: () => void }) {
  const { t } = useCrm()
  const save = useAction(app, 'saveStage')
  const [labels, setLabels] = useState<Labels>(emptyLabels())
  const [probability, setProbability] = useState('')
  const [kind, setKind] = useState<StageKind>('open')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!value) return
    const s = value.stage
    setLabels(s ? { ...emptyLabels(), ...s.labels } : emptyLabels())
    setProbability(s ? String(s.probability) : '50')
    setKind(s?.kind ?? 'open')
  }, [value])
  const p = Number(probability)
  const bad = !Number.isFinite(p) || p < 0 || p > 100
  async function submit() {
    if (!value || !labels.en.trim() || bad) return
    setBusy(true)
    const s = value.stage
    // A new stage goes before the first closed (won or lost) stage, so open stages stay together.
    const firstClosed = stages.find((x) => x.kind !== 'open')
    const lastOpen = stages.filter((x) => x.kind === 'open').at(-1)
    const between = firstClosed ? Math.max(lastOpen ? lastOpen.order + 1 : 0, Math.floor(((lastOpen?.order ?? 0) + firstClosed.order) / 2)) : 0
    const order = s ? s.order : kind === 'open' && firstClosed ? between : (stages.at(-1)?.order ?? 0) + 10
    const ok = await attempt(t, () => save.run({ pipeline, key: s?.key ?? keyFrom(labels.en, stages.map((x) => x.key)), sortOrder: order, probability: p, kind, labels: filled(labels) }), t('saved'))
    setBusy(false)
    if (ok) onClose()
  }
  return (
    <Dialog
      open={value !== null}
      title={value?.stage ? t('editStage') : t('newStage')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" loading={busy} disabled={!labels.en.trim() || bad}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <LabelFields labels={labels} onChange={setLabels} />
          <Select label={t('stageKind')} value={kind} options={STAGE_KINDS.map((k) => ({ value: k, label: t(KIND_KEYS[k]) }))} onChange={(v) => setKind(v as StageKind)} />
          <TextField label={t('probability')} type="number" min="0" max="100" suffix="%" value={probability} error={bad ? t('probabilityInvalid') : undefined} onChange={setProbability} />
        </Stack>
      </Form>
    </Dialog>
  )
}

function CustomerNumbers() {
  const { t } = useCrm()
  const settings = useCollection(app, 'crmSettings', { limit: 1 })
  const save = useAction(app, 'setCustomerNumberStart')
  const row = settings.items[0]
  const [start, setStart] = useState('')
  useEffect(() => {
    if (row) setStart(String(row.customerNumberStart))
  }, [row?.customerNumberStart])
  const n = Number(start)
  const bad = !Number.isInteger(n) || n < 1
  return (
    <Section title={t('customerNumbers')} description={t('customerNumbersHint')}>
      <Form onSubmit={() => !bad && void attempt(t, () => save.run({ start: n }), t('saved'))}>
        <Stack gap="sm">
          <TextField label={t('customerNumberStart')} type="number" min="1" step="1" value={start} placeholder="10000" error={start && bad ? t('customerNumberStartInvalid') : undefined} onChange={setStart} />
          {row ? (
            <Text size="sm" tone="muted">
              {t('nextCustomerNumber', { number: String(row.nextCustomerNumber) })}
            </Text>
          ) : null}
          <Stack direction="horizontal" justify="end">
            <Button variant="primary" type="submit" disabled={bad || !start}>
              {t('save')}
            </Button>
          </Stack>
        </Stack>
      </Form>
    </Section>
  )
}

function AppAccess() {
  const { t } = useCrm()
  const { data, loading } = useReadAction<{ apps: Array<{ id: string; name: string }>; readers: string[]; callers: string[] }>(app, 'appAccessChoices', {}, { collections: ['readerGrants'] })
  const save = useAction(app, 'saveReaderGrants')
  if (loading && !data) return <Skeleton variant="list" lines={2} />
  const options = (data?.apps ?? []).map((a) => ({ value: a.id, label: a.name }))
  return (
    <Section title={t('appAccess')} description={t('appAccessHint')}>
      {options.length ? (
        <Properties>
          <Property label={t('readerApps')} type="multi-select" value={data?.readers ?? []} options={options} placeholder={t('noApps')} onChange={(v) => void attempt(t, () => save.run({ readers: Array.isArray(v) ? v : [] }), t('saved'))} />
          <Property label={t('callerApps')} type="multi-select" value={data?.callers ?? []} options={options} placeholder={t('noApps')} onChange={(v) => void attempt(t, () => save.run({ callers: Array.isArray(v) ? v : [] }), t('saved'))} />
        </Properties>
      ) : (
        <Text tone="muted">{t('noOtherApps')}</Text>
      )}
    </Section>
  )
}
