import { useEffect, useState, type ReactNode } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, EmptyState, Form, Heading, Page, PeopleField, Section, Select, Skeleton, Stack, Switch, Table, Text, TextField, useNavigate } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { cleanCheckups } from '../../shared/legal-facts'
import { MAX_WEEKS, RELATIONSHIPS, WEEKDAYS, WORKING_TIME_KINDS, rotationOf, weekFigures, weeksOf, type WeekHours } from '../../shared/hr'
import { attempt, formatDate, formatDayMonth, formatHours, teamPaths, useHr, useHrSide, type Rec } from '../hr'
import { pluralKey, useT, type Key } from '../i18n'
import { Help, needOf, skipOf, type Area } from '../help'
import { picked, shown } from '../select'
import { SetupChecklist } from '../components/setup-checklist'
import { AppAccess } from '../components/reader-apps'
import { boolOf, DialogActions, factOf, OPEN_FACTS, type OpenFact } from '../components/legal-entity-dialog'
import { GenderFigures } from '../components/gender-figures'
import { AccessEndSettings } from '../components/access-end'
import { WorkspaceTeams } from '../components/workspace-teams'
import { WorkspaceGroups } from '../components/workspace-groups'
import { Reminders } from '../components/reminders'
import { Representation } from '../components/representation'

const DAY_KEYS = { hoursMon: 'mon', hoursTue: 'tue', hoursWed: 'wed', hoursThu: 'thu', hoursFri: 'fri', hoursSat: 'sat', hoursSun: 'sun' } as const
const SHARES = ['0', '0.5', '1'] as const
const CHECKUP_MODES = ['open', 'none', 'these'] as const
type CheckupMode = (typeof CHECKUP_MODES)[number]

/** The parts of the settings, in the order the page shows them; each also opens on its own page from the setup checklist. */
export const SETTINGS_PARTS = ['hr-teams', 'access-end', 'representation', 'job-titles', 'job-catalog', 'cost-centres', 'templates', 'company-days', 'reminders', 'retention', 'gender-figures', 'workspace-teams', 'workspace-groups', 'app-access'] as const
export type SettingsPart = (typeof SETTINGS_PARTS)[number]
const isPart = (v: string | undefined): v is SettingsPart => (SETTINGS_PARTS as readonly string[]).includes(v ?? '')

/** The groups the parts are shown in: who may do what, lists and days, records, and the connections last (Till, 2026-12-09). */
const GROUPS: { title: Key; parts: SettingsPart[]; hrOnly?: true }[] = [
  { title: 'whoMayDoWhat', parts: ['hr-teams', 'access-end'] },
  { title: 'groupHrLists', parts: ['representation', 'job-titles', 'job-catalog', 'cost-centres', 'templates', 'company-days'] },
  { title: 'groupRecords', parts: ['reminders', 'retention', 'gender-figures'], hrOnly: true },
  { title: 'groupConnections', parts: ['workspace-teams', 'workspace-groups', 'app-access'], hrOnly: true },
]
const HR_ONLY: readonly SettingsPart[] = ['access-end', 'reminders', 'retention', 'gender-figures', 'workspace-teams', 'workspace-groups', 'app-access']

