import { useEffect, useState } from 'react'
import { useAction, useCollection, useReadAction } from '@openbase/app-sdk/react'
import { Banner, Button, Dialog, Form, List, ListItem, Page, PeopleField, Section, Select, Stack, Switch, Text, TextField } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { cleanCheckups, POSTINGS, type Posting } from '../../shared/legal-facts'
import { PAY_FOR_MANAGERS, type PayForManagers } from '../../shared/pay'
import { DEFAULT_MODES, MODE_FIELDS, SELF_AREAS, SELF_MODES, type SelfArea, type SelfMode } from '../../shared/proposals'
import { MAX_WEEKS, RELATIONSHIPS, WEEKDAYS, WORKING_TIME_KINDS, rotationOf, weekFigures, weeksOf, type WeekHours } from '../../shared/hr'
import { attempt, formatDate, formatDayMonth, formatHours, teamPaths, useHr, type Rec } from '../hr'
import { pluralKey, useT } from '../i18n'
import { ReaderApps } from '../components/reader-apps'
import { GenderFigures } from '../components/gender-figures'
import { AccessEndSettings } from '../components/access-end'
import { WorkspaceTeams } from '../components/workspace-teams'
import { WorkspaceGroups } from '../components/workspace-groups'
import { Reminders } from '../components/reminders'

const DAY_KEYS = { hoursMon: 'mon', hoursTue: 'tue', hoursWed: 'wed', hoursThu: 'thu', hoursFri: 'fri', hoursSat: 'sat', hoursSun: 'sun' } as const
const SHARES = ['0', '0.5', '1'] as const
/** A yes-or-no fact HR may leave open, so the apps reading it leave the decision to HR. */
const OPEN_FACTS = ['open', 'yes', 'no'] as const
type OpenFact = (typeof OPEN_FACTS)[number]
const factOf = (v: boolean | null | undefined): OpenFact => (v == null ? 'open' : v ? 'yes' : 'no')
const boolOf = (v: OpenFact) => (v === 'open' ? null : v === 'yes')
const CHECKUP_MODES = ['open', 'none', 'these'] as const
type CheckupMode = (typeof CHECKUP_MODES)[number]

