import { useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Button, Checkbox, Dialog, EmptyState, Form, notify, Page, PeopleField, Section, Select, Stack, Table, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { localDay } from '../../shared/day'
import { MAPPING_TABLES, READABLE_PARTS, type MappingTable, type ReadablePart } from '../../shared/exports'
import { DEFAULTS, PRORATION, RELATIONSHIPS, settingsOn, VARIABLE_ITEMS, type Proration, type Settings, type VariableItems } from '../../shared/settings'
import type { Key } from '../../shared/strings'
import type { Values } from '../../rules/fields'
import { changedOf, FieldsForm } from '../fields'
import { Help, PayrollOnly } from '../help'
import { attempt, countryName, formatDate, RULES_TEXT, useHrNames, useRoles, useT, type HrNameOf } from '../i18n'
import { missingEmployer, SetupChecklist } from '../setup'
import { ReviewBanner, type Entity } from './home'
import { RulesButton } from './rules'

const relKey = (r: string) => `relationship_${r.replace(/-/g, '_')}` as Key
const variableKey = (v: VariableItems) => `variable_${v.replace(/-/g, '_')}` as Key
const prorationKey = (p: Proration) => `proration_${p.replace(/-/g, '_')}` as Key
const RULES_SHORT = { reviewed: 'rulesShort_reviewed', 'not-reviewed': 'rulesShort_notReviewed', 'no-rules': 'rulesShort_none', 'no-country': 'rulesShort_noCountry' } as const satisfies Record<keyof typeof RULES_TEXT, Key>
const tableKey = (x: string) => `table_${x.replace(/-/g, '_')}` as Key
const kindKey = (k: string) => `componentKind_${k === 'other' ? 'otherValue' : k.replace(/-/g, '_')}` as Key

/**
 * What a mapped source is, in the person's words where the app knows them: base pay, hours, a pay component, a
 * nationality, a cost centre. A key HR Leave, HR Time or HR Core gives (an absence type, a Time field, an exit type)
 * stays as the export report names it, after its kind in words.
 */
export function mappingSourceText(t: ReturnType<typeof useT>['t'], source: string, locale: string, hr: HrNameOf): string {
  const [kind, ...rest] = source.split(':')
  const value = rest.join(':')
  if (kind === 'base') return value ? `${t('basePay')} (${hr('compensation', 'interval', value, t(`interval_${value}` as Key))})` : t('basePay')
  if (kind === 'hours') return t('mappedHours')
  if (kind === 'component') {
    const [k, ...name] = value.split(':')
    return `${t('mappedComponent')}: ${hr('payComponent', 'kind', k ?? '', t(kindKey(k ?? '')))}${name.length ? `, ${name.join(':')}` : ''}`
  }
  if (kind === 'nationality') return `${t('mappedNationality')}: ${countryName(value, locale)}`
  if (kind === 'cost') return `${t('table_cost_centre')} ${value}`
  if (kind === 'absence') return `${t('mappedAbsence')}: ${value}`
  if (kind === 'time') return `${t('source_time')}: ${value}`
  if (kind === 'exit') return `${t('mappedExit')}: ${hr('employment', 'exitType', value, value)}`
  return source
}

function SettingsDialog({ entity, current, onClose }: { entity: Entity; current: Settings; onClose: () => void }) {
  const { t } = useT()
  const hr = useHrNames()
  const save = useAction(app, 'saveSettings')
  const [validFrom, setValidFrom] = useState(() => localDay(entity.timeZone))
  const [notOnPayroll, setNotOnPayroll] = useState<string[]>(current.notOnPayroll)
  const [variableItems, setVariableItems] = useState<VariableItems>(current.variableItems)
  const [payDay, setPayDay] = useState(current.payDay ? String(current.payDay) : '')
  const [reminderDay, setReminderDay] = useState(current.reminderDay ? String(current.reminderDay) : '')
  const [proration, setProration] = useState<Proration>(current.proration)
  const [fourEyes, setFourEyes] = useState(current.fourEyes)
  const [note, setNote] = useState('')
  async function submit() {
    const ok = await attempt(t, () =>
      save.run({ legalEntity: entity.ref, validFrom, notOnPayroll, variableItems, ...(payDay ? { payDay: Number(payDay) } : {}), ...(reminderDay ? { reminderDay: Number(reminderDay) } : {}), proration, fourEyes, note }),
    )
    if (ok) onClose()
  }
  return (
    <Dialog
      open
      title={t('payrollSettingsOf', { name: entity.name })}
      description={t('payrollSettingsHint')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={save.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
        <TextField label={t('validFrom')} description={t('validFromHint')} type="date" value={validFrom} onChange={setValidFrom} />
        <Stack direction="horizontal" wrap gap="md">
          <TextField label={t('payDay')} description={t(entity.country === 'PL' ? 'payDayHintPL' : 'payDayHint')} type="number" min="1" max="31" value={payDay} onChange={setPayDay} />
          <TextField label={t('reminderDay')} description={t('reminderDayHint')} type="number" min="1" max="28" value={reminderDay} onChange={setReminderDay} />
        </Stack>
        <Stack gap="xs">
          <Checkbox label={t('fourEyes')} checked={fourEyes} onChange={setFourEyes} />
          <Text tone="muted" size="sm">{t('fourEyesHint')}</Text>
        </Stack>
        <Stack gap="xs">
          <Select label={t('variableItems')} value={variableItems} options={VARIABLE_ITEMS.map((v) => ({ value: v, label: t(variableKey(v)) }))} onChange={(v) => setVariableItems(v as VariableItems)} />
          <Text tone="muted">{t('variableItemsHint')}</Text>
        </Stack>
        <Stack gap="xs">
          <Select label={t('proration')} value={proration} options={PRORATION.map((p) => ({ value: p, label: t(prorationKey(p)) }))} onChange={(p) => setProration(p as Proration)} />
          <Text tone="muted">{t('prorationHint')}</Text>
        </Stack>
        <Stack gap="sm">
          <Text weight="medium">{t('notOnPayroll')}</Text>
          <Text tone="muted">{t('notOnPayrollHint')}</Text>
          {RELATIONSHIPS.map((r) => (
            <Checkbox key={r} label={hr('employment', 'relationship', r, t(relKey(r)))} checked={notOnPayroll.includes(r)} onChange={(on) => setNotOnPayroll((all) => (on ? [...all, r] : all.filter((x) => x !== r)))} />
          ))}
        </Stack>
        <TextField label={t('note')} description={t('settingsNoteHint')} multiline value={note} onChange={setNote} />
        </Stack>
      </Form>
    </Dialog>
  )
}

function EmployerDialog({ entity, current, onClose }: { entity: Entity; current: Values; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveEmployer')
  const [validFrom, setValidFrom] = useState(() => localDay(entity.timeZone))
  const [values, setValues] = useState<Values>(current)
  const [note, setNote] = useState('')
  async function submit() {
    if (await attempt(t, () => save.run({ legalEntity: entity.ref, validFrom, values: changedOf(current, values), note }))) onClose()
  }
  return (
    <Dialog
      open
      title={t('employerNumbersOf', { name: entity.name })}
      description={t(entity.country === 'DE' ? 'employerNumbersHintDE' : entity.country === 'PL' ? 'employerNumbersHintPL' : 'employerNumbersHint')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onPress={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" type="submit" loading={save.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <TextField label={t('validFrom')} description={t('validFromHint')} type="date" value={validFrom} onChange={setValidFrom} />
        <FieldsForm t={t} defs={entity.employerFields} values={values} onChange={setValues} locations={entity.locations} />
        <TextField label={t('note')} multiline value={note} onChange={setNote} />
      </Form>
    </Dialog>
  )
}

/** Who does payroll for this legal entity only, and who is its tax advisor or accounting office (section 13). */
function TeamDialog({ entity, onClose }: { entity: Entity; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveTeam')
  const invite = useAction(app, 'inviteAdvisor')
  const { items } = useCollection(app, 'teams', { where: { legalEntity: entity.ref }, limit: 5 })
  const [payroll, setPayroll] = useState<string[] | null>(null)
  const [advisors, setAdvisors] = useState<string[] | null>(null)
  const [email, setEmail] = useState('')
  const current = (kind: string) => [...(items.find((x) => x.kind === kind)?.people ?? [])]
  return (
    <Dialog open size="lg" title={t('teamsOf', { name: entity.name })} description={t('teamsHint')} onClose={onClose}>
      <Stack gap="lg">
        <Section title={t('payrollTeam')} description={t('payrollTeamHint')} actions={<Help terms={['payrollTeam']} />}>
          <Stack gap="sm">
            <PeopleField label={t('payrollTeam')} value={payroll ?? current('payroll')} onChange={setPayroll} />
            <Stack direction="horizontal" justify="end">
              <Button variant="secondary" onPress={() => void attempt(t, () => save.run({ legalEntity: entity.ref, kind: 'payroll', people: payroll ?? current('payroll') }))}>
                {t('save')}
              </Button>
            </Stack>
          </Stack>
        </Section>
        <Section title={t('advisors')} description={t('advisorsHint')} actions={<Help terms={['advisor']} />}>
          <Stack gap="md">
            <PeopleField label={t('advisors')} value={advisors ?? current('advisor')} onChange={setAdvisors} />
            <Stack direction="horizontal" justify="end">
              <Button variant="secondary" onPress={() => void attempt(t, () => save.run({ legalEntity: entity.ref, kind: 'advisor', people: advisors ?? current('advisor') }))}>
                {t('save')}
              </Button>
            </Stack>
            <Form onSubmit={() => void attempt(t, () => invite.run({ legalEntity: entity.ref, email })).then((ok) => ok && setEmail(''))}>
              <TextField label={t('inviteAdvisor')} description={t('inviteAdvisorHint')} type="email" value={email} onChange={setEmail} />
              <Button variant="secondary" type="submit" loading={invite.loading}>
                {t('invite')}
              </Button>
            </Form>
          </Stack>
        </Section>
      </Stack>
    </Dialog>
  )
}

/** What a legal entity's files carry: the parts of the readable file (payroll admins) and the advisor's numbers (payroll roles). */
function ExportDialog({ entity, current, admin, onClose }: { entity: Entity; current: Settings; admin: boolean; onClose: () => void }) {
  const { t, locale } = useT()
  const hr = useHrNames()
  const saveMapping = useAction(app, 'saveMapping')
  const saveParts = useAction(app, 'exportColumns')
  const { items } = useCollection(app, 'mappings', { where: { legalEntity: entity.ref }, limit: 500 })
  const [parts, setParts] = useState<ReadablePart[]>(current.exportColumns.length ? [...current.exportColumns] : [...READABLE_PARTS])
  const [table, setTable] = useState<MappingTable>('wage-type')
  const [source, setSource] = useState('')
  const [target, setTarget] = useState('')
  return (
    <Dialog open size="lg" title={t('exportSettingsOf', { name: entity.name })} description={t('exportSettingsHint')} onClose={onClose}>
      <Stack gap="lg">
        <Section title={t('mappings')} description={t('mappingsHint')} actions={<Help terms={['mapping', 'datevLodas']} />}>
          <Stack gap="md">
            {items.length > 0 ? (
              <Table
                columns={[
                  { key: 'table', label: t('mappingTable') },
                  { key: 'source', label: t('mappingSource') },
                  { key: 'target', label: t('mappingTarget'), width: 'sm' },
                ]}
                rows={items.map((m) => ({ id: m.id, table: t(tableKey(m.table)), source: mappingSourceText(t, m.source, locale, hr), target: m.target }))}
                rowActions={[{ id: 'remove', label: t('remove'), icon: 'trash' }]}
                onRowAction={(d) => {
                  const m = items.find((x) => x.id === d.rowId)
                  if (m) void attempt(t, () => saveMapping.run({ legalEntity: entity.ref, table: m.table, source: m.source, target: '' }))
                }}
              />
            ) : (
              <EmptyState icon="list" title={t('noMappings')} description={t('noMappingsHint')} />
            )}
            <Form onSubmit={() => void attempt(t, () => saveMapping.run({ legalEntity: entity.ref, table, source, target })).then((ok) => ok && (setSource(''), setTarget('')))}>
              <Stack direction="horizontal" wrap gap="md">
                <Select label={t('mappingTable')} value={table} options={MAPPING_TABLES.map((x) => ({ value: x, label: t(tableKey(x)) }))} onChange={(v) => setTable(v as MappingTable)} />
                <TextField label={t('mappingSource')} description={t(`mappingSourceHint_${table.replace(/-/g, '_')}` as Key)} value={source} onChange={setSource} />
                <TextField label={t('mappingTarget')} description={t('mappingTargetHint')} value={target} onChange={setTarget} />
              </Stack>
              <Button variant="secondary" type="submit" loading={saveMapping.loading}>
                {t('addMapping')}
              </Button>
            </Form>
          </Stack>
        </Section>
        {admin && (
          <Section title={t('readableParts')} description={t('readablePartsHint')} actions={<Help terms={['readableParts', 'readable']} />}>
            <Form onSubmit={() => void attempt(t, () => saveParts.run({ legalEntity: entity.ref, validFrom: localDay(entity.timeZone), parts }))}>
              <Stack gap="sm">
                {READABLE_PARTS.map((p) => (
                  <Checkbox key={p} label={t(`part_${p}` as Key)} checked={parts.includes(p)} onChange={(on) => setParts((all) => (on ? [...all, p] : all.filter((x) => x !== p)))} />
                ))}
                <Stack direction="horizontal" justify="end">
                  <Button variant="secondary" type="submit" loading={saveParts.loading}>
                    {t('save')}
                  </Button>
                </Stack>
              </Stack>
            </Form>
          </Section>
        )}
      </Stack>
    </Dialog>
  )
}

type NamedApp = { id: string; name: string; asks: boolean; allowed: boolean }
const CONNECTIONS = [
  { key: 'facts', allow: 'allowApp', label: 'factsReaders' },
  { key: 'exit', allow: 'allowExitReader', label: 'exitReaders' },
  { key: 'proposal', allow: 'allowProposer', label: 'proposers' },
] as const

/**
 * The other apps a payroll admin lets in, one row per app and one column per contract it may use: payroll facts
 * (payroll-facts@1, e.g. HR Time), the exit (payroll-exit@1, e.g. HR Offboarding) and handing in data
 * (payroll-proposal@1, e.g. HR Onboarding). Each is a list of its own; no app is in one unless ticked here.
 */
function Connections() {
  const { t, locale } = useT()
  const facts = useReadAction<{ allowed: string[]; asking: { id: string; name: string }[] }>(app, 'askingApps', {}, { collections: ['connections'] })
  const exit = useReadAction<{ items: NamedApp[] }>(app, 'exitReaderApps', {}, { collections: ['connections'] })
  const proposal = useReadAction<{ items: NamedApp[] }>(app, 'proposerApps', {}, { collections: ['connections'] })
  const allow = { facts: useAction(app, 'allowApp'), exit: useAction(app, 'allowExitReader'), proposal: useAction(app, 'allowProposer') }
  const offered: Record<(typeof CONNECTIONS)[number]['key'], NamedApp[]> = {
    facts: [...(facts.data?.asking ?? []).map((a) => ({ ...a, asks: true, allowed: (facts.data?.allowed ?? []).includes(a.id) })), ...(facts.data?.allowed ?? []).filter((id) => !(facts.data?.asking ?? []).some((a) => a.id === id)).map((id) => ({ id, name: '', asks: false, allowed: true }))],
    exit: exit.data?.items ?? [],
    proposal: proposal.data?.items ?? [],
  }
  const names = new Map<string, string>()
  // An app allowed earlier that no longer asks has no name to show: it says so instead of its id.
  for (const list of Object.values(offered)) for (const a of list) if (!names.get(a.id)) names.set(a.id, a.name || t('appNoLongerAsks'))
  const apps = [...names].sort((a, b) => a[1].localeCompare(b[1], locale))
  return (
    <Section title={t('connections')} description={t('connectionsHint')} actions={<Help terms={['factsReaders', 'exitReaders', 'proposers', 'proposalFromApps']} />}>
      {apps.length ? (
        <Table
          columns={[{ key: 'name', label: t('app') }, ...CONNECTIONS.map((c) => ({ key: c.key, label: t(c.label), type: 'checkbox' as const, editor: { type: 'checkbox' as const }, width: 'md' as const }))]}
          rows={apps.map(([id, name]) => ({ id, name, ...Object.fromEntries(CONNECTIONS.map((c) => [c.key, offered[c.key].some((a) => a.id === id && a.allowed)])) }))}
          onCellChange={({ rowId, key, value }) => {
            const c = CONNECTIONS.find((x) => x.key === key)
            if (!c) return
            if (value === true && !offered[c.key].some((a) => a.id === rowId)) {
              void notify({ message: t('appDoesNotAsk', { app: names.get(rowId) ?? rowId }), tone: 'warning' })
              return
            }
            void attempt(t, () => allow[c.key].run({ app: rowId, allowed: value === true }))
          }}
        />
      ) : (
        <EmptyState icon="grid" title={t('noConnections')} description={t('noConnectionsHint')} />
      )}
    </Section>
  )
}

type Dialogs = { kind: 'settings' | 'employer' | 'team' | 'export'; entity: string } | null

const AREAS = ['entities', 'connections'] as const
type Area = (typeof AREAS)[number]
const isArea = (v: string | undefined): v is Area => (AREAS as readonly string[]).includes(v ?? '')

/**
 * Payroll's settings in two areas at their own addresses, as in HR Leave and HR Time: the legal entities with their
 * payroll settings first, the connections to other apps last. So every step of the setup checklist opens its place.
 */
export function SettingsPage({ params }: { params?: Record<string, string> }) {
  const { t, locale } = useT()
  const navigate = useNavigate()
  const { admin, payroll, loading } = useRoles()
  const [open, setOpen] = useState<Dialogs>(null)
  const { items: employers } = useCollection(app, 'employers', { orderBy: { field: 'validFrom', direction: 'desc' }, limit: 500 })
  const { items: teams } = useCollection(app, 'teams', { limit: 500 })
  const listed = useReadAction<{ items: Entity[] }>(app, 'legalEntityList', payroll ? {} : null, { collections: ['settings'] })
  const { items: rows } = useCollection(app, 'settings', { orderBy: { field: 'validFrom', direction: 'desc' }, limit: 500 })
  const { items: setup, loading: setupLoading } = useCollection(app, 'setup', { limit: 1 })
  const finish = useAction(app, 'finishSetup')
  const setupDone = Boolean(setup[0]?.doneAt)
  const entities = listed.data?.items ?? []
  const employerOf = (e: Entity): Values => (employers.filter((r) => r.legalEntity === e.ref && r.validFrom <= localDay(e.timeZone)).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0]?.values ?? {}) as Values
  const teamOf = (e: Entity, kind: string) => [...(teams.find((x) => x.legalEntity === e.ref && x.kind === kind)?.people ?? [])]
  const chosen = entities.find((e) => e.ref === open?.entity)
  if (!loading && !payroll)
    return (
      <Page title={t('settings')} icon="settings">
        <PayrollOnly />
      </Page>
    )
  const areas = AREAS.filter((a) => a === 'entities' || admin)
  const area: Area = isArea(params?.area) && areas.includes(params.area) ? params.area : 'entities'
  return (
    <Page
      title={t('settings')}
      subtitle={t('settingsHint')}
      icon="settings"
      width="wide"
      views={areas.length > 1 ? areas.map((a) => ({ value: a, label: t(`area_${a}` as Key) })) : undefined}
      view={area}
      onViewChange={(v) => navigate(`/settings/${v}`)}
      actions={
        <Stack direction="horizontal" wrap gap="sm">
          {admin && setupDone && (
            <Button variant="ghost" icon="list" loading={finish.loading} onPress={() => void attempt(t, () => finish.run({ done: false }))}>
              {t('setupShow')}
            </Button>
          )}
          {entities.length > 0 && <RulesButton entities={entities} />}
        </Stack>
      }
    >
      <Stack gap="lg">
        {admin && !setupLoading && !setupDone && <SetupChecklist entities={entities} settingsRows={rows} employerOf={employerOf} hasTeams={teams.length > 0} onOpen={(kind, entity) => setOpen({ kind, entity })} />}
        {area === 'entities' && <ReviewBanner entities={entities} />}
        {area === 'entities' && (
          <Section title={t('legalEntities')} description={t('legalEntitiesHint')} actions={<Help terms={['countryRules', 'payDay', 'fourEyes', 'variableItems', 'proRata', 'employerNumbers', 'advisorClient']} />}>
            {entities.length ? (
              <Table
                columns={[
                  { key: 'name', label: t('legalEntity') },
                  { key: 'country', label: t('country'), width: 'sm' },
                  { key: 'rules', label: t('rules') },
                  { key: 'payDay', label: t('payDay'), width: 'sm' },
                  { key: 'fourEyes', label: t('colFourEyes'), type: 'checkbox', width: 'sm' },
                  { key: 'variable', label: t('colVariable') },
                  { key: 'proration', label: t('colProration') },
                  { key: 'employer', label: t('employerNumbers'), type: 'badge', tones: { [t('complete')]: 'success', [t('incomplete')]: 'warning' } },
                  { key: 'team', label: t('colTeam'), type: 'people' },
                  { key: 'advisors', label: t('colAdvisors'), type: 'people' },
                  { key: 'validFrom', label: t('validFrom') },
                ]}
                rows={entities.map((e) => {
                  const day = localDay(e.timeZone)
                  const s = settingsOn(rows, e.ref, day)
                  const since = rows.filter((r) => r.legalEntity === e.ref && r.validFrom <= day).map((r) => r.validFrom).sort().pop()
                  return {
                    id: e.ref,
                    name: e.name,
                    country: e.country ? countryName(e.country, locale) : t('noCountry'),
                    rules: t(RULES_SHORT[e.rules]),
                    payDay: s.payDay ? String(s.payDay) : '—',
                    fourEyes: s.fourEyes,
                    variable: t(variableKey(s.variableItems)),
                    proration: t(prorationKey(s.proration)),
                    employer: missingEmployer(e, employerOf(e)).length ? t('incomplete') : t('complete'),
                    team: teamOf(e, 'payroll'),
                    advisors: teamOf(e, 'advisor'),
                    validFrom: since ? formatDate(since, locale) : t('defaults'),
                  }
                })}
                rowMenu={[
                  ...(admin ? [{ id: 'settings', label: t('editSettings'), icon: 'edit' }, { id: 'employer', label: t('employerNumbers'), icon: 'building' }, { id: 'team', label: t('teams'), icon: 'users' }] : []),
                  { id: 'export', label: t('exportSettings'), icon: 'download' },
                ]}
                onRowAction={(d) => setOpen({ kind: d.actionId as NonNullable<Dialogs>['kind'], entity: d.rowId })}
              />
            ) : (
              <EmptyState icon="building" title={t('noEntities')} description={t('noEntitiesHint')} />
            )}
          </Section>
        )}
        {area === 'connections' && <Connections />}
      </Stack>
      {chosen && open?.kind === 'settings' && <SettingsDialog entity={chosen} current={settingsOn(rows, chosen.ref, localDay(chosen.timeZone)) ?? DEFAULTS} onClose={() => setOpen(null)} />}
      {chosen && open?.kind === 'employer' && <EmployerDialog entity={chosen} current={employerOf(chosen)} onClose={() => setOpen(null)} />}
      {chosen && open?.kind === 'team' && <TeamDialog entity={chosen} onClose={() => setOpen(null)} />}
      {chosen && open?.kind === 'export' && <ExportDialog entity={chosen} current={settingsOn(rows, chosen.ref, localDay(chosen.timeZone))} admin={admin} onClose={() => setOpen(null)} />}
    </Page>
  )
}