export function SettingsPage({ params }: { params: Record<string, string> }) {
  const { t, locale, lang } = useT()
  const { hr } = useHr()
  const hrSide = useHrSide()
  const navigate = useNavigate()
  const part = isPart(params.part) ? params.part : null
  const entities = useCollection(app, 'legalEntities', { orderBy: { field: 'createdAt' }, limit: 500 })
  const days = useCollection(app, 'companyDays', { orderBy: { field: 'date' }, limit: 500 })
  const templates = useCollection(app, 'workingTimeTemplates', { orderBy: { field: 'name' }, limit: 500 })
  const weekRows = useCollection(app, 'templateWeeks', { limit: 500 })
  const locations = useCollection(app, 'locations', { orderBy: { field: 'name' }, limit: 500 })
  const teams = useCollection(app, 'teams', { orderBy: { field: 'name' }, limit: 500 })
  const removeDay = useAction(app, 'deleteCompanyDay')
  const removeTemplate = useAction(app, 'deleteTemplate')
  const costCenters = useCollection(app, 'costCenters', { orderBy: { field: 'code' }, limit: 500 })
  const jobTitles = useCollection(app, 'jobTitles', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const removeCostCenter = useAction(app, 'deleteCostCenter')
  const removeJobTitle = useAction(app, 'deleteJobTitle')
  const jobFamilies = useCollection(app, 'jobFamilies', { orderBy: { field: 'name', direction: 'asc' }, limit: 500 })
  const jobLevels = useCollection(app, 'jobLevels', { orderBy: { field: 'track' }, limit: 500 })
  const removeJobFamily = useAction(app, 'deleteJobFamily')
  const removeJobLevel = useAction(app, 'deleteJobLevel')
  const [jobFamily, setJobFamily] = useState<Rec<'jobFamilies'> | 'new' | null>(null)
  const [jobLevel, setJobLevel] = useState<Rec<'jobLevels'> | 'new' | null>(null)
  const levels = [...jobLevels.items].sort((a, b) => a.track.localeCompare(b.track, locale) || a.rank - b.rank)
  const familyName = new Map(jobFamilies.items.map((f) => [f.id, f.name]))
  const levelText = new Map(levels.map((l) => [l.id, levelLabel(l.track, l.name, l.grade)]))
  const hrTeams = useCollection(app, 'hrTeams', { orderBy: { field: 'name' }, limit: 200 })
  const removeHrTeam = useAction(app, 'deleteHrTeam')
  const [hrTeam, setHrTeam] = useState<Rec<'hrTeams'> | 'new' | null>(null)
  const [costCenter, setCostCenter] = useState<Rec<'costCenters'> | 'new' | null>(null)
  const [jobTitle, setJobTitle] = useState<Rec<'jobTitles'> | 'new' | null>(null)
  const entityName = new Map(entities.items.map((e) => [e.id, e.name]))
  const [day, setDay] = useState<Rec<'companyDays'> | 'new' | null>(null)
  const [template, setTemplate] = useState<Rec<'workingTimeTemplates'> | 'new' | null>(null)
  const locationName = new Map(locations.items.map((l) => [l.id, l.name]))
  const del = [{ id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const }]
  const setup = useCollection(app, 'setup', { limit: 1 })
  const finish = useAction(app, 'finishSetup')
  const setupDone = Boolean(setup.items[0]?.doneAt)
  const actions = (area: Area, label: string, onPress: () => void) => (
    <Stack direction="horizontal" gap="sm" align="center">
      <Help area={area} />
      {hr ? (
        <Button icon="add" onPress={onPress}>
          {label}
        </Button>
      ) : null}
    </Stack>
  )
  // Rows open their dialog for HR; others read the same table.
  const editing = <T,>(items: readonly (T & { id: string })[], open: (item: T) => void) => (hr ? (id: string) => {
    const found = items.find((x) => x.id === id)
    if (found) open(found)
  } : undefined)

  if (hrSide === null) {
    return (
      <Page title={t('settings')} icon="settings">
        <Skeleton lines={6} />
      </Page>
    )
  }
  // Employees and managers have nothing to set here; their own data is on their page.
  if (!hrSide) {
    return (
      <Page title={t('settings')} icon="settings">
        <EmptyState icon="lock" title={t('settingsForHr')} description={t('settingsForHrHint')} />
      </Page>
    )
  }

  const parts: Record<SettingsPart, ReactNode> = {
    representation: <Representation hr={hr} />,
    'hr-teams': (
      <Section title={t('hrTeams')} description={t('hrTeamsHint')} actions={actions('hrTeams', t('newHrTeam'), () => setHrTeam('new'))}>
        {hrTeams.items.length ? (
          <Table
            columns={[
              { key: 'name', label: t('name') },
              { key: 'covers', label: t('hrTeamCovers') },
              { key: 'rights', label: t('hrTeamRights'), type: 'tag' },
              { key: 'people', label: t('people'), type: 'number' },
            ]}
            rows={hrTeams.items.map((team) => ({
              id: team.id,
              name: team.name,
              covers: team.everywhere ? t('wholeCompany') : [...(team.legalEntities ?? []).map((id) => entityName.get(id)), ...(team.locations ?? []).map((id) => locationName.get(id))].filter(Boolean).join(', '),
              rights: (['exits', 'personalDetails', 'pay', 'deletion', 'imports'] as const).filter((r) => team[r]).map((r) => t(`right_${r}`)),
              people: (team.people ?? []).length,
            }))}
            onRowPress={editing(hrTeams.items, setHrTeam)}
            rowMenu={hr ? del : undefined}
            onRowAction={({ rowId }) => void attempt(() => removeHrTeam.run({ team: rowId }))}
          />
        ) : (
          <EmptyState icon="users" title={t('noHrTeams')} description={t(needOf('hrTeams'))} />
        )}
      </Section>
    ),
    'access-end': <AccessEndSettings />,
    'job-titles': (
      <Section title={t('jobTitles')} description={t('jobTitlesHint')} actions={actions('jobTitles', t('newJobTitle'), () => setJobTitle('new'))}>
        {jobTitles.items.length ? (
          <Table
            columns={[
              { key: 'name', label: t('jobTitle') },
              { key: 'family', label: t('jobFamily') },
              { key: 'level', label: t('jobLevel') },
              { key: 'food', label: t('foodWork') },
              { key: 'checkups', label: t('checkups') },
            ]}
            rows={jobTitles.items.map((j) => ({
              id: j.id,
              name: j.name,
              family: (j.family && familyName.get(j.family)) ?? '',
              level: j.level ? levelText.get(j.level) ?? '' : '',
              food: t(`fact_${factOf(j.foodWork)}`),
              checkups: j.checkups == null ? t('checkups_open') : j.checkups.length ? t(pluralKey(lang, 'checkupsCount', j.checkups.length), { n: j.checkups.length }) : t('checkups_none'),
            }))}
            onRowPress={editing(jobTitles.items, setJobTitle)}
            rowMenu={hr ? del : undefined}
            onRowAction={({ rowId }) => void attempt(() => removeJobTitle.run({ jobTitle: rowId }))}
          />
        ) : (
          <EmptyState icon="briefcase" title={t('noJobTitles')} description={t(needOf('jobTitles'))} />
        )}
      </Section>
    ),
    'job-catalog': (
      <Stack gap="lg">
        <Section title={t('jobFamilies')} description={t('jobFamiliesHint')} actions={actions('jobCatalog', t('newJobFamily'), () => setJobFamily('new'))}>
          {jobFamilies.items.length ? (
            <Table
              columns={[
                { key: 'name', label: t('jobFamily') },
                { key: 'description', label: t('description') },
                { key: 'jobs', label: t('jobTitles'), type: 'number' },
              ]}
              rows={jobFamilies.items.map((f) => ({ id: f.id, name: f.name, description: f.description ?? '', jobs: jobTitles.items.filter((j) => j.family === f.id).length }))}
              onRowPress={editing(jobFamilies.items, setJobFamily)}
              rowMenu={hr ? del : undefined}
              onRowAction={({ rowId }) => void attempt(() => removeJobFamily.run({ family: rowId }))}
            />
          ) : (
            <EmptyState icon="folder" title={t('noJobFamilies')} description={t(needOf('jobCatalog'))} />
          )}
        </Section>
        <Section title={t('jobLevels')} description={t('jobLevelsHint')} actions={actions('jobCatalog', t('newJobLevel'), () => setJobLevel('new'))}>
          {levels.length ? (
            <Table
              columns={[
                { key: 'track', label: t('careerTrack') },
                { key: 'rank', label: t('levelOrder'), type: 'number', width: 'sm' },
                { key: 'name', label: t('jobLevel') },
                { key: 'grade', label: t('grade') },
                { key: 'jobs', label: t('jobTitles'), type: 'number' },
              ]}
              rows={levels.map((l) => ({ id: l.id, track: l.track, rank: l.rank, name: l.name, grade: l.grade ?? '', jobs: jobTitles.items.filter((j) => j.level === l.id).length }))}
              onRowPress={editing(levels, setJobLevel)}
              rowMenu={hr ? del : undefined}
              onRowAction={({ rowId }) => void attempt(() => removeJobLevel.run({ level: rowId }))}
            />
          ) : (
            <EmptyState icon="layers" title={t('noJobLevels')} description={t(skipOf('jobCatalog'))} />
          )}
        </Section>
      </Stack>
    ),
    'cost-centres': (
      <Section title={t('costCenters')} description={t('costCentersHint')} actions={actions('costCenters', t('newCostCenter'), () => setCostCenter('new'))}>
        {costCenters.items.length ? (
          <Table
            columns={[
              { key: 'code', label: t('code'), width: 'sm' },
              { key: 'name', label: t('name') },
              { key: 'entity', label: t('legalEntity') },
            ]}
            rows={costCenters.items.map((c) => ({ id: c.id, code: c.code, name: c.name ?? '', entity: c.legalEntity ? (entityName.get(c.legalEntity) ?? '') : t('allEntities') }))}
            onRowPress={editing(costCenters.items, setCostCenter)}
            rowMenu={hr ? del : undefined}
            onRowAction={({ rowId }) => void attempt(() => removeCostCenter.run({ costCenter: rowId }))}
          />
        ) : (
          <EmptyState icon="hash" title={t('noCostCenters')} description={t(needOf('costCenters'))} />
        )}
      </Section>
    ),
    templates: (
      <Section title={t('templates')} description={t('templatesHint')} actions={actions('templates', t('newTemplate'), () => setTemplate('new'))}>
        {templates.items.length ? (
          <Table
            columns={[
              { key: 'name', label: t('name') },
              { key: 'hours', label: t('hoursAWeek') },
              { key: 'kind', label: t('kind') },
              { key: 'leave', label: t('leaveEntitlement'), type: 'number' },
              ...(entities.items.length > 1 ? [{ key: 'entity', label: t('legalEntity') }] : []),
              { key: 'isDefault', label: t('defaultTemplate'), type: 'checkbox' as const },
            ]}
            rows={templates.items.map((w) => ({
              id: w.id,
              name: w.name,
              hours: [formatHours(weekFigures(weeksOf(w, rotationOf(weekRows.items.filter((r) => r.template === w.id)))).weeklyHours, locale), (w.weeks ?? 1) > 1 ? t(pluralKey(lang, 'weekPattern', w.weeks!), { n: w.weeks! }) : null].filter(Boolean).join(' · '),
              kind: t(`kind_${w.kind}`),
              leave: w.leaveEntitlement ?? null,
              entity: w.legalEntity ? (entityName.get(w.legalEntity) ?? '') : t('allEntities'),
              isDefault: Boolean(w.isDefault),
            }))}
            onRowPress={editing(templates.items, setTemplate)}
            rowMenu={hr ? del : undefined}
            onRowAction={({ rowId }) => void attempt(() => removeTemplate.run({ template: rowId }))}
          />
        ) : (
          <EmptyState icon="clock" title={t('noTemplates')} description={t(needOf('templates'))} />
        )}
      </Section>
    ),
    'company-days': (
      <Section title={t('companyDays')} description={t('companyDaysHint')} actions={actions('companyDays', t('newCompanyDay'), () => setDay('new'))}>
        {days.items.length ? (
          <Table
            columns={[
              { key: 'name', label: t('name') },
              { key: 'when', label: t('whenColumn') },
              { key: 'share', label: t('shareWorked') },
              { key: 'location', label: t('location') },
            ]}
            rows={days.items.map((d) => ({
              id: d.id,
              name: d.name,
              when: d.yearly ? `${formatDayMonth(d.date, locale)}, ${t('everyYearFrom', { year: d.date.slice(0, 4) })}` : formatDate(d.date, locale),
              share: t(`share_${shareKey(d.workShare)}`, { p: formatHours(d.workShare * 100, locale) }),
              location: d.location ? (locationName.get(d.location) ?? '') : t('allLocations'),
            }))}
            onRowPress={editing(days.items, setDay)}
            rowMenu={hr ? del : undefined}
            onRowAction={({ rowId }) => void attempt(() => removeDay.run({ day: rowId }))}
          />
        ) : (
          <EmptyState icon="calendar" title={t('noCompanyDays')} description={t(needOf('companyDays'))} />
        )}
      </Section>
    ),
    reminders: <Reminders employee={null} privateDates />,
    retention: <RetentionSection />,
    'gender-figures': <GenderFigures />,
    'workspace-teams': <WorkspaceTeams />,
    'workspace-groups': <WorkspaceGroups />,
    // Connecting HR Core to other apps comes last, below all of HR Core's own settings (Till, 2026-12-09).
    'app-access': <AppAccess />,
  }
  const shownTo = (p: SettingsPart) => hr || !HR_ONLY.includes(p)

  return (
    <Page
      title={t('settings')}
      icon="settings"
      {...(part ? { breadcrumbs: [{ label: t('settings'), path: '/settings' }] } : {})}
      actions={
        part ? (
          <Button icon="arrow-left" onPress={() => navigate('/settings')}>
            {t('allSettings')}
          </Button>
        ) : hr && setupDone ? (
          <Button variant="ghost" icon="list" loading={finish.loading} onPress={() => void attempt(() => finish.run({ done: false }))}>
            {t('setupShow')}
          </Button>
        ) : undefined
      }
    >
      {part ? (
        <Stack gap="lg">{shownTo(part) ? parts[part] : <Text tone="muted">{t('settingsReadOnly')}</Text>}</Stack>
      ) : (
        <Stack gap="lg">
          {hr ? null : <Text tone="muted">{t('settingsReadOnly')}</Text>}
          {hr && !setup.loading && !setupDone ? <SetupChecklist /> : null}
          {GROUPS.filter((g) => hr || !g.hrOnly).map((g) => (
            <Stack key={g.title} gap="lg">
              <Heading level={2}>{t(g.title)}</Heading>
              {g.parts.filter(shownTo).map((p) => (
                <Stack key={p}>{parts[p]}</Stack>
              ))}
            </Stack>
          ))}
        </Stack>
      )}
      <HrTeamDialog team={hrTeam} entities={entities.items} locations={locations.items} teams={teams.items} onClose={() => setHrTeam(null)} />
      <DayDialog day={day} locations={locations.items} onClose={() => setDay(null)} />
      <TemplateDialog template={template} onClose={() => setTemplate(null)} />
      <CostCenterDialog costCenter={costCenter} entities={entities.items} onClose={() => setCostCenter(null)} />
      <JobTitleDialog jobTitle={jobTitle} families={jobFamilies.items} levels={levels} onClose={() => setJobTitle(null)} />
      <JobFamilyDialog family={jobFamily} onClose={() => setJobFamily(null)} />
      <JobLevelDialog level={jobLevel} tracks={[...new Set(levels.map((l) => l.track))]} onClose={() => setJobLevel(null)} />
    </Page>
  )
}

function shareKey(share: number): 'closed' | 'half' | 'full' | 'part' {
  return share === 0 ? 'closed' : share === 0.5 ? 'half' : share === 1 ? 'full' : 'part'
}

const RIGHTS = ['exits', 'personalDetails', 'pay', 'deletion', 'notes', 'export', 'imports'] as const

function HrTeamDialog({ team, entities, locations, teams, onClose }: { team: Rec<'hrTeams'> | 'new' | null; entities: readonly Rec<'legalEntities'>[]; locations: readonly Rec<'locations'>[]; teams: readonly Rec<'teams'>[]; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveHrTeam')
  const existing = team && team !== 'new' ? team : null
  // New teams may keep notes and export, as HR does; exits, personal details, pay and deletion are given on purpose.
  const empty = { name: '', people: [] as string[], everywhere: false, legalEntities: [] as string[], locations: [] as string[], teams: [] as string[], relationships: [] as string[], own: [] as string[], exits: false, personalDetails: false, pay: false, deletion: false, notes: true, export: true, imports: false }
  const [form, setForm] = useState(empty)
  useEffect(() => {
    setForm(
      existing
        ? {
            name: existing.name,
            people: [...(existing.people ?? [])],
            everywhere: Boolean(existing.everywhere),
            legalEntities: [...(existing.legalEntities ?? [])],
            locations: [...(existing.locations ?? [])],
            teams: [...(existing.teams ?? [])],
            relationships: [...(existing.relationships ?? [])],
            own: [...(existing.own ?? [])],
            exits: Boolean(existing.exits),
            personalDetails: Boolean(existing.personalDetails),
            pay: Boolean(existing.pay),
            deletion: Boolean(existing.deletion),
            notes: Boolean(existing.notes),
            export: Boolean(existing.export),
            imports: Boolean(existing.imports),
          }
        : empty,
    )
    // Filled when another team is opened, not on every live update of the open one.
  }, [team === null ? null : (existing?.id ?? 'new')])
  const toggle = (k: 'legalEntities' | 'locations' | 'teams' | 'relationships' | 'own', id: string) => (on: boolean) => setForm((f) => ({ ...f, [k]: on ? [...f[k], id] : f[k].filter((x) => x !== id) }))
  const covers = form.everywhere || form.legalEntities.length > 0 || form.locations.length > 0 || form.teams.length > 0 || form.own.length > 0
  async function submit() {
    const ok = await attempt(() => save.run({ ...(existing ? { team: existing.id } : {}), ...form, name: form.name.trim() }))
    if (ok) onClose()
  }
  return (
    <Dialog open={team !== null} size="sm" title={existing ? existing.name : t('newHrTeam')} onClose={onClose} actions={<DialogActions onClose={onClose} ready={Boolean(form.name.trim()) && covers} loading={save.loading} />}>
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('name')} value={form.name} placeholder={t('hrTeamExample')} onChange={(v) => setForm((f) => ({ ...f, name: v }))} required autoFocus />
          <PeopleField label={t('hrTeamPeople')} value={form.people} onChange={(v) => setForm((f) => ({ ...f, people: v }))} />
          <Text weight="semibold">{t('hrTeamCovers')}</Text>
          <Switch label={t('wholeCompany')} description={t('wholeCompanyHint')} checked={form.everywhere} onChange={(v) => setForm((f) => ({ ...f, everywhere: v }))} />
          {form.everywhere ? null : (
            <>
              {entities.map((e) => (
                <Switch key={e.id} label={e.name} checked={form.legalEntities.includes(e.id)} onChange={toggle('legalEntities', e.id)} />
              ))}
              {locations.map((l) => (
                <Switch key={l.id} label={l.name} description={t('location')} checked={form.locations.includes(l.id)} onChange={toggle('locations', l.id)} />
              ))}
              {teamPaths(teams).map((o) => (
                <Switch key={o.value} label={o.label} description={t('teamAndBelow')} checked={form.teams.includes(o.value)} onChange={toggle('teams', o.value)} />
              ))}
            </>
          )}
          {form.everywhere
            ? null
            : (['legalEntity', 'location', 'team'] as const).map((k) => (
                <Switch key={k} label={t(`own_${k}`)} description={t('ownHint')} checked={form.own.includes(k)} onChange={toggle('own', k)} />
              ))}
          <Text weight="semibold">{t('hrTeamOnlyFor')}</Text>
          <Text tone="muted" size="sm">
            {t('hrTeamOnlyForHint')}
          </Text>
          {RELATIONSHIPS.map((r) => (
            <Switch key={r} label={t(`rel_${r}`)} checked={form.relationships.includes(r)} onChange={toggle('relationships', r)} />
          ))}
          <Text weight="semibold">{t('hrTeamRights')}</Text>
          <Text tone="muted" size="sm">
            {t('hrTeamRightsHint')}
          </Text>
          {RIGHTS.map((r) => (
            <Switch
              key={r}
              label={t(`right_${r}`)}
              description={t(`right_${r}_hint`)}
              checked={form[r]}
              disabled={r === 'deletion' && !form.personalDetails}
              onChange={(v) => setForm((f) => ({ ...f, [r]: v, ...(r === 'personalDetails' && !v ? { deletion: false } : {}) }))}
            />
          ))}
        </Stack>
      </Form>
    </Dialog>
  )
}

/** Monday first, as calendars in Europe show the week; 0 is Sunday. */
const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const

function weekdayName(day: number, locale: string): string {
  // 2023-01-01 was a Sunday.
  return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + day)))
}