export function SettingsPage() {
  const { t, locale, lang } = useT()
  const { hr } = useHr()
  const entities = useCollection(app, 'legalEntities', { orderBy: { field: 'createdAt' }, limit: 500 })
  const days = useCollection(app, 'companyDays', { orderBy: { field: 'date' }, limit: 500 })
  const templates = useCollection(app, 'workingTimeTemplates', { orderBy: { field: 'name' }, limit: 500 })
  const weekRows = useCollection(app, 'templateWeeks', { limit: 500 })
  const locations = useCollection(app, 'locations', { orderBy: { field: 'name' }, limit: 500 })
  const teams = useCollection(app, 'teams', { orderBy: { field: 'name' }, limit: 500 })
  const removeEntity = useAction(app, 'deleteLegalEntity')
  const removeDay = useAction(app, 'deleteCompanyDay')
  const removeTemplate = useAction(app, 'deleteTemplate')
  const costCenters = useCollection(app, 'costCenters', { orderBy: { field: 'code' }, limit: 500 })
  const jobTitles = useCollection(app, 'jobTitles', { orderBy: { field: 'name' }, limit: 500 })
  const removeCostCenter = useAction(app, 'deleteCostCenter')
  const removeJobTitle = useAction(app, 'deleteJobTitle')
  const hrTeams = useCollection(app, 'hrTeams', { orderBy: { field: 'name' }, limit: 200 })
  const removeHrTeam = useAction(app, 'deleteHrTeam')
  const [hrTeam, setHrTeam] = useState<Rec<'hrTeams'> | 'new' | null>(null)
  const [costCenter, setCostCenter] = useState<Rec<'costCenters'> | 'new' | null>(null)
  const [jobTitle, setJobTitle] = useState<Rec<'jobTitles'> | 'new' | null>(null)
  const entityName = new Map(entities.items.map((e) => [e.id, e.name]))
  const [entity, setEntity] = useState<Rec<'legalEntities'> | 'new' | null>(null)
  const [day, setDay] = useState<Rec<'companyDays'> | 'new' | null>(null)
  const [template, setTemplate] = useState<Rec<'workingTimeTemplates'> | 'new' | null>(null)
  const locationName = new Map(locations.items.map((l) => [l.id, l.name]))
  const del = [{ id: 'delete', label: t('delete'), icon: 'trash', tone: 'danger' as const }]
  const add = (label: string, onPress: () => void) =>
    hr ? (
      <Button icon="add" onPress={onPress}>
        {label}
      </Button>
    ) : undefined

  return (
    <Page title={t('settings')} icon="settings">
      <Stack gap="lg">
        {hr ? null : <Text tone="muted">{t('settingsReadOnly')}</Text>}
        <Section title={t('legalEntities')} description={t('legalEntitiesHint')} actions={add(t('newLegalEntity'), () => setEntity('new'))}>
          {entities.items.length ? (
            <List>
              {entities.items.map((e) => (
                <ListItem
                  key={e.id}
                  icon="building"
                  title={e.name}
                  subtitle={[t('perWeek', { h: formatHours(e.fullTimeHours ?? 40, locale) }), e.nextPersonnelNumber ? `${t('nextPersonnelNumber')}: ${e.nextPersonnelNumber}` : null].filter(Boolean).join(' · ')}
                  meta={[e.country, e.currency].filter(Boolean).join(' · ') || undefined}
                  {...(e.dissolvedOn ? { properties: [{ type: 'tag' as const, label: t('dissolvedSince', { date: formatDate(e.dissolvedOn, locale) }) }] } : {})}
                  onPress={hr ? () => setEntity(e) : undefined}
                  menu={hr ? del : undefined}
                  onMenuSelect={() => void attempt(() => removeEntity.run({ legalEntity: e.id }))}
                />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t('noLegalEntities')}</Text>
          )}
        </Section>

        <Section title={t('hrTeams')} description={t('hrTeamsHint')} actions={add(t('newHrTeam'), () => setHrTeam('new'))}>
          {hrTeams.items.length ? (
            <List>
              {hrTeams.items.map((team) => (
                <ListItem
                  key={team.id}
                  icon="users"
                  title={team.name}
                  subtitle={
                    team.everywhere
                      ? t('wholeCompany')
                      : [...(team.legalEntities ?? []).map((id) => entityName.get(id)), ...(team.locations ?? []).map((id) => locationName.get(id))].filter(Boolean).join(', ')
                  }
                  meta={t(pluralKey(lang, 'peopleCount', (team.people ?? []).length), { n: (team.people ?? []).length })}
                  properties={(['exits', 'personalDetails', 'pay', 'deletion', 'imports'] as const).filter((r) => team[r]).map((r) => ({ type: 'tag' as const, label: t(`right_${r}`) }))}
                  onPress={hr ? () => setHrTeam(team) : undefined}
                  menu={hr ? del : undefined}
                  onMenuSelect={() => void attempt(() => removeHrTeam.run({ team: team.id }))}
                />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t('noHrTeams')}</Text>
          )}
        </Section>

        <Section title={t('costCenters')} description={t('costCentersHint')} actions={add(t('newCostCenter'), () => setCostCenter('new'))}>
          {costCenters.items.length ? (
            <List>
              {costCenters.items.map((c) => (
                <ListItem
                  key={c.id}
                  icon="hash"
                  title={c.name ? `${c.code} · ${c.name}` : c.code}
                  meta={c.legalEntity ? entityName.get(c.legalEntity) : t('allEntities')}
                  onPress={hr ? () => setCostCenter(c) : undefined}
                  menu={hr ? del : undefined}
                  onMenuSelect={() => void attempt(() => removeCostCenter.run({ costCenter: c.id }))}
                />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t('noCostCenters')}</Text>
          )}
        </Section>

        <Section title={t('jobTitles')} description={t('jobTitlesHint')} actions={add(t('newJobTitle'), () => setJobTitle('new'))}>
          {jobTitles.items.length ? (
            <List>
              {jobTitles.items.map((j) => (
                <ListItem
                  key={j.id}
                  icon="briefcase"
                  title={j.name}
                  subtitle={[j.foodWork ? t('foodWork') : null, j.checkups?.length ? t(pluralKey(lang, 'checkupsCount', j.checkups.length), { n: j.checkups.length }) : null].filter(Boolean).join(' · ') || undefined}
                  onPress={hr ? () => setJobTitle(j) : undefined}
                  menu={hr ? del : undefined}
                  onMenuSelect={() => void attempt(() => removeJobTitle.run({ jobTitle: j.id }))}
                />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t('noJobTitles')}</Text>
          )}
        </Section>

        {hr ? <RetentionSection /> : null}

        {hr ? <Reminders employee={null} privateDates /> : null}
        {hr ? <ReaderApps /> : null}
        {hr ? <GenderFigures /> : null}
        {hr ? <AccessEndSettings /> : null}
        {hr ? <WorkspaceTeams /> : null}
        {hr ? <WorkspaceGroups /> : null}
        <Section title={t('companyDays')} description={t('companyDaysHint')} actions={add(t('newCompanyDay'), () => setDay('new'))}>
          {days.items.length ? (
            <List>
              {days.items.map((d) => (
                <ListItem
                  key={d.id}
                  icon={d.yearly ? 'refresh' : 'calendar'}
                  title={d.name}
                  subtitle={[d.yearly ? `${formatDayMonth(d.date, locale)}, ${t('everyYearFrom', { year: d.date.slice(0, 4) })}` : formatDate(d.date, locale), t(`share_${shareKey(d.workShare)}`, { p: formatHours(d.workShare * 100, locale) }), d.location ? locationName.get(d.location) : t('allLocations')].filter(Boolean).join(' · ')}
                  onPress={hr ? () => setDay(d) : undefined}
                  menu={hr ? del : undefined}
                  onMenuSelect={() => void attempt(() => removeDay.run({ day: d.id }))}
                />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t('noCompanyDays')}</Text>
          )}
        </Section>

        <Section title={t('templates')} description={t('templatesHint')} actions={add(t('newTemplate'), () => setTemplate('new'))}>
          {templates.items.length ? (
            <List>
              {templates.items.map((w) => (
                <ListItem
                  key={w.id}
                  icon="clock"
                  title={w.name}
                  subtitle={[t('perWeek', { h: formatHours(weekFigures(weeksOf(w, rotationOf(weekRows.items.filter((r) => r.template === w.id)))).weeklyHours, locale) }), (w.weeks ?? 1) > 1 ? t(pluralKey(lang, 'weekPattern', w.weeks!), { n: w.weeks! }) : null, t(`kind_${w.kind}`)].filter(Boolean).join(' · ')}
                  meta={w.leaveEntitlement !== null && w.leaveEntitlement !== undefined ? t('leaveDays', { n: formatHours(w.leaveEntitlement, locale) }) : undefined}
                  onPress={hr ? () => setTemplate(w) : undefined}
                  menu={hr ? del : undefined}
                  onMenuSelect={() => void attempt(() => removeTemplate.run({ template: w.id }))}
                />
              ))}
            </List>
          ) : (
            <Text tone="muted">{t('noTemplates')}</Text>
          )}
        </Section>
      </Stack>
      <EntityDialog entity={entity} onClose={() => setEntity(null)} />
      <HrTeamDialog team={hrTeam} entities={entities.items} locations={locations.items} teams={teams.items} onClose={() => setHrTeam(null)} />
      <DayDialog day={day} locations={locations.items} onClose={() => setDay(null)} />
      <TemplateDialog template={template} onClose={() => setTemplate(null)} />
      <CostCenterDialog costCenter={costCenter} entities={entities.items} onClose={() => setCostCenter(null)} />
      <JobTitleDialog jobTitle={jobTitle} onClose={() => setJobTitle(null)} />
    </Page>
  )
}

function shareKey(share: number): 'closed' | 'half' | 'full' | 'part' {
  return share === 0 ? 'closed' : share === 0.5 ? 'half' : share === 1 ? 'full' : 'part'
}

function DialogActions({ onClose, ready, loading }: { onClose: () => void; ready: boolean; loading: boolean }) {
  const { t } = useT()
  return (
    <>
      <Button onPress={onClose}>{t('cancel')}</Button>
      <Button variant="primary" type="submit" disabled={!ready} loading={loading}>
        {t('save')}
      </Button>
    </>
  )
}

function EntityDialog({ entity, onClose }: { entity: Rec<'legalEntities'> | 'new' | null; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveLegalEntity')
  const existing = entity && entity !== 'new' ? entity : null
  const [name, setName] = useState('')
  const [country, setCountry] = useState('DE')
  const [fullTime, setFullTime] = useState('')
  const [next, setNext] = useState('')
  const [keep, setKeep] = useState('')
  const [office, setOffice] = useState({ legalForm: '', registerNumber: '', street: '', postalCode: '', city: '', statementTerms: '' })
  const [currency, setCurrency] = useState('')
  const [dissolvedOn, setDissolvedOn] = useState('')
  const [payForManagers, setPayForManagers] = useState<PayForManagers>('none')
  const [modes, setModes] = useState<Record<SelfArea, SelfMode>>(DEFAULT_MODES)
  const [approveOrg, setApproveOrg] = useState(false)
  const [sector, setSector] = useState(false)
  const [council, setCouncil] = useState(false)
  const [monitoring, setMonitoring] = useState<OpenFact>('open')
  const [monitoringTerms, setMonitoringTerms] = useState('')
  const [postings, setPostings] = useState<Posting[]>([])
  const [postingsUrl, setPostingsUrl] = useState('')
  useEffect(() => {
    setMonitoring(factOf(existing?.monitoring))
    setMonitoringTerms(existing?.monitoringTerms ?? '')
    setPostings(POSTINGS.filter((p) => (existing?.postings ?? []).includes(p)))
    setPostingsUrl(existing?.postingsUrl ?? '')
    setName(existing?.name ?? '')
    setPayForManagers(existing?.payForManagers ?? 'none')
    setModes({ contact: existing?.selfContact ?? DEFAULT_MODES.contact, personalDetails: existing?.selfDetails ?? DEFAULT_MODES.personalDetails, workingTime: existing?.selfWorkingTime ?? DEFAULT_MODES.workingTime })
    setApproveOrg(Boolean(existing?.approveOrgChanges))
    setSector(Boolean(existing?.undeclaredWorkSector))
    setCouncil(Boolean(existing?.worksCouncil))
    setCountry(existing?.country ?? 'DE')
    setFullTime(existing?.fullTimeHours ? String(existing.fullTimeHours) : '')
    setNext(existing?.nextPersonnelNumber ? String(existing.nextPersonnelNumber) : '')
    setKeep(existing?.retentionYears ? String(existing.retentionYears) : '')
    setCurrency(existing?.currency ?? 'EUR')
    setDissolvedOn(existing?.dissolvedOn ?? '')
    setOffice({ legalForm: existing?.legalForm ?? '', registerNumber: existing?.registerNumber ?? '', street: existing?.street ?? '', postalCode: existing?.postalCode ?? '', city: existing?.city ?? '', statementTerms: existing?.statementTerms ?? '' })
    // Filled when another entity is opened, not on every live update of the open one.
  }, [entity === null ? null : (existing?.id ?? 'new')])
  async function submit() {
    const number = (v: string) => (v.trim() ? Number(v.replace(',', '.')) : null)
    const ok = await attempt(() =>
      save.run({ ...(existing ? { legalEntity: existing.id } : {}), name: name.trim(), country: country.trim().toUpperCase() || null, fullTimeHours: number(fullTime), nextPersonnelNumber: number(next), retentionYears: number(keep), currency: currency.trim().toUpperCase() || null, dissolvedOn: dissolvedOn || null, payForManagers, ...Object.fromEntries(SELF_AREAS.map((a) => [MODE_FIELDS[a], modes[a]])), approveOrgChanges: approveOrg, undeclaredWorkSector: sector, worksCouncil: council, monitoring: boolOf(monitoring), monitoringTerms: monitoringTerms.trim() || null, postings: postings.length ? postings : null, postingsUrl: postingsUrl.trim() || null, ...office }),
    )
    if (ok) onClose()
  }
  return (
    <Dialog open={entity !== null} size="sm" title={existing ? existing.name : t('newLegalEntity')} onClose={onClose} actions={<DialogActions onClose={onClose} ready={Boolean(name.trim())} loading={save.loading} />}>
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('name')} value={name} onChange={setName} required autoFocus />
          <TextField label={t('country')} value={country} description={t('countryHint')} onChange={setCountry} />
          <TextField label={t('legalForm')} value={office.legalForm} placeholder="GmbH" onChange={(v) => setOffice((o) => ({ ...o, legalForm: v }))} />
          <TextField label={t('registerNumber')} value={office.registerNumber} placeholder={t('registerNumberExample')} onChange={(v) => setOffice((o) => ({ ...o, registerNumber: v }))} />
          <TextField label={t('street')} value={office.street} description={t('officeHint')} onChange={(v) => setOffice((o) => ({ ...o, street: v }))} />
          <TextField label={t('postalCode')} value={office.postalCode} onChange={(v) => setOffice((o) => ({ ...o, postalCode: v }))} />
          <TextField label={t('city')} value={office.city} onChange={(v) => setOffice((o) => ({ ...o, city: v }))} />
          <TextField label={t('fullTimeHours')} type="number" min="1" max="80" step="0.5" suffix="h" value={fullTime} placeholder="40" description={t('fullTimeHint')} onChange={setFullTime} />
          <TextField label={t('nextPersonnelNumber')} type="number" min="1" step="1" value={next} description={t('nextPersonnelNumberHint')} onChange={setNext} />
          <TextField label={t('retentionYears')} type="number" min="1" max="50" step="1" value={keep} placeholder="3" description={t('retentionYearsHint')} onChange={setKeep} />
          <TextField label={t('currency')} value={currency} placeholder="EUR" description={t('currencyHint')} onChange={setCurrency} />
          <Select label={t('payForManagers')} value={payForManagers} options={PAY_FOR_MANAGERS.map((v) => ({ value: v, label: t(`payForManagers_${v}`), description: t(`payForManagers_${v}_hint`) }))} onChange={(v) => setPayForManagers(v as PayForManagers)} />
          <Text tone="muted">{t('selfServiceHint')}</Text>
          {SELF_AREAS.map((area) => (
            <Select key={area} label={t(`self_${area}`)} value={modes[area]} options={SELF_MODES.map((m) => ({ value: m, label: t(`selfMode_${m}`), description: t(`selfMode_${m}_hint`) }))} onChange={(v) => setModes((all) => ({ ...all, [area]: v as SelfMode }))} />
          ))}
          <Switch label={t('approveOrgChanges')} description={t('approveOrgChangesHint')} checked={approveOrg} onChange={setApproveOrg} />
          {country.trim().toUpperCase() === 'DE' ? <Switch label={t('undeclaredWorkSector')} description={t('undeclaredWorkSectorHint')} checked={sector} onChange={setSector} /> : null}
          <Switch label={t('worksCouncil')} description={t('worksCouncilHint')} checked={council} onChange={setCouncil} />
          <Text tone="muted">{t('monitoringHint')}</Text>
          <Select label={t('monitoring')} value={monitoring} options={OPEN_FACTS.map((v) => ({ value: v, label: t(`fact_${v}`) }))} onChange={(v) => setMonitoring(v as OpenFact)} />
          {monitoring === 'yes' ? <TextField label={t('monitoringTerms')} multiline value={monitoringTerms} description={t('monitoringTermsHint')} onChange={setMonitoringTerms} /> : null}
          <Text tone="muted">{t('postingsHint')}</Text>
          {POSTINGS.map((p) => (
            <Switch key={p} label={t(`posting_${p}`)} checked={postings.includes(p)} onChange={(on) => setPostings((all) => POSTINGS.filter((x) => (x === p ? on : all.includes(x))))} />
          ))}
          <TextField label={t('postingsUrl')} type="url" value={postingsUrl} placeholder="https://" description={t('postingsUrlHint')} onChange={setPostingsUrl} />
          <TextField label={t('statementTerms')} multiline value={office.statementTerms} description={t('statementTermsHint')} onChange={(v) => setOffice((o) => ({ ...o, statementTerms: v }))} />
          {existing ? <TextField label={t('dissolvedOn')} type="date" value={dissolvedOn} description={t('dissolvedOnHint')} onChange={setDissolvedOn} /> : null}
        </Stack>
      </Form>
    </Dialog>
  )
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
                value={rule.kind}
                options={[
                  { value: '', label: t('rule_date') },
                  { value: 'weekday', label: t('rule_weekday') },
                  { value: 'easter', label: t('rule_easter') },
                ]}
                onChange={(v) => setRule((r) => ({ ...r, kind: v }))}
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
            value={form.location}
            placeholder={t('allLocations')}
            options={[{ value: '', label: t('allLocations') }, ...locations.map((l) => ({ value: l.id, label: l.name }))]}
            onChange={set('location')}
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
              <Select label={t('legalEntity')} value={legalEntity} options={[{ value: '', label: t('allEntities') }, ...entities.items.map((e) => ({ value: e.id, label: e.name }))]} onChange={setLegalEntity} />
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
          <Select label={t('legalEntity')} value={form.legalEntity} placeholder={t('allEntities')} options={[{ value: '', label: t('allEntities') }, ...entities.map((e) => ({ value: e.id, label: e.name }))]} onChange={set('legalEntity')} />
        </Stack>
      </Form>
    </Dialog>
  )
}

function JobTitleDialog({ jobTitle, onClose }: { jobTitle: Rec<'jobTitles'> | 'new' | null; onClose: () => void }) {
  const { t } = useT()
  const save = useAction(app, 'saveJobTitle')
  const existing = jobTitle && jobTitle !== 'new' ? jobTitle : null
  const [name, setName] = useState('')
  const [food, setFood] = useState<OpenFact>('open')
  const [mode, setMode] = useState<CheckupMode>('open')
  const [checkups, setCheckups] = useState('')
  useEffect(() => {
    setName(existing?.name ?? '')
    setFood(factOf(existing?.foodWork))
    setMode(existing?.checkups == null ? 'open' : existing.checkups.length ? 'these' : 'none')
    setCheckups((existing?.checkups ?? []).join('\n'))
    // Filled when another title is opened, not on every live update of the open one.
  }, [jobTitle === null ? null : (existing?.id ?? 'new')])
  async function submit() {
    const list = mode === 'open' ? null : mode === 'none' ? [] : cleanCheckups(checkups.split(/\r?\n/))
    if (await attempt(() => save.run({ ...(existing ? { jobTitle: existing.id } : {}), name: name.trim(), foodWork: boolOf(food), checkups: list }))) onClose()
  }
  return (
    <Dialog open={jobTitle !== null} size="sm" title={existing ? existing.name : t('newJobTitle')} onClose={onClose} actions={<DialogActions onClose={onClose} ready={Boolean(name.trim())} loading={save.loading} />}>
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('jobTitle')} value={name} onChange={setName} required autoFocus />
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
        reducible.length > 1 ? (
          <Button icon="archive" onPress={() => setBulk(true)}>
            {t('reduceAll', { n: reducible.length })}
          </Button>
        ) : undefined
      }
    >
      <Switch label={t('retentionAuto')} description={t('retentionAutoHint')} checked={takeSteps} onChange={(v) => void attempt(() => saveSettings.run({ takeSteps: v }))} />
      {rows.length ? (
        <List>
          {rows.map((r) => (
            <ListItem
              key={r.employee}
              icon={r.stage === 'delete' ? 'trash' : 'archive'}
              title={r.name}
              subtitle={[
                t('leftOn', { date: formatDate(r.lastDay, locale) }),
                r.stage === 'delete' ? t('stage_delete', { date: formatDate(r.deleteFrom, locale) }) : t('stage_reduce', { date: formatDate(r.reduceFrom, locale) }),
                r.plannedOn ? t(r.stage === 'delete' ? 'plannedDelete' : 'plannedReduce', { date: formatDate(r.plannedOn, locale) }) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
              menu={[
                ...(r.stage === 'reduce' ? [{ id: 'reduce', label: t('reduceRecord'), icon: 'archive' }] : []),
                ...(r.stage === 'delete' ? [{ id: 'delete', label: t('deleteForGood'), icon: 'trash', tone: 'danger' as const }] : []),
              ]}
              onMenuSelect={(id) => setAsking({ row: r, step: id === 'delete' ? 'delete' : 'reduce' })}
            />
          ))}
        </List>
      ) : due.error ? (
        <Banner tone="danger">{t('loadFailed')}</Banner>
      ) : (
        <Text tone="muted">{t('noneDue')}</Text>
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