function monthName(month: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, month - 1, 1)))
}

function DayDialog({ day, locations, onClose }: { day: Rec<'companyDays'> | 'new' | null; locations: readonly Rec<'locations'>[]; onClose: () => void }) {
  const { t, locale } = useT()
  const save = useAction(app, 'saveCompanyDay')
  const existing = day && day !== 'new' ? day : null
  const [form, setForm] = useState({ date: '', name: '', share: '0.5', location: '' })
  const [yearly, setYearly] = useState(false)
  const [rule, setRule] = useState({ kind: '', month: '12', weekday: '5', nth: '1', easterOffset: '0', lastYear: '' })
  useEffect(() => {
    setRule({
      kind: existing?.rule ?? '',
      month: String(existing?.month ?? 12),
      weekday: String(existing?.weekday ?? 5),
      nth: String(existing?.nth ?? 1),
      easterOffset: String(existing?.easterOffset ?? 0),
      lastYear: existing?.lastYear ? String(existing.lastYear) : '',
    })
    setForm({ date: existing?.date ?? '', name: existing?.name ?? '', share: String(existing?.workShare ?? 0.5), location: existing?.location ?? '' })
    setYearly(Boolean(existing?.yearly))
    // Filled when another day is opened, not on every live update of the open one.
  }, [day === null ? null : (existing?.id ?? 'new')])
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  async function submit() {
    const ok = await attempt(() =>
      save.run({
        ...(existing ? { day: existing.id } : {}),
        date: form.date,
        name: form.name.trim(),
        workShare: Number(form.share),
        location: form.location || null,
        yearly,
        rule: yearly && rule.kind ? (rule.kind as 'weekday' | 'easter') : null,
        ...(yearly && rule.kind === 'weekday' ? { month: Number(rule.month), weekday: Number(rule.weekday), nth: Number(rule.nth) } : {}),
        ...(yearly && rule.kind === 'easter' ? { easterOffset: Number(rule.easterOffset) } : {}),
        lastYear: yearly && rule.lastYear.trim() ? Number(rule.lastYear) : null,
      }),
    )
    if (ok) onClose()
  }
  return (
    <Dialog
      open={day !== null}
      size="sm"
      title={existing ? existing.name : t('newCompanyDay')}
      onClose={onClose}
      actions={<DialogActions onClose={onClose} ready={Boolean(form.date && form.name.trim())} loading={save.loading} />}
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('date')} type="date" value={form.date} onChange={set('date')} required />
          <Switch label={t('everyYear')} description={t('everyYearHint')} checked={yearly} onChange={setYearly} />
          {yearly ? (
            <>
              <Select
                label={t('repeatsAs')}
                value={shown(rule.kind)}
                options={[
                  { value: shown(''), label: t('rule_date') },
                  { value: 'weekday', label: t('rule_weekday') },
                  { value: 'easter', label: t('rule_easter') },
                ]}
                onChange={(v) => setRule((r) => ({ ...r, kind: picked(v) }))}
              />
              {rule.kind === 'weekday' ? (
                <Stack direction="horizontal" gap="sm">
                  <Select label={t('which')} value={rule.nth} options={['1', '2', '3', '4', '5', '-1'].map((n) => ({ value: n, label: t(`nth_${n === '-1' ? 'last' : n}` as 'nth_1') }))} onChange={(v) => setRule((r) => ({ ...r, nth: v }))} />
                  <Select label={t('weekdayLabel')} value={rule.weekday} options={WEEKDAY_ORDER.map((d) => ({ value: String(d), label: weekdayName(d, locale) }))} onChange={(v) => setRule((r) => ({ ...r, weekday: v }))} />
                  <Select label={t('monthLabel')} value={rule.month} options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: monthName(i + 1, locale) }))} onChange={(v) => setRule((r) => ({ ...r, month: v }))} />
                </Stack>
              ) : null}
              {rule.kind === 'easter' ? (
                <TextField label={t('easterOffset')} type="number" min="-70" max="70" step="1" value={rule.easterOffset} description={t('easterOffsetHint')} onChange={(v) => setRule((r) => ({ ...r, easterOffset: v }))} />
              ) : null}
              <TextField label={t('lastYear')} type="number" min="1990" max="2200" step="1" value={rule.lastYear} placeholder={t('noEnd')} onChange={(v) => setRule((r) => ({ ...r, lastYear: v }))} />
            </>
          ) : null}
          <TextField label={t('name')} value={form.name} placeholder={t('companyDayExample')} onChange={set('name')} required />
          <Select label={t('shareWorked')} value={form.share} options={SHARES.map((s) => ({ value: s, label: t(`share_${shareKey(Number(s))}`, { p: '' }) }))} onChange={set('share')} />
          <Select
            label={t('location')}
            value={shown(form.location)}
            options={[{ value: shown(''), label: t('allLocations') }, ...locations.map((l) => ({ value: l.id, label: l.name }))]}
            onChange={(v) => set('location')(picked(v))}
          />
        </Stack>
      </Form>
    </Dialog>
  )
}

function TemplateDialog({ template, onClose }: { template: Rec<'workingTimeTemplates'> | 'new' | null; onClose: () => void }) {
  const { t, locale, lang } = useT()
  const save = useAction(app, 'saveTemplate')
  const weekRows = useCollection(app, 'templateWeeks', { where: { template: template && template !== 'new' ? template.id : '' }, limit: 20 })
  const existing = template && template !== 'new' ? template : null
  const [name, setName] = useState('')
  const [kind, setKind] = useState('fixed')
  const [hours, setHours] = useState<Record<string, string>>({})
  const [leave, setLeave] = useState('')
  const [isDefault, setIsDefault] = useState(false)
  const entities = useCollection(app, 'legalEntities', { orderBy: { field: 'createdAt' }, limit: 500 })
  const [legalEntity, setLegalEntity] = useState('')
  // Weeks 2 and on of a model that repeats over several weeks, as typed.
  const [more, setMore] = useState<Record<string, string>[]>([])
  useEffect(() => {
    setName(existing?.name ?? '')
    setKind(existing?.kind ?? 'fixed')
    setIsDefault(Boolean(existing?.isDefault))
    setLegalEntity(existing?.legalEntity ?? '')
    setHours(Object.fromEntries(WEEKDAYS.map((d, i) => [d, String(existing ? (existing[d] ?? 0) : i < 5 ? 8 : 0)])))
    setLeave(existing?.leaveEntitlement === null || existing?.leaveEntitlement === undefined ? (existing ? '' : '30') : String(existing.leaveEntitlement))
    // Filled when another template is opened, not on every live update of the open one.
  }, [template === null ? null : (existing?.id ?? 'new')])
  // Weeks 2 and on arrive after the template; filled once they are there.
  useEffect(() => {
    if (!weekRows.loading) setMore(rotationOf(weekRows.items.filter((r) => existing && r.template === existing.id)).map((w) => Object.fromEntries(WEEKDAYS.map((d) => [d, String(w[d] ?? 0)]))))
  }, [template === null ? null : (existing?.id ?? 'new'), weekRows.loading])
  const number = (v: string | undefined) => (v === undefined || v.trim() === '' ? 0 : Number(v.replace(',', '.')))
  const typed = (h: Record<string, string>) => Object.fromEntries(WEEKDAYS.map((d) => [d, number(h[d])])) as WeekHours
  const week = weekFigures([typed(hours), ...more.map(typed)]).weeklyHours
  const weekCount = more.length + 1
  const setWeeks = (n: number) => setMore((m) => (n - 1 <= m.length ? m.slice(0, n - 1) : [...m, ...Array.from({ length: n - 1 - m.length }, () => ({ ...hours }))]))
  async function submit() {
    const ok = await attempt(() =>
      save.run({
        ...(existing ? { template: existing.id } : {}),
        name: name.trim(),
        kind,
        ...Object.fromEntries(WEEKDAYS.map((d) => [d, number(hours[d])])),
        rotation: Object.fromEntries(more.map((w, i) => [String(i + 2), typed(w)])),
        leaveEntitlement: leave.trim() ? number(leave) : null,
        legalEntity: legalEntity || null,
        isDefault,
      }),
    )
    if (ok) onClose()
  }
  return (
    <Dialog open={template !== null} title={existing ? existing.name : t('newTemplate')} onClose={onClose} actions={<DialogActions onClose={onClose} ready={Boolean(name.trim())} loading={save.loading} />}>
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('name')} value={name} placeholder={t('templateExample')} onChange={setName} required autoFocus />
          <Select label={t('kind')} value={kind} options={WORKING_TIME_KINDS.map((k) => ({ value: k, label: t(`kind_${k}`) }))} onChange={setKind} />
          <Select
            label={t('weeksInPattern')}
            value={String(weekCount)}
            options={Array.from({ length: MAX_WEEKS }, (_, i) => ({ value: String(i + 1), label: i ? t(pluralKey(lang, 'weekPattern', i + 1), { n: i + 1 }) : t('everyWeek') }))}
            onChange={(v) => setWeeks(Number(v))}
          />
          {weekCount > 1 ? (
            <Text tone="muted" size="sm">
              {t('weeksInPatternHint')}
            </Text>
          ) : null}
          {weekCount > 1 ? <Text weight="medium">{t('weekNumber', { n: 1 })}</Text> : null}
          {WEEKDAYS.map((d) => (
            <TextField key={d} label={t(DAY_KEYS[d])} type="number" min="0" max="24" step="0.25" suffix="h" value={hours[d] ?? ''} onChange={(v) => setHours((h) => ({ ...h, [d]: v }))} />
          ))}
          {more.map((w, i) => (
            <Stack key={i} gap="sm">
              <Text weight="medium">{t('weekNumber', { n: i + 2 })}</Text>
              <Stack direction="horizontal" gap="sm" wrap>
                {WEEKDAYS.map((d) => (
                  <TextField
                    key={d}
                    label={t(DAY_KEYS[d])}
                    type="number"
                    min="0"
                    max="24"
                    step="0.25"
                    suffix="h"
                    value={w[d] ?? ''}
                    onChange={(v) => setMore((m) => m.map((x, j) => (j === i ? { ...x, [d]: v } : x)))}
                  />
                ))}
              </Stack>
            </Stack>
          ))}
          <Text tone="muted" size="sm">
            {weekCount > 1 ? t('perWeekAverage', { h: formatHours(week, locale) }) : t('perWeek', { h: formatHours(week, locale) })}
          </Text>
          <TextField label={t('leaveEntitlement')} type="number" min="0" max="366" value={leave} onChange={setLeave} />
          {entities.items.length > 1 || legalEntity ? (
            <>
              <Text tone="muted">{t('templateEntityHint')}</Text>
              <Select label={t('legalEntity')} value={shown(legalEntity)} options={[{ value: shown(''), label: t('allEntities') }, ...entities.items.map((e) => ({ value: e.id, label: e.name }))]} onChange={(v) => setLegalEntity(picked(v))} />
            </>
          ) : null}
          <Switch label={t('defaultTemplate')} description={t('defaultTemplateHint')} checked={isDefault} onChange={setIsDefault} />
        </Stack>
      </Form>
    </Dialog>
  )
}

function CostCenterDialog({ costCenter, entities, onClose }: { costCenter: Rec<'costCenters'> | 'new' | null; entities: readonly Rec<'legalEntities'>[]; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveCostCenter')
  const existing = costCenter && costCenter !== 'new' ? costCenter : null
  const [form, setForm] = useState({ code: '', name: '', legalEntity: '' })
  useEffect(() => {
    setForm({ code: existing?.code ?? '', name: existing?.name ?? '', legalEntity: existing?.legalEntity ?? '' })
    // Filled when another cost centre is opened, not on every live update of the open one.
  }, [costCenter === null ? null : (existing?.id ?? 'new')])
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  async function submit() {
    const ok = await attempt(() => save.run({ ...(existing ? { costCenter: existing.id } : {}), code: form.code.trim(), name: form.name.trim() || null, legalEntity: form.legalEntity || null }))
    if (ok) onClose()
  }
  return (
    <Dialog open={costCenter !== null} size="sm" title={existing ? existing.code : t('newCostCenter')} onClose={onClose} actions={<DialogActions onClose={onClose} ready={Boolean(form.code.trim())} loading={save.loading} />}>
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('code')} value={form.code} onChange={set('code')} required autoFocus />
          <TextField label={t('name')} value={form.name} onChange={set('name')} />
          <Select label={t('legalEntity')} value={shown(form.legalEntity)} options={[{ value: shown(''), label: t('allEntities') }, ...entities.map((e) => ({ value: e.id, label: e.name }))]} onChange={(v) => set('legalEntity')(picked(v))} />
        </Stack>
      </Form>
    </Dialog>
  )
}

/** A level as one line: track, level and grade, e.g. Specialist · Senior · G7. */
function levelLabel(track: string | null | undefined, name: string | null | undefined, grade: string | null | undefined): string {
  return [track, name, grade].filter(Boolean).join(' · ')
}

function JobFamilyDialog({ family, onClose }: { family: Rec<'jobFamilies'> | 'new' | null; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveJobFamily')
  const existing = family && family !== 'new' ? family : null
  const [form, setForm] = useState({ name: '', description: '' })
  useEffect(() => {
    setForm({ name: existing?.name ?? '', description: existing?.description ?? '' })
    // Filled when another family is opened, not on every live update of the open one.
  }, [family === null ? null : (existing?.id ?? 'new')])
  async function submit() {
    if (await attempt(() => save.run({ ...(existing ? { family: existing.id } : {}), name: form.name.trim(), description: form.description.trim() || null }))) onClose()
  }
  return (
    <Dialog open={family !== null} size="sm" title={existing ? existing.name : t('newJobFamily')} onClose={onClose} actions={<DialogActions onClose={onClose} ready={Boolean(form.name.trim())} loading={save.loading} />}>
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('jobFamily')} value={form.name} placeholder={t('jobFamilyExample')} onChange={(v) => setForm((f) => ({ ...f, name: v }))} required autoFocus />
          <TextField label={t('description')} multiline value={form.description} onChange={(v) => setForm((f) => ({ ...f, description: v }))} />
        </Stack>
      </Form>
    </Dialog>
  )
}

function JobLevelDialog({ level, tracks, onClose }: { level: Rec<'jobLevels'> | 'new' | null; tracks: readonly string[]; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveJobLevel')
  const existing = level && level !== 'new' ? level : null
  const [form, setForm] = useState({ track: '', name: '', rank: '1', grade: '' })
  useEffect(() => {
    setForm({ track: existing?.track ?? tracks[0] ?? '', name: existing?.name ?? '', rank: String(existing?.rank ?? 1), grade: existing?.grade ?? '' })
    // Filled when another level is opened, not on every live update of the open one.
  }, [level === null ? null : (existing?.id ?? 'new')])
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  const rank = Number(form.rank)
  const ready = Boolean(form.track.trim() && form.name.trim() && Number.isInteger(rank) && rank >= 1 && rank <= 99)
  async function submit() {
    if (await attempt(() => save.run({ ...(existing ? { level: existing.id } : {}), track: form.track.trim(), name: form.name.trim(), rank, grade: form.grade.trim() || null }))) onClose()
  }
  return (
    <Dialog open={level !== null} size="sm" title={existing ? levelLabel(existing.track, existing.name, null) : t('newJobLevel')} onClose={onClose} actions={<DialogActions onClose={onClose} ready={ready} loading={save.loading} />}>
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('careerTrack')} description={tracks.length ? t('careerTrackKnown', { tracks: tracks.join(', ') }) : t('careerTrackHint')} value={form.track} onChange={set('track')} required autoFocus />
          <TextField label={t('jobLevel')} placeholder={t('jobLevelExample')} value={form.name} onChange={set('name')} required />
          <TextField label={t('levelOrder')} description={t('levelOrderHint')} type="number" min="1" max="99" step="1" value={form.rank} onChange={set('rank')} required />
          <TextField label={t('grade')} description={t('gradeHint')} value={form.grade} onChange={set('grade')} />
        </Stack>
      </Form>
    </Dialog>
  )
}

function JobTitleDialog({ jobTitle, families, levels, onClose }: { jobTitle: Rec<'jobTitles'> | 'new' | null; families: readonly Rec<'jobFamilies'>[]; levels: readonly Rec<'jobLevels'>[]; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveJobTitle')
  const existing = jobTitle && jobTitle !== 'new' ? jobTitle : null
  const [family, setFamily] = useState('')
  const [level, setLevel] = useState('')
  const [name, setName] = useState('')
  const [food, setFood] = useState<OpenFact>('open')
  const [mode, setMode] = useState<CheckupMode>('open')
  const [checkups, setCheckups] = useState('')
  useEffect(() => {
    setName(existing?.name ?? '')
    setFamily(existing?.family ?? '')
    setLevel(existing?.level ?? '')
    setFood(factOf(existing?.foodWork))
    setMode(existing?.checkups == null ? 'open' : existing.checkups.length ? 'these' : 'none')
    setCheckups((existing?.checkups ?? []).join('\n'))
    // Filled when another title is opened, not on every live update of the open one.
  }, [jobTitle === null ? null : (existing?.id ?? 'new')])
  async function submit() {
    const list = mode === 'open' ? null : mode === 'none' ? [] : cleanCheckups(checkups.split(/\r?\n/))
    if (await attempt(() => save.run({ ...(existing ? { jobTitle: existing.id } : {}), name: name.trim(), family: family || null, level: level || null, foodWork: boolOf(food), checkups: list }))) onClose()
  }
  return (
    <Dialog open={jobTitle !== null} size="sm" title={existing ? existing.name : t('newJobTitle')} onClose={onClose} actions={<DialogActions onClose={onClose} ready={Boolean(name.trim())} loading={save.loading} />}>
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('jobTitle')} value={name} onChange={setName} required autoFocus />
          {families.length ? <Select label={t('jobFamily')} value={shown(family)} options={[{ value: shown(''), label: t('none') }, ...families.map((f) => ({ value: f.id, label: f.name }))]} onChange={(v) => setFamily(picked(v))} /> : null}
          {levels.length ? <Text tone="muted">{t('jobTitleLevelHint')}</Text> : null}
          {levels.length ? <Select label={t('jobLevel')} value={shown(level)} options={[{ value: shown(''), label: t('none') }, ...levels.map((l) => ({ value: l.id, label: levelLabel(l.track, l.name, l.grade) }))]} onChange={(v) => setLevel(picked(v))} /> : null}
          <Text tone="muted">{t('foodWorkHint')}</Text>
          <Select label={t('foodWork')} value={food} options={OPEN_FACTS.map((v) => ({ value: v, label: t(`fact_${v}`) }))} onChange={(v) => setFood(v as OpenFact)} />
          <Text tone="muted">{t('checkupsHint')}</Text>
          <Select label={t('checkups')} value={mode} options={CHECKUP_MODES.map((v) => ({ value: v, label: t(`checkups_${v}`) }))} onChange={(v) => setMode(v as CheckupMode)} />
          {mode === 'these' ? <TextField label={t('checkupsList')} multiline value={checkups} placeholder={t('checkupsExample')} description={t('checkupsListHint')} onChange={setCheckups} /> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}

type Due = { employee: string; name: string; lastDay: string; reduceFrom: string; deleteFrom: string; stage: 'keep' | 'reduce' | 'delete'; plannedOn: string | null }

/** Former people whose retention period has passed, with what HR may do now; every step asks first and cannot be undone. */
function RetentionSection() {
  const { t, locale } = useT()
  const due = useReadAction<{ due: Due[] }>(app, 'retentionOverview', {}, { collections: ['employees', 'employments'] })
  const reduce = useAction(app, 'reducePerson')
  const remove = useAction(app, 'deletePerson')
  const settings = useCollection(app, 'retentionSettings', { limit: 1 })
  const saveSettings = useAction(app, 'saveRetentionSettings')
  const takeSteps = Boolean(settings.items[0]?.takeSteps)
  const [asking, setAsking] = useState<{ row: Due; step: 'reduce' | 'delete' } | null>(null)
  const [bulk, setBulk] = useState(false)
  const rows = due.data?.due ?? []
  const reducible = rows.filter((r) => r.stage === 'reduce')
  // One at a time, so a refusal names the person it stopped at and the others stay done.
  async function reduceAll() {
    for (const r of reducible) if (!(await attempt(() => reduce.run({ employee: r.employee })))) return
    setBulk(false)
  }
  async function confirm() {
    if (!asking) return
    const { row, step } = asking
    const ok = await attempt(() => (step === 'delete' ? remove.run({ employee: row.employee }) : reduce.run({ employee: row.employee })))
    if (ok) setAsking(null)
  }
  return (
    <Section
      title={t('retention')}
      description={t('retentionHint')}
      actions={
        <Stack direction="horizontal" gap="sm" align="center">
          <Help area="retention" />
          {reducible.length > 1 ? (
            <Button icon="archive" onPress={() => setBulk(true)}>
              {t('reduceAll', { n: reducible.length })}
            </Button>
          ) : null}
        </Stack>
      }
    >
      <Switch label={t('retentionAuto')} description={t('retentionAutoHint')} checked={takeSteps} onChange={(v) => void attempt(() => saveSettings.run({ takeSteps: v }))} />
      {rows.length ? (
        <Table
          columns={[
            { key: 'name', label: t('name') },
            { key: 'lastDay', label: t('lastDayColumn') },
            { key: 'step', label: t('nextStep') },
          ]}
          rows={rows.map((r) => ({
            id: r.employee,
            name: r.name,
            lastDay: formatDate(r.lastDay, locale),
            step: [
              r.stage === 'delete' ? t('stage_delete', { date: formatDate(r.deleteFrom, locale) }) : t('stage_reduce', { date: formatDate(r.reduceFrom, locale) }),
              r.plannedOn ? t(r.stage === 'delete' ? 'plannedDelete' : 'plannedReduce', { date: formatDate(r.plannedOn, locale) }) : null,
            ]
              .filter(Boolean)
              .join(' · '),
          }))}
          // Pressing a row asks before the step that is due for that person; each step cannot be undone.
          onRowPress={(id) => {
            const row = rows.find((r) => r.employee === id)
            if (row && row.stage !== 'keep') setAsking({ row, step: row.stage })
          }}
        />
      ) : due.error ? (
        <Banner tone="danger">{t('loadFailed')}</Banner>
      ) : (
        <EmptyState icon="archive" title={t('noneDue')} />
      )}
      <Dialog
        open={asking !== null}
        size="sm"
        title={asking?.step === 'delete' ? t('deleteForGood') : t('reduceRecord')}
        onClose={() => setAsking(null)}
        actions={
          <>
            <Button onPress={() => setAsking(null)}>{t('cancel')}</Button>
            <Button variant="danger" loading={reduce.loading || remove.loading} onPress={() => void confirm()}>
              {asking?.step === 'delete' ? t('deleteForGood') : t('reduceRecord')}
            </Button>
          </>
        }
      >
        <Text>{asking ? (asking.step === 'delete' ? t('confirmDelete', { name: asking.row.name }) : t('confirmReduce', { name: asking.row.name })) : ''}</Text>
      </Dialog>
      <Dialog
        open={bulk}
        size="sm"
        title={t('reduceAll', { n: reducible.length })}
        onClose={() => setBulk(false)}
        actions={
          <>
            <Button onPress={() => setBulk(false)}>{t('cancel')}</Button>
            <Button variant="danger" loading={reduce.loading} onPress={() => void reduceAll()}>
              {t('reduceRecord')}
            </Button>
          </>
        }
      >
        <Text>{t('confirmReduceAll', { names: reducible.map((r) => r.name).join(', ') })}</Text>
      </Dialog>
    </Section>
  )
}
