import { useEffect, useState } from 'react'
import { useAction, useClient, useCustomFields, useReadAction } from '@openbase/app-sdk/react'
import { AuditLog, CustomFields, Extensions } from '@openbase/app-sdk/ui'
import {
  Badge,
  Banner,
  Button,
  Dialog,
  EmptyState,
  Form,
  List,
  ListItem,
  Menu,
  Page,
  Popover,
  Properties,
  Property,
  Section,
  Select,
  Skeleton,
  Stack,
  Stat,
  Switch,
  Tabs,
  Text,
  TextField,
  isExtensionTab,
  notify,
  saveFileDialog,
  useNavigate,
} from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { asksLeaveSeniority, showsStatutoryLeave } from '../../shared/countries'
import { countryName, countryOptions } from '../../shared/country-names'
import { CONTRACT_KINDS, contractKindOf, EXIT_TYPES, PROBATION_OUTCOMES, earliestEnd, type ExitType, PL_EXIT_BASIS, PL_EXIT_MODES, PL_MODE_OF_EXIT, type PlExitMode } from '../../shared/exits'
import { plNoticeGiven } from '../../shared/statement'
import { nationalIdTypesFor, type NationalIdType } from '../../shared/national-ids'
import { PL_DISABILITY_CLASSES } from '../../shared/disability'
import { GENDERS, RELATIONSHIPS, WEEKDAYS, WORKING_TIME_KINDS, WORK_MODES, carriedLeave, daysAfterChange, daysPerWeekOf, issuesOf, phoneExample, templatesFor, type EmploymentState, type PlannedReason } from '../../shared/hr'
import { inEffect } from '../../shared/dates'
import { NACHWG_SINCE, owedHeading } from '../../shared/term-changes'
import { CostCenterField, CostSplitField, JobTitleField, type SplitRow } from '../components/fields'
import { HireDialog } from '../components/hire'
import { AccessEndBanner } from '../components/access-end'
import { DayProperty } from '../components/day-property'
import { PhoneAccess } from '../components/activation-code'
import { TurnIntoEmployee } from '../components/turn-into-employee'
import { Reminders } from '../components/reminders'
import { GivenOutsideDialog, StatementDialog, type OutsideTarget } from '../components/statement'
import { PersonDocuments } from './documents'
import { PayChangeFields, PersonPay, payDraftOf, payDraftReady, payInputOf, useEditablePay, type PayDraft } from './pay'
import { ProposalHistory, Proposals, useProposals } from '../components/proposals'
import { EMPLOYEE_TONES, EMPLOYMENT_TONES, PERSON_COLLECTIONS, attempt, attemptChange, costCenterText, formatDate, formatHours, formatPercent, useChoices, useEmploymentDay, usePeopleDays, usePersonDay, type EmploymentView, type Overview } from '../hr'
import { pluralKey, useT, type T } from '../i18n'
import { picked, shown } from '../select'

/** HR Core's own tabs, or another app's view (`ext:…`). */
type View = 'overview' | 'employments' | 'time' | 'pay' | 'details' | 'documents' | 'notes' | 'reminders' | 'history' | `ext:${string}`

export function PersonPage({ params }: { params: Record<string, string> }) {
  const personToday = usePersonDay(params.id ?? '')
  const { t } = useT()
  const id = params.id ?? ''
  const { data, loading, error } = useReadAction<Overview>(app, 'personOverview', id ? { employee: id } : null, { collections: PERSON_COLLECTIONS })
  const [view, setView] = useState<View>('overview')
  const [dialog, setDialog] = useState<null | 'hire' | 'assign' | 'exit' | 'time' | 'name' | 'removeHire' | 'statement' | 'request'>(null)
  const takeBack = useAction(app, 'takeBackExit')
  const updatePerson = useAction(app, 'updatePerson')
  const copy = useCopyOfData()

  if (loading && !data) {
    return (
      <Page title={t('person')} breadcrumbs={[{ label: t('people'), path: '/' }]}>
        <Skeleton lines={8} />
      </Page>
    )
  }
  if (!data) {
    return (
      <Page title={t('person')} breadcrumbs={[{ label: t('people'), path: '/' }]}>
        <EmptyState icon="lock" title={t('personNotFound')} description={error ? t('personNotFoundHint') : undefined} />
      </Page>
    )
  }

  const { person, hr } = data
  const current = data.employments.find((e) => e.id === data.current) ?? null
  const running = current && current.state !== 'left' ? current : null
  // Exits need the exits right of an HR team that covers the employment.
  const canExit = Boolean(running?.exits)
  const canTakeBack = running && canExit ? takesBack(running) : false
  // With one employment everything about it is in the overview; the tab is for rehires and moves within the group.
  const views = [
    { value: 'overview', label: t('overview') },
    ...(data.employments.length > 1 ? [{ value: 'employments', label: t('employments'), count: data.employments.length }] : []),
    { value: 'time', label: t('workingTime') },
    ...(data.payVisible ? [{ value: 'pay', label: t('pay_tab') }] : []),
    ...(data.detailsVisible ? [{ value: 'details', label: t('personalDetails') }] : []),
    { value: 'documents', label: t('documents') },
    ...(data.canNotes ? [{ value: 'notes', label: t('notes'), ...(data.notes.length ? { count: data.notes.length } : {}) }] : []),
    ...(hr ? [{ value: 'reminders', label: t('reminders') }] : []),
    ...(hr ? [{ value: 'history', label: t('history') }] : []),
  ]
  // A hire that never started may be deleted; once someone worked here, retention decides.
  const today = personToday
  const neverStarted = data.employments.length > 0 && data.employments.every((e) => e.state === 'hired' && e.startDate > today)
  // The statement of the essential terms is for the employment that runs, else the one shown.
  const statementOf = running ?? current
  const actions = hr ? (
    <Menu
      label={t('actions')}
      icon="more"
      items={[
        { id: 'assign', label: t('planChange'), icon: 'edit', disabled: !running },
        { id: 'time', label: t('changeWorkingTime'), icon: 'clock', disabled: !running },
        ...(running && !canExit ? [] : [{ id: 'exit', label: t('recordExit'), icon: 'arrow-right' as const, disabled: !running }]),
        ...(canTakeBack ? [{ id: 'takeBack', label: t('takeBackExit'), icon: 'undo' as const }] : []),
        { type: 'separator' },
        { id: 'hire', label: t('newEmployment'), icon: 'briefcase' },
        { id: 'name', label: t('nameFrom'), icon: 'user' },
        ...(statementOf ? [{ id: 'statement', label: t('st_open'), icon: 'file' as const }] : []),
        ...(statementOf && statementOf.legalEntityCountry === 'DE' && statementOf.startDate < NACHWG_SINCE ? [{ id: 'request', label: t('tc_recordRequest'), icon: 'inbox' as const }] : []),
        { id: 'chart', label: person.hiddenInOrgChart ? t('showInChart') : t('hideInChart'), icon: person.hiddenInOrgChart ? 'eye' : 'eye-off' },
        { type: 'separator' },
        { id: 'copy', label: t('copyOfData'), icon: 'download' },
        ...(neverStarted && data.canDelete ? [{ id: 'removeHire', label: t('removeHire'), icon: 'trash' as const, tone: 'danger' as const }] : []),
      ]}
      onSelect={(choice) =>
        choice === 'takeBack' && running
          ? void attempt(() => takeBack.run({ employment: running.id }))
          : choice === 'chart'
            ? void attempt(() => updatePerson.run({ employee: person.id, hiddenInOrgChart: !person.hiddenInOrgChart }))
          : choice === 'copy'
            ? void copy(person)
            : setDialog(choice as 'hire' | 'assign' | 'exit' | 'time' | 'name' | 'removeHire' | 'statement' | 'request')
      }
    />
  ) : data.self ? (
    <Button icon="download" onPress={() => void copy(person)}>
      {t('copyOfMyData')}
    </Button>
  ) : undefined

  return (
    <Page
      title={person.name}
      subtitle={[current?.jobTitle, current?.teamName].filter(Boolean).join(' · ') || undefined}
      breadcrumbs={[{ label: t('people'), path: '/' }]}
      {...(person.account ? { person: person.account } : { icon: 'user' })}
      documentTitle={person.name}
      actions={actions}
    >
      {/* Other apps of the suite add their views of the person as tabs after HR Core's own (ADR 0010), e.g. leave or salary. */}
      {hr ? <StatementsOwed employee={person.id} onWrite={() => setDialog('statement')} /> : null}
      <Tabs value={view} tabs={views} label={t('person')} extensions={{ collection: 'employees', id: person.id }} onChange={(v) => setView(v as View)} />
      {isExtensionTab(view) ? <Extensions collection="employees" id={person.id} tab={view} /> : null}
      {view === 'overview' ? <OverviewView data={data} current={current} onExit={() => setDialog('exit')} /> : null}
      {view === 'employments' ? <EmploymentsView data={data} onNew={() => setDialog('hire')} /> : null}
      {view === 'time' ? <TimeView data={data} onChange={() => setDialog('time')} /> : null}
      {view === 'pay' && data.payVisible ? <PersonPay employee={person.id} onDocuments={() => setView('documents')} /> : null}
      {view === 'details' && data.detailsVisible ? <DetailsView data={data} /> : null}
      {view === 'documents' ? <PersonDocuments employee={person.id} account={person.account ?? null} /> : null}
      {view === 'notes' && data.canNotes ? <NotesView data={data} /> : null}
      {view === 'reminders' && hr ? <Reminders employee={person.id} privateDates={data.detailsVisible} /> : null}
      {view === 'history' && hr ? <HistoryView data={data} current={current} /> : null}
      <RemoveHireDialog open={dialog === 'removeHire'} person={person} onClose={() => setDialog(null)} />
      <NameDialog open={dialog === 'name'} person={person} onClose={() => setDialog(null)} />
      <HireDialog open={dialog === 'hire'} employee={{ id: person.id, name: person.name }} onClose={() => setDialog(null)} onHired={() => setView('employments')} />
      {statementOf ? <StatementDialog open={dialog === 'statement'} employment={statementOf.id} employee={person.id} onClose={() => setDialog(null)} /> : null}
      {statementOf && dialog === 'request' ? <StatementRequestDialog today={today} employment={statementOf.id} onClose={() => setDialog(null)} /> : null}
      {running ? (
        <>
          <AssignDialog open={dialog === 'assign'} employment={running} onClose={() => setDialog(null)} />
          <ExitDialog open={dialog === 'exit'} employment={running} sameEmployer={data.employments.filter((e) => e.legalEntity === running.legalEntity)} onClose={() => setDialog(null)} />
          <WorkingTimeDialog open={dialog === 'time'} employment={running} onClose={() => setDialog(null)} />
        </>
      ) : null}
    </Page>
  )
}

export function OverviewView({ data, current, onExit }: { data: Overview; current: EmploymentView | null; onExit: () => void }) {
  const personToday = usePersonDay(data.person.id)
  const { t, locale, lang } = useT()
  const update = useAction(app, 'updatePerson')
  const remove = useAction(app, 'removeAssignment')
  const { person, hr } = data
  const single = data.employments.length === 1
  const qualifications = useCustomFields(app, 'employees').fields.filter((f) => f.place === 'qualifications')
  const proposals = useProposals(person.id)
  const save = (field: string) => (value: string | string[]) =>
    void attemptChange(() => update.run({ employee: person.id, [field]: typeof value === 'string' ? value.trim() || null : value, ...(hr ? {} : { language: lang }) }), t('proposal_sent'))
  // The person changes how they are called and their work phone as their legal entity lets them; HR Core applies it or asks Approvals.
  const ownContact = !hr && data.self && proposals.modes !== null && proposals.modes.contact !== 'hr'
  const today = personToday
  return (
    <Stack gap="lg">
      {!hr && !data.self ? <Banner tone="info">{t('managerView')}</Banner> : null}
      {hr ? <AccessEndBanner person={person} hr={hr} /> : null}
      {current && current.hr && current.state !== 'left' && issuesOf(current, current.workingTimes.length > 0).length ? (
        <Banner tone="warning" title={t('incompleteTitle')}>
          {issuesOf(current, current.workingTimes.length > 0)
            .map((i) => t(`issue_${i}`))
            .join(' · ')}
        </Banner>
      ) : null}
      <Proposals employee={person.id} data={proposals} />
      <Section title={t('person')} description={ownContact && proposals.modes?.contact === 'approval' ? t('contactNeedsApproval') : t('personSectionHint')}>
        <Properties>
          <Property label={t('title')} value={person.title ?? ''} placeholder={t('titleExample')} readOnly={!hr} onChange={hr ? save('title') : undefined} />
          <Property label={t('firstName')} value={person.firstName} readOnly={!hr} onChange={hr ? save('firstName') : undefined} />
          <Property label={t('lastName')} value={person.lastName} readOnly={!hr} onChange={hr ? save('lastName') : undefined} />
          <Property label={t('displayName')} value={person.displayName ?? ''} placeholder={t('sameAsName')} readOnly={!hr && !ownContact} onChange={hr || ownContact ? save('displayName') : undefined} />
          <Property label={t('workEmail')} value={person.workEmail ?? ''} readOnly={!hr} onChange={hr ? save('workEmail') : undefined} />
          <Property label={t('workPhone')} value={person.workPhone ?? ''} placeholder={phoneExample(current?.legalEntityCountry)} readOnly={!hr && !ownContact} onChange={hr || ownContact ? save('workPhone') : undefined} />
          <Property label={t('account')} type="person" value={person.account ?? ''} placeholder={t('noAccount')} readOnly={!hr} onChange={hr ? save('account') : undefined} />
          {hr ? <PhoneAccess person={{ id: person.id, name: person.displayName || `${person.firstName} ${person.lastName}`, account: person.account ?? null, workEmail: person.workEmail ?? null }} onChanged={() => undefined} /> : null}
          {hr && data.detailsVisible ? <TurnIntoEmployee person={{ id: person.id, account: person.account ?? null, workEmail: person.workEmail ?? null }} onChanged={() => undefined} /> : null}
          <Property label={t('state')} type="badge" value={t(`state_${person.state}`)} tones={{ [t(`state_${person.state}`)]: EMPLOYEE_TONES[person.state] }} readOnly />
        </Properties>
        <CustomFields app={app} collection="employees" record={person} readOnly={!hr} />
      </Section>
      {qualifications.length ? (
        <Section title={t('qualifications')} description={t('qualificationsHint')}>
          <CustomFields app={app} collection="employees" record={person} place="qualifications" readOnly={!hr} />
        </Section>
      ) : null}
      {current ? (
        <Section title={current.state === 'left' ? t('lastEmployment') : t('now')} description={current.state === 'left' ? t('lastEmploymentHint') : t('nowHint')}>
          <Properties>
            <Property label={t('jobTitle')} value={current.jobTitle ?? ''} readOnly />
            <Property label={t('team')} value={current.teamName ?? ''} readOnly />
            <Property label={t('manager')} value={current.managerName ?? ''} readOnly />
            {current.dottedLineManagerName ? <Property label={t('dottedLineManager')} value={current.dottedLineManagerName} readOnly /> : null}
            <Property label={t('location')} value={current.locationName ?? ''} readOnly />
            {current.workMode ? <Property label={t('workMode')} value={t(`workMode_${current.workMode}`)} readOnly /> : null}
            {data.timeZone && current.state !== 'left' ? <Property label={t('localTime')} value={localTime(data.timeZone, locale)} readOnly /> : null}
            <Property label={t('legalEntity')} value={current.legalEntityName ?? ''} readOnly />
            {current.startDate <= today ? <Property label={t('tenure')} value={tenureText(current.seniorityDate ?? current.startDate, current.exitDate && current.exitDate < today ? current.exitDate : today, t)} readOnly /> : null}
            {single ? (
              <Property label={t('costCenter')} value={costCenterText(current, locale)} readOnly />
            ) : (
              <>
                <Property label={t('startDate')} value={formatDate(current.startDate, locale)} readOnly />
                {current.exitDate ? <Property label={t('exitDate')} value={formatDate(current.exitDate, locale)} readOnly /> : null}
              </>
            )}
          </Properties>
        </Section>
      ) : (
        <EmptyState icon="briefcase" title={t('noEmployment')} />
      )}
      {current && single ? (
        <Section title={t('employment')} description={t('employmentHint')} actions={hr && current.exits && current.state !== 'left' ? <ExitButtons employment={current} onExit={onExit} /> : undefined}>
          <EmploymentFields employment={current} hr={hr} withState />
        </Section>
      ) : null}
      {data.reports.length || data.peers.length ? <Colleagues data={data} /> : null}
      <Timeline data={data} />
      {current?.assignments.length ? (
        <Section title={t('orgHistory')} description={t('orgHistoryHint')}>
          <List>
            {current.assignments.map((a) => (
              <ListItem
                key={a.id}
                icon={a.validFrom > today ? 'clock' : 'history'}
                title={span(a.validFrom, a.validTo, locale, t)}
                subtitle={[a.jobTitle, a.teamName, a.managerName ? t('reportsTo', { name: a.managerName }) : null, a.locationName].filter(Boolean).join(' · ') || t('noOrgValues')}
                meta={a.validFrom > today ? t('planned') : undefined}
                menu={hr && current?.hr && a.validFrom > today ? [{ id: 'remove', label: t('cancelChange'), icon: 'trash', tone: 'danger' }] : undefined}
                onMenuSelect={() => void attempt(() => remove.run({ entry: a.id }))}
              />
            ))}
          </List>
        </Section>
      ) : null}
    </Stack>
  )
}

type Milestone = { date: string; icon: 'briefcase' | 'arrow-right' | 'users' | 'map-pin' | 'clock' | 'user' | 'log-out' | 'tag'; title: string; detail?: string }

/**
 * The person's way through the company, newest first: each start and end,
 * changes of job title, team and location, of working time and of name, as
 * HR Core keeps them dated. Planned ones are left out until their day.
 */
function milestonesOf(data: Overview, t: T, locale: string, today: string): Milestone[] {
  const out: Milestone[] = []
  const employments = [...data.employments].sort((a, b) => a.startDate.localeCompare(b.startDate))
  employments.forEach((e, i) => {
    out.push({ date: e.startDate, icon: 'briefcase', title: i === 0 ? t('ms_joined') : e.previous ? t('ms_moved', { entity: e.legalEntityName ?? '' }) : t('ms_rejoined'), detail: [e.jobTitle, e.legalEntityName].filter(Boolean).join(' · ') || undefined })
    const entries = [...e.assignments].sort((a, b) => a.validFrom.localeCompare(b.validFrom))
    entries.forEach((a, j) => {
      const before = entries[j - 1]
      if (!before || a.validFrom > today) return
      if ((a.jobTitle ?? null) !== (before.jobTitle ?? null)) out.push({ date: a.validFrom, icon: 'arrow-right', title: t('ms_job'), detail: [before.jobTitle, a.jobTitle].map((x) => x || '–').join(' → ') })
      if ((a.team ?? null) !== (before.team ?? null)) out.push({ date: a.validFrom, icon: 'users', title: t('ms_team'), detail: [before.teamName, a.teamName].map((x) => x || '–').join(' → ') })
      if ((a.location ?? null) !== (before.location ?? null)) out.push({ date: a.validFrom, icon: 'map-pin', title: t('ms_location'), detail: [before.locationName, a.locationName].map((x) => x || '–').join(' → ') })
    })
    const times = [...e.workingTimes].sort((a, b) => a.validFrom.localeCompare(b.validFrom))
    times.forEach((w, j) => {
      const before = times[j - 1]
      if (!before || w.validFrom > today || w.weeklyHours === before.weeklyHours) return
      out.push({ date: w.validFrom, icon: 'clock', title: t('ms_time'), detail: `${formatHours(before.weeklyHours, locale)} → ${t('perWeek', { h: formatHours(w.weeklyHours, locale) })}` })
    })
    if (e.exitDate && e.exitDate <= today) out.push({ date: e.exitDate, icon: 'log-out', title: t('ms_left') })
  })
  for (const p of data.payChanges) {
    out.push({ date: p.date, icon: 'tag', title: t('ms_pay'), detail: [p.percent !== null ? formatPercent(p.percent, locale) : null, p.reason ? t(`pay_reason_${p.reason}` as never) : null].filter(Boolean).join(' · ') || undefined })
  }
  for (const c of data.changes) if (c.kind === 'name' && c.applied) out.push({ date: c.validFrom, icon: 'user', title: t('ms_name'), detail: [c.firstName, c.lastName].filter(Boolean).join(' ') })
  return out.sort((a, b) => b.date.localeCompare(a.date))
}

function Timeline({ data }: { data: Overview }) {
  const today = usePersonDay(data.person.id)
  const { t, locale } = useT()
  const items = milestonesOf(data, t, locale, today)
  if (items.length < 2) return null
  return (
    <Section title={t('timeline')} description={t('timelineHint')}>
      <List>
        {items.map((m, i) => (
          <ListItem key={`${m.date}:${i}`} icon={m.icon} title={m.title} subtitle={m.detail} meta={formatDate(m.date, locale)} />
        ))}
      </List>
    </Section>
  )
}

/** Who reports to the person and who shares their manager, from the directory everyone reads. */
function Colleagues({ data }: { data: Overview }) {
  const { t } = useT()
  const navigate = useNavigate()
  const row = (c: Overview['reports'][number]) => (
    <ListItem
      key={c.id ?? c.name}
      {...(c.account ? { person: c.account } : { avatar: { name: c.name } })}
      title={c.name}
      subtitle={c.jobTitle ?? undefined}
      {...(c.id ? { onPress: () => navigate(`/people/${c.id}`) } : {})}
    />
  )
  return (
    <>
      {data.reports.length ? (
        <Section title={t('reports')} description={t('reportsHint')}>
          <List>{data.reports.map(row)}</List>
        </Section>
      ) : null}
      {data.peers.length ? (
        <Section title={t('peers')} description={t('peersHint')}>
          <List>{data.peers.map(row)}</List>
        </Section>
      ) : null}
    </>
  )
}

/** The time at the person's location now, e.g. for a call across time zones. */
function localTime(timeZone: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone, timeZoneName: 'short' }).format(new Date())
  } catch {
    return ''
  }
}

/** An exit HR may take back: recorded, not yet over, and not the end of a fixed term (that one goes by moving the contract end). */
function takesBack(e: EmploymentView): boolean {
  return Boolean(e.exitDate) && e.state !== 'left' && !(e.exitType === 'fixed-term-end' && e.exitDate === e.contractEndDate)
}

function ExitButtons({ employment, onExit }: { employment: EmploymentView; onExit: () => void }) {
  const { t } = useT()
  const takeBack = useAction(app, 'takeBackExit')
  return (
    <Stack direction="horizontal" gap="sm">
      {takesBack(employment) ? (
        <Button icon="undo" loading={takeBack.loading} onPress={() => void attempt(() => takeBack.run({ employment: employment.id }))}>
          {t('takeBackExit')}
        </Button>
      ) : null}
      <Button onPress={onExit}>{t('recordExit')}</Button>
    </Stack>
  )
}

function span(from: string, to: string | null | undefined, locale: string, t: T): string {
  return to ? `${formatDate(from, locale)} – ${formatDate(to, locale)}` : t('fromDate', { date: formatDate(from, locale) })
}

function EmploymentsView({ data, onNew }: { data: Overview; onNew: () => void }) {
  const { t, locale } = useT()
  const [open, setOpen] = useState<string | null>(null)
  const chosen = data.employments.find((e) => e.id === open) ?? null
  return (
    <Stack gap="md">
      {data.hr ? (
        <Stack direction="horizontal" justify="end">
          <Button icon="add" onPress={onNew}>
            {t('newEmployment')}
          </Button>
        </Stack>
      ) : null}
      <List>
        {data.employments.map((e) => (
          <ListItem
            key={e.id}
            icon="briefcase"
            title={[e.legalEntityName, t(`rel_${e.relationship}`)].filter(Boolean).join(' · ')}
            subtitle={span(e.startDate, e.exitDate, locale, t)}
            meta={e.personnelNumber ?? undefined}
            properties={[{ type: 'text', label: t(`emp_${e.state}`) }]}
            selected={open === e.id}
            onPress={() => setOpen(e.id)}
          />
        ))}
      </List>
      <EmploymentPanel employment={chosen} sameEmployer={chosen ? data.employments.filter((x) => x.legalEntity === chosen.legalEntity) : []} hr={data.hr} onClose={() => setOpen(null)} />
    </Stack>
  )
}

/** An employment's own fields: personnel number, relationship and dates, editable by HR while it runs. */
export function EmploymentFields({ employment: e, hr, withState = false }: { employment: EmploymentView; hr: boolean; withState?: boolean }) {
  const { t, locale } = useT()
  const update = useAction(app, 'updateEmployment')
  // HR of another legal entity reads this employment only as the person's manager or as the person themself.
  const editable = hr && e.hr && e.state !== 'left'
  // The ZUS reports are often filed after the exit, so HR records them on an ended employment too (PL32).
  const zusEditable = hr && e.hr
  const save = (field: string) => (value: string | string[]) => void attempt(() => update.run({ employment: e.id, [field]: typeof value === 'string' ? value.trim() || null : value }))
  const masked = new Set(e.masked ?? [])
  // Asked only where the legal entity's country counts leave by seniority built up before (PQ3); a German entity never sees it.
  const leaveSeniority = asksLeaveSeniority(e.legalEntityCountry) && !masked.has('leaveSeniorityFrom')
  const shown = (field: 'exitType' | 'noticeReceivedOn' | 'exitReason' | 'regretted' | 'exitMode' | 'exitLegalBasis') => Boolean(e.exitDate) && !masked.has(field) && e[field] !== null && e[field] !== undefined
  const date = (label: string, field: 'startDate' | 'seniorityDate' | 'leaveSeniorityFrom' | 'probationEndDate' | 'contractEndDate', required = false) => (
    <DayProperty label={label} value={e[field]} editable={Boolean(editable)} required={required} onSave={(v) => save(field)(v ?? '')} />
  )
  return (
    <Stack gap="sm">
      <Properties>
        {withState ? (
          <Property label={t('state')} type="badge" value={t(`emp_${e.state}`)} tones={{ [t(`emp_${e.state}`)]: EMPLOYMENT_TONES[e.state as EmploymentState] }} readOnly />
        ) : null}
        <Property label={t('personnelNumber')} value={e.personnelNumber ?? ''} readOnly={!editable} onChange={editable ? save('personnelNumber') : undefined} />
        <Property
          label={t('relationship')}
          type="select"
          value={e.relationship}
          options={RELATIONSHIPS.map((r) => ({ value: r, label: t(`rel_${r}`) }))}
          readOnly={!editable || e.state !== 'hired'}
          onChange={editable && e.state === 'hired' ? save('relationship') : undefined}
        />
        {date(t('startDate'), 'startDate', true)}
        {masked.has('seniorityDate') ? null : date(t('seniorityDate'), 'seniorityDate')}
        {leaveSeniority ? date(t('leaveSeniorityFrom'), 'leaveSeniorityFrom') : null}
        {date(t('probationEndDate'), 'probationEndDate')}
        {e.probationEndDate ? (
          <Property
            label={t('probationOutcome')}
            type="select"
            value={e.probationOutcome ?? ''}
            placeholder={t('probation_open')}
            options={PROBATION_OUTCOMES.map((o) => ({ value: o, label: t(`probation_${o}`) }))}
            readOnly={!editable}
            onChange={editable ? save('probationOutcome') : undefined}
          />
        ) : null}
        {date(t('contractEndDate'), 'contractEndDate')}
        {e.legalEntityCountry === 'PL' && e.startDate >= '1999-01-01' && e.startDate < '2019-01-01' && !masked.has('zusReported') ? (
          <>
            <Property label={t('zusReported')} type="checkbox" value={e.zusReported ? 'true' : 'false'} readOnly={!zusEditable} onChange={zusEditable ? (v) => void attempt(() => update.run({ employment: e.id, zusReported: v === 'true' })) : undefined} />
            {e.zusReported || e.zusReportedOn ? (
              <DayProperty label={t('zusReportedOn')} value={e.zusReportedOn} editable={Boolean(zusEditable)} onSave={(v) => void attempt(() => update.run({ employment: e.id, zusReportedOn: v }))} />
            ) : null}
            <Text size="sm" tone="muted">
              {t('zusReportedHint')}
            </Text>
          </>
        ) : null}
        {e.legalEntityCountry === 'PL' && !masked.has('contractKind') ? (
          <Property
            label={t('contractKind')}
            type="select"
            value={contractKindOf(e)}
            options={CONTRACT_KINDS.map((k) => ({ value: k, label: t(`contractKind_${k}`) }))}
            readOnly={!editable}
            onChange={editable ? save('contractKind') : undefined}
          />
        ) : null}
        {e.contractEndDate && !masked.has('fixedTermWithReason') ? (
          <>
            <Property
              label={t('fixedTermWithReason')}
              type="checkbox"
              value={e.fixedTermWithReason ? 'true' : 'false'}
              readOnly={!editable}
              onChange={editable ? (v) => void attempt(() => update.run({ employment: e.id, fixedTermWithReason: v === 'true' })) : undefined}
            />
            {e.contractExtensions ? <Property label={t('contractExtensions')} value={String(e.contractExtensions)} readOnly /> : null}
          </>
        ) : null}
        {masked.has('collectiveAgreement') ? null : (
          <Property label={t('collectiveAgreement')} value={e.collectiveAgreement ?? ''} readOnly={!editable} onChange={editable ? save('collectiveAgreement') : undefined} />
        )}
        {e.legalEntityCountry === 'DE' && !masked.has('executive') ? (
          <>
            <Property label={t('executive')} type="checkbox" value={e.executive ? 'true' : 'false'} readOnly={!editable} onChange={editable ? (v) => void attempt(() => update.run({ employment: e.id, executive: v === 'true' })) : undefined} />
            <Stack direction="horizontal" justify="start">
              <Popover label={t('executiveWhat')} variant="ghost" size="sm" width="md">
                <Stack gap="sm">
                  <Text>{t('executiveMeans')}</Text>
                  <Text>{t('executiveEffect')}</Text>
                </Stack>
              </Popover>
            </Stack>
          </>
        ) : null}
        <Property label={t('jobDescription')} value={e.jobDescription ?? ''} readOnly={!editable} onChange={editable ? save('jobDescription') : undefined} />
        <Property label={t('exitDate')} value={formatDate(e.exitDate, locale)} placeholder={t('noExit')} readOnly />
        {e.lastWorkingDay ? <Property label={t('lastWorkingDay')} value={formatDate(e.lastWorkingDay, locale)} readOnly /> : null}
        {shown('exitType') ? <Property label={t('exitType')} value={t(`exitType_${e.exitType as ExitType}`)} readOnly /> : null}
        {shown('noticeReceivedOn') ? <Property label={t('noticeReceivedOn')} value={formatDate(e.noticeReceivedOn, locale)} readOnly /> : null}
        {shown('exitMode') ? <Property label={t('exitMode')} value={e.exitMode ? t(`exitMode_${e.exitMode}`) : ''} readOnly /> : null}
        {shown('exitLegalBasis') ? <Property label={t('exitLegalBasis')} value={e.exitLegalBasis ?? ''} readOnly /> : null}
        {shown('exitReason') ? <Property label={t('exitReason')} value={e.exitReason ?? ''} readOnly /> : null}
        {shown('regretted') ? <Property label={t('regretted')} value={e.regretted ? t('yes') : t('no')} readOnly /> : null}
      </Properties>
      {leaveSeniority && editable ? (
        <Text tone="muted" size="sm">
          {t('leaveSeniorityHint')}
        </Text>
      ) : null}
      <CustomFields app={app} collection="employments" record={e} readOnly={!editable} />
      {e.warnings.length ? (
        <Banner tone="warning" title={t('warningsTitle')}>
          {e.warnings.map((w) => t(`warn_${w}`)).join(' ')}
        </Banner>
      ) : null}
      {e.state !== 'hired' && editable ? (
        <Text tone="muted" size="sm">
          {t('relationshipHint')}
        </Text>
      ) : null}
    </Stack>
  )
}

function EmploymentPanel({ employment: e, sameEmployer, hr, onClose }: { employment: EmploymentView | null; sameEmployer: readonly EmploymentView[]; hr: boolean; onClose: () => void }) {
  const { t, locale } = useT()
  const [exiting, setExiting] = useState(false)
  const editable = hr && e !== null && e.hr && e.state !== 'left'
  return (
    <Dialog
      open={e !== null}
      side="right"
      modal={false}
      size="md"
      title={e ? [e.legalEntityName, t(`rel_${e.relationship}`)].filter(Boolean).join(' · ') : ''}
      header={e ? <Badge tone={EMPLOYMENT_TONES[e.state as EmploymentState]}>{t(`emp_${e.state}`)}</Badge> : undefined}
      onClose={onClose}
      actions={editable && e?.exits ? <ExitButtons employment={e} onExit={() => setExiting(true)} /> : undefined}
    >
      {e ? (
        <Stack gap="md">
          <EmploymentFields employment={e} hr={hr} />
          <Properties>
            <Property label={t('jobTitle')} value={e.jobTitle ?? ''} readOnly />
            <Property label={t('team')} value={e.teamName ?? ''} readOnly />
            <Property label={t('manager')} value={e.managerName ?? ''} readOnly />
            {e.dottedLineManagerName ? <Property label={t('dottedLineManager')} value={e.dottedLineManagerName} readOnly /> : null}
            <Property label={t('location')} value={e.locationName ?? ''} readOnly />
            <Property label={t('costCenter')} value={costCenterText(e, locale)} readOnly />
          </Properties>
          {editable && e.exits ? <ExitDialog open={exiting} employment={e} sameEmployer={sameEmployer} onClose={() => setExiting(false)} /> : null}
        </Stack>
      ) : null}
    </Dialog>
  )
}

function AssignDialog({ open, employment, onClose }: { open: boolean; employment: EmploymentView; onClose: () => void }) {
  const today = useEmploymentDay(employment)
  const { t, lang } = useT()
  const assign = useAction(app, 'assign')
  const choices = useChoices()
  const initial = {
    validFrom: '',
    team: employment.team ?? '',
    manager: employment.manager ?? '',
    dottedLineManager: employment.dottedLineManager ?? '',
    location: employment.location ?? '',
    workMode: employment.workMode ?? '',
    jobTitle: employment.jobTitle ?? '',
    costCenter: employment.costCenter ?? '',
  }
  const [form, setForm] = useState(initial)
  const [until, setUntil] = useState('')
  const initialSplit: SplitRow[] = employment.costShares.map((c) => ({ code: c.code, share: String(c.share) }))
  const [split, setSplit] = useState<SplitRow[] | null>(null)
  // HR with the pay right changes the base pay from the same date, as one change that is approved as one.
  const pay = useEditablePay(employment.employee, employment.id, open)
  const [payDraft, setPayDraft] = useState<PayDraft>(payDraftOf(null))
  // The pay arrives after the dialog opened: its currency and kind are the start, until HR switches the change on.
  useEffect(() => {
    if (open) setPayDraft((d) => (d.on ? d : payDraftOf(pay)))
  }, [pay?.id, pay?.current?.id])
  useEffect(() => {
    if (open) {
      setForm({ ...initial, validFrom: today })
      setUntil('')
      setSplit(initialSplit.length ? initialSplit : null)
      setPayDraft(payDraftOf(pay))
    }
    // The form starts from the employment as it is when the dialog opens.
  }, [open])
  const set = (k: keyof typeof initial) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  const changed = (k: Exclude<keyof typeof initial, 'validFrom'>) => (form[k] !== initial[k] ? { [k]: form[k].trim() || null } : {})
  async function submit() {
    const ok = await attemptChange(() =>
      assign.run({
        language: lang,
        employment: employment.id,
        validFrom: form.validFrom,
        ...(until ? { until } : {}),
        ...changed('team'),
        ...changed('manager'),
        ...changed('dottedLineManager'),
        ...changed('location'),
        ...(form.workMode !== initial.workMode ? { workMode: (form.workMode || null) as (typeof WORK_MODES)[number] | null } : {}),
        ...changed('jobTitle'),
        ...(split
          ? JSON.stringify(split) !== JSON.stringify(initialSplit)
            ? { costShares: Object.fromEntries(split.map((r) => [r.code.trim(), Number(r.share.replace(',', '.'))])) }
            : {}
          : initialSplit.length
            ? { costCenter: form.costCenter.trim() || null }
            : changed('costCenter')),
        ...(until ? {} : payInputOf(payDraft)),
      }),
      t('proposal_orgSent'),
    )
    if (ok) onClose()
  }
  return (
    <Dialog
      open={open}
      title={t('planChange')}
      description={t('planChangeHint')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!form.validFrom || (!until && !payDraftReady(payDraft))} loading={assign.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('validFrom')} type="date" value={form.validFrom} onChange={set('validFrom')} required />
          <TextField label={t('until')} type="date" value={until} description={t('untilHint')} onChange={setUntil} />
          <JobTitleField value={form.jobTitle} onChange={set('jobTitle')} />
          <Select label={t('team')} value={shown(form.team)} options={[{ value: shown(''), label: t('none') }, ...choices.teamOptions]} onChange={(v) => set('team')(picked(v))} />
          <Select
            label={t('manager')}
            value={form.manager}
            searchable
            placeholder={t('none')}
            options={[{ value: '', label: t('none') }, ...choices.peopleOptions.filter((o) => o.value !== employment.employee)]}
            onChange={set('manager')}
          />
          <Select
            label={t('dottedLineManager')}
            value={form.dottedLineManager}
            searchable
            placeholder={t('none')}
            options={[{ value: '', label: t('none') }, ...choices.peopleOptions.filter((o) => o.value !== employment.employee)]}
            onChange={set('dottedLineManager')}
          />
          <Select label={t('location')} value={shown(form.location)} options={[{ value: shown(''), label: t('none') }, ...choices.locationOptions]} onChange={(v) => set('location')(picked(v))} />
          <Select label={t('workMode')} value={shown(form.workMode)} options={[{ value: shown(''), label: t('none') }, ...WORK_MODES.map((m) => ({ value: m, label: t(`workMode_${m}`) }))]} onChange={(v) => set('workMode')(picked(v))} />
          <Switch
            label={t('splitCostCenters')}
            description={t('splitCostCentersHint')}
            checked={split !== null}
            onChange={(on) => setSplit(on ? (initialSplit.length ? initialSplit : [{ code: form.costCenter, share: '50' }, { code: '', share: '50' }]) : null)}
          />
          {split ? <CostSplitField rows={split} legalEntity={employment.legalEntity} onChange={setSplit} /> : <CostCenterField value={form.costCenter} legalEntity={employment.legalEntity} onChange={set('costCenter')} />}
          {pay ? <PayChangeFields draft={payDraft} temporary={Boolean(until)} onChange={setPayDraft} /> : null}
        </Stack>
      </Form>
    </Dialog>
  )
}

function ExitDialog({ open, employment, sameEmployer, onClose }: { open: boolean; employment: EmploymentView; sameEmployer: readonly EmploymentView[]; onClose: () => void }) {
  const { t, locale } = useT()
  const end = useAction(app, 'endEmployment')
  const polish = employment.legalEntityCountry === 'PL'
  const empty = { exitDate: '', exitType: '', lastWorkingDay: '', noticeReceivedOn: '', exitReason: '', regretted: false, handOverToManager: false, exitMode: '', exitLegalBasis: '' }
  const [form, setForm] = useState(empty)
  useEffect(() => {
    if (!open) return
    const e = employment
    setForm({
      exitDate: e.exitDate ?? e.contractEndDate ?? '',
      exitType: e.exitType ?? (e.contractEndDate && !e.exitDate ? 'fixed-term-end' : ''),
      lastWorkingDay: e.lastWorkingDay ?? '',
      noticeReceivedOn: e.noticeReceivedOn ?? '',
      exitReason: e.exitReason ?? '',
      regretted: Boolean(e.regretted),
      handOverToManager: false,
      exitMode: e.exitMode ?? '',
      exitLegalBasis: e.exitLegalBasis ?? '',
    })
    // The form starts from the exit as recorded when the dialog opens.
  }, [open])
  const set = (k: 'exitDate' | 'exitType' | 'lastWorkingDay' | 'noticeReceivedOn' | 'exitReason' | 'exitLegalBasis') => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  // A Polish exit proposes the mode from the type, and the basis from the mode, until HR changes them.
  const mode = (form.exitMode || (form.exitType ? PL_MODE_OF_EXIT[form.exitType as ExitType] : null) || '') as PlExitMode | ''
  // The earliest end follows the law of the legal entity: art. 34 and 36 KP in Poland, § 622 BGB in Germany, none elsewhere.
  const german = !employment.legalEntityCountry || employment.legalEntityCountry === 'DE'
  const by = form.exitType === 'dismissal' ? 'employer' : form.exitType === 'resignation' ? 'employee' : null
  const hint = german && by && form.noticeReceivedOn
    ? earliestEnd({ received: form.noticeReceivedOn, by, tenureFrom: employment.seniorityDate ?? employment.startDate, probationEndDate: employment.probationEndDate ?? null })
    : null
  const plNotice = polish && form.noticeReceivedOn && (mode === 'notice-by-employer' || mode === 'notice-by-employee') ? plNoticeGiven(employment, sameEmployer, form.noticeReceivedOn) : null
  async function submit() {
    const ok = await attempt(() =>
      end.run({
        employment: employment.id,
        exitDate: form.exitDate,
        exitType: form.exitType as ExitType,
        lastWorkingDay: form.lastWorkingDay || null,
        noticeReceivedOn: form.noticeReceivedOn || null,
        exitReason: form.exitReason.trim() || null,
        regretted: form.regretted,
        handOverToManager: form.handOverToManager,
        ...(polish && mode ? { exitMode: mode, exitLegalBasis: form.exitLegalBasis.trim() || PL_EXIT_BASIS[mode] } : {}),
      }),
    )
    if (ok) onClose()
  }
  return (
    <Dialog
      open={open}
      title={t('recordExit')}
      description={t('recordExitHint')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!form.exitDate || !form.exitType} loading={end.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <Select label={t('exitType')} value={form.exitType} placeholder={t('choose')} options={EXIT_TYPES.map((x) => ({ value: x, label: t(`exitType_${x}`) }))} onChange={set('exitType')} />
          <TextField label={t('noticeReceivedOn')} type="date" value={form.noticeReceivedOn} onChange={set('noticeReceivedOn')} />
          <TextField label={t('exitDate')} type="date" value={form.exitDate} min={employment.startDate} onChange={set('exitDate')} required />
          {hint ? (
            <Banner tone={form.exitDate && form.exitDate < hint ? 'warning' : 'info'} title={t('earliestEnd', { date: formatDate(hint, locale) })}>
              {t('earliestEndHint')}
            </Banner>
          ) : null}
          {plNotice ? (
            <Banner tone={form.exitDate && form.exitDate < plNotice.end ? 'warning' : 'info'} title={t('earliestEndKp', { date: formatDate(plNotice.end, locale), period: t(`st_period_${plNotice.period}`), basis: plNotice.basis })}>
              {t('earliestEndHintKp')}
            </Banner>
          ) : null}
          <TextField label={t('lastWorkingDay')} type="date" value={form.lastWorkingDay} min={employment.startDate} max={form.exitDate || undefined} description={t('lastWorkingDayHint')} onChange={set('lastWorkingDay')} />
          {polish ? (
            <>
              <Select label={t('exitMode')} value={mode} placeholder={t('choose')} options={PL_EXIT_MODES.map((m) => ({ value: m, label: t(`exitMode_${m}`) }))} onChange={(v) => setForm((f) => ({ ...f, exitMode: v, exitLegalBasis: '' }))} />
              <TextField label={t('exitLegalBasis')} value={form.exitLegalBasis} placeholder={mode ? PL_EXIT_BASIS[mode] : undefined} description={t('exitLegalBasisHint')} onChange={set('exitLegalBasis')} />
            </>
          ) : null}
          <TextField label={t('exitReason')} value={form.exitReason} onChange={set('exitReason')} />
          <Switch label={t('regretted')} description={t('regrettedHint')} checked={form.regretted} onChange={(v) => setForm((f) => ({ ...f, regretted: v }))} />
          <Switch label={t('handOverToManager')} description={t('handOverToManagerHint')} checked={form.handOverToManager} onChange={(v) => setForm((f) => ({ ...f, handOverToManager: v }))} />
          <Text tone="muted" size="sm">
            {t('exitDetailsHr')}
          </Text>
        </Stack>
      </Form>
    </Dialog>
  )
}

const DAY_KEYS = { hoursMon: 'mon', hoursTue: 'tue', hoursWed: 'wed', hoursThu: 'thu', hoursFri: 'fri', hoursSat: 'sat', hoursSun: 'sun' } as const

function WorkingTimeDialog({ open, employment, onClose, propose = false }: { open: boolean; employment: EmploymentView; onClose: () => void; propose?: boolean }) {
  const today = useEmploymentDay(employment)
  const { t, lang, locale } = useT()
  const setTime = useAction(app, 'setWorkingTime')
  const proposeTime = useAction(app, 'proposeWorkingTime')
  const choices = useChoices()
  const [validFrom, setValidFrom] = useState('')
  const [template, setTemplate] = useState('')
  const [kind, setKind] = useState('')
  const [hours, setHours] = useState<Record<string, string>>({})
  const [leave, setLeave] = useState('')
  useEffect(() => {
    if (!open) return
    setValidFrom(today)
    setTemplate('')
    setKind('')
    setHours({})
    setLeave('')
  }, [open])
  const number = (v: string | undefined) => (v === undefined || v.trim() === '' ? undefined : Number(v.replace(',', '.')))
  const given = Object.fromEntries(WEEKDAYS.flatMap((d) => (number(hours[d]) === undefined ? [] : [[d, number(hours[d])]])))
  // What the server writes when HR leaves the leave days empty and picks no template: the figure before, scaled to the new days a week.
  const before = validFrom ? inEffect(employment.workingTimes, validFrom) : null
  const fromDays = before ? (before.daysPerWeek ?? daysPerWeekOf(before)) : 0
  const toDays = before ? daysAfterChange(before, { ...Object.fromEntries(WEEKDAYS.map((d) => [d, before[d] ?? 0])), ...given }) : 0
  const scaled = before && !template ? carriedLeave(before.leaveEntitlement, fromDays, toDays) : null
  const scaledHint =
    before && scaled !== null && scaled !== before.leaveEntitlement
      ? t('leaveScaledHint', { from: formatHours(before.leaveEntitlement!, locale), fromDays: formatHours(fromDays, locale), to: formatHours(scaled, locale), toDays: formatHours(toDays, locale) })
      : undefined
  async function submit() {
    const ok = propose
      ? await attemptChange(() => proposeTime.run({ employment: employment.id, validFrom, ...(template ? { template } : {}), ...(kind ? { kind: kind as (typeof WORKING_TIME_KINDS)[number] } : {}), ...given, language: lang }), t('proposal_sent'))
      : await attempt(() =>
          setTime.run({ employment: employment.id, validFrom, ...(template ? { template } : {}), ...(kind ? { kind } : {}), ...given, ...(number(leave) !== undefined ? { leaveEntitlement: number(leave) } : {}) }),
        )
    if (ok) onClose()
  }
  return (
    <Dialog
      open={open}
      title={propose ? t('proposeWorkingTime') : t('changeWorkingTime')}
      description={propose ? t('proposeWorkingTimeHint') : t('changeWorkingTimeHint')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!validFrom} loading={setTime.loading || proposeTime.loading}>
            {propose ? t('propose') : t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('validFrom')} type="date" value={validFrom} {...(propose ? { min: today } : {})} onChange={setValidFrom} required />
          <Select
            label={t('template')}
            value={template}
            placeholder={choices.templates.length ? t('keepAsIs') : t('noTemplatesYet')}
            options={templatesFor(choices.templates, employment.legalEntity).map((x) => ({ value: x.id, label: x.name }))}
            onChange={setTemplate}
          />
          <Select label={t('kind')} value={kind} placeholder={t('keepAsIs')} options={WORKING_TIME_KINDS.map((k) => ({ value: k, label: t(`kind_${k}`) }))} onChange={setKind} />
          {WEEKDAYS.map((d) => (
            <TextField key={d} label={t(DAY_KEYS[d])} type="number" min="0" max="24" step="0.25" suffix="h" value={hours[d] ?? ''} placeholder={t('keepAsIs')} onChange={(v) => setHours((h) => ({ ...h, [d]: v }))} />
          ))}
          {propose ? null : (
            <TextField
              label={t('leaveEntitlement')}
              type="number"
              min="0"
              max="366"
              value={leave}
              placeholder={scaledHint ? formatHours(scaled!, locale) : t('keepAsIs')}
              {...(scaledHint ? { description: scaledHint } : {})}
              onChange={setLeave}
            />
          )}
        </Stack>
      </Form>
    </Dialog>
  )
}

type Planned = { date: string; hours: number; scheduled: number; reason: PlannedReason; holiday?: string; companyDay?: string }

export function TimeView({ data, onChange }: { data: Overview; onChange: () => void }) {
  const personToday = usePersonDay(data.person.id)
  const { t, locale, lang } = useT()
  const remove = useAction(app, 'removeWorkingTime')
  const proposals = useProposals(data.person.id)
  const [proposing, setProposing] = useState(false)
  const [chosen, setChosen] = useState(data.current ?? data.employments[0]?.id ?? '')
  const [day, setDay] = useState(personToday)
  const employment = data.employments.find((e) => e.id === chosen) ?? null
  const planned = useReadAction<Planned>(app, 'plannedHours', employment && day ? { employment: employment.id, date: day } : null, {
    collections: ['workingTimes', 'companyDays', 'locations', 'orgAssignments', 'employments'],
  })
  const today = personToday
  if (!employment) return <EmptyState icon="clock" title={t('noEmployment')} />
  const reason = planned.data ? t(`reason_${planned.data.reason}`) + (planned.data.holiday ? ` · ${planned.data.holiday}` : planned.data.companyDay ? ` · ${planned.data.companyDay}` : '') : ''
  return (
    <Stack gap="lg">
      {data.employments.length > 1 ? (
        <Select label={t('employment')} value={chosen} options={data.employments.map((e) => ({ value: e.id, label: `${e.legalEntityName ?? ''} · ${span(e.startDate, e.exitDate, locale, t)}` }))} onChange={setChosen} />
      ) : null}
      <Section
        title={t('workingTime')}
        description={t('timeSectionHint')}
        actions={
          employment.hr && employment.state !== 'left' ? (
            <Button icon="edit" onPress={onChange}>{t('changeWorkingTime')}</Button>
          ) : data.self && employment.state !== 'left' && proposals.modes && proposals.modes.workingTime !== 'hr' ? (
            <Button icon="edit" onPress={() => setProposing(true)}>{proposals.modes.workingTime === 'approval' ? t('proposeWorkingTime') : t('changeWorkingTime')}</Button>
          ) : undefined
        }
      >
        {employment.workingTimes.length ? (
          <List>
            {employment.workingTimes.map((w) => (
              <ListItem
                key={w.id}
                icon={w.validFrom > today ? 'clock' : 'history'}
                title={[span(w.validFrom, w.validTo, locale, t), t('perWeek', { h: formatHours(w.weeklyHours, locale) }), w.daysPerWeek ? t('daysPerWeek', { n: formatHours(w.daysPerWeek, locale) }) : null, w.fte !== null && w.fte !== undefined ? t('fte', { n: formatHours(w.fte, locale) }) : null].filter(Boolean).join(' · ')}
                subtitle={[(w.weeks ?? 1) > 1 ? t(pluralKey(lang, 'weekPattern', w.weeks!), { n: w.weeks! }) : null, WEEKDAYS.map((d) => `${t(DAY_KEYS[d])} ${formatHours(w[d], locale)}`).join(' · ')].filter(Boolean).join(' · ')}
                preview={[w.model, t(`kind_${w.kind}`), w.leaveEntitlement !== null && w.leaveEntitlement !== undefined ? t('leaveDays', { n: formatHours(w.leaveEntitlement, locale) }) : null, w.statutoryLeave != null && showsStatutoryLeave(employment.legalEntityCountry) ? t('statutoryPart', { n: formatHours(w.statutoryLeave, locale) }) : null].filter(Boolean).join(' · ')}
                meta={w.validFrom > today ? t('planned') : undefined}
                menu={employment.hr && w.validFrom > today ? [{ id: 'remove', label: t('cancelChange'), icon: 'trash', tone: 'danger' }] : undefined}
                onMenuSelect={() => void attempt(() => remove.run({ entry: w.id }))}
              />
            ))}
          </List>
        ) : (
          <Banner tone="info" title={t('noWorkingTime')}>
            {data.hr ? t('noWorkingTimeHint') : t('noWorkingTimeAsk')}
          </Banner>
        )}
      </Section>
      {data.self && !employment.hr ? <WorkingTimeDialog open={proposing} employment={employment} propose onClose={() => setProposing(false)} /> : null}
      <Section title={t('plannedHours')} description={t('plannedHoursHint')}>
        <Stack gap="md">
          <TextField label={t('day')} type="date" value={day} onChange={setDay} />
          {planned.data ? <Stat label={reason} value={t('hoursValue', { h: formatHours(planned.data.hours, locale) })} hint={planned.data.scheduled !== planned.data.hours ? t('insteadOf', { h: formatHours(planned.data.scheduled, locale) }) : undefined} /> : null}
        </Stack>
      </Section>
    </Stack>
  )
}

/** Fields HR Core derives for access; a change of only these is not part of the history people read. */
const DERIVED = ['teamHr', 'exitHr', 'privateHr', 'viewers', 'managers', 'account', 'readerApps', 'syncedOf']

/** Field names of the history in the viewer's language. */
const HISTORY_FIELDS = [
  'title', 'firstName', 'lastName', 'displayName', 'workEmail', 'workPhone', 'state', 'personnelNumber', 'relationship', 'startDate', 'seniorityDate',
  'leaveSeniorityFrom', 'probationEndDate', 'probationOutcome', 'contractEndDate', 'fixedTermWithReason', 'contractExtensions', 'exitDate', 'lastWorkingDay', 'exitType',
  'noticeReceivedOn', 'exitReason', 'regretted', 'team', 'manager', 'location', 'workMode', 'jobTitle', 'costCenter', 'dottedLineManager', 'jobDescription',
  'collectiveAgreement', 'legalEntity', 'hiddenInOrgChart',
] as const

/** Values of the history as the person page shows them: dates, states, kinds and yes or no in the viewer's language. */
function historyValue(field: string, value: unknown, t: T, locale: string): string | undefined {
  if (value === null || value === undefined || value === '') return undefined
  if (typeof value === 'boolean') return value ? t('yes') : t('no')
  if (typeof value !== 'string') return undefined
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return formatDate(value, locale)
  if (field === 'relationship') return t(`rel_${value}` as never)
  if (field === 'workMode') return t(`workMode_${value}` as never)
  if (field === 'exitType') return t(`exitType_${value}` as never)
  if (field === 'probationOutcome') return t(`probation_${value}` as never)
  // People are joining, active, departing or former; employments hired, active, leaving or left.
  if (field === 'state') return ['hired', 'leaving', 'left'].includes(value) ? t(`emp_${value}` as never) : t(`state_${value}` as never)
  return undefined
}

export function HistoryView({ data, current }: { data: Overview; current: EmploymentView | null }) {
  const { t, locale } = useT()
  const labels = { fields: Object.fromEntries(HISTORY_FIELDS.map((f) => [f, t(f === 'hiddenInOrgChart' ? 'hiddenInChart' : f)])) }
  const formatValue = (field: string, value: unknown) => historyValue(field, value, t, locale)
  const [chosen, setChosen] = useState(current?.id ?? data.employments[0]?.id ?? '')
  const employment = data.employments.find((e) => e.id === chosen) ?? null
  return (
    <Stack gap="lg">
      <Text tone="muted">{t('historyHint')}</Text>
      <Section title={t('person')} description={t('historyPersonHint')}>
        <AuditLog app={app} collection="employees" id={data.person.id} version={data.person.version} appName={t('appName')} labels={labels} formatValue={formatValue} hide={DERIVED} />
      </Section>
      {employment ? (
        <Section title={t('employment')} description={t('historyEmploymentHint')}>
          <Stack gap="md">
            {data.employments.length > 1 ? (
              <Select label={t('employment')} value={chosen} options={data.employments.map((e) => ({ value: e.id, label: `${e.legalEntityName ?? ''} · ${span(e.startDate, e.exitDate, locale, t)}` }))} onChange={setChosen} />
            ) : null}
            <AuditLog app={app} collection="employments" id={employment.id} version={employment.version} appName={t('appName')} labels={labels} formatValue={formatValue} hide={DERIVED} />
          </Stack>
        </Section>
      ) : null}
      <ProposalHistory employee={data.person.id} />
    </Stack>
  )
}

type DetailKey =
  | 'dateOfBirth'
  | 'nationality'
  | 'privateAddress'
  | 'privatePostalCode'
  | 'privateCity'
  | 'privateCountry'
  | 'privateEmail'
  | 'privatePhone'
  | 'emergencyContact'
  | 'workPermit'
  | 'birthName'
  | 'namePrefix'
  | 'nameSuffix'
  | 'birthPlace'
  | 'birthCountry'
  | 'workPermitValidUntil'
  | 'disabilityValidUntil'
  | 'disabilitySince'

export function DetailsView({ data }: { data: Overview }) {
  const personToday = usePersonDay(data.person.id)
  const { t, locale } = useT()
  const save = useAction(app, 'savePersonalDetails')
  const remove = useAction(app, 'removePersonalChange')
  const [moving, setMoving] = useState(false)
  const d = data.details
  const masked = new Set(d?.masked ?? [])
  const editable = data.hr || data.self
  const added = useCustomFields(app, 'personalDetails').fields
  const { lang } = useT()
  const run = (patch: Record<string, unknown>) => void attemptChange(() => save.run({ employee: data.person.id, ...patch, ...(data.self ? { language: lang } : {}) }), t('proposal_sent'))
  const field = (label: string, key: DetailKey, type?: 'date' | 'country') => {
    const value = masked.has(key) ? '' : ((d?.[key] as string | undefined) ?? '')
    const open = editable && !masked.has(key)
    const placeholder = masked.has(key) ? t('hidden') : undefined
    const change = (v: string | string[] | null) => run({ [key]: typeof v === 'string' ? v.trim() || null : null })
    if (type === 'date') return <DayProperty label={label} value={value} editable={open} placeholder={placeholder} onSave={change} />
    // A country shows by its name in the reader's language, never as its code (IN → Indien, Indie).
    if (type === 'country')
      return open ? (
        <Property label={label} type="select" value={value} options={countryOptions(locale, value || null)} onChange={change} />
      ) : (
        <Property label={label} value={countryName(value, locale)} placeholder={placeholder} readOnly />
      )
    return <Property label={label} value={value} placeholder={placeholder} readOnly={!open} onChange={editable ? change : undefined} />
  }
  const today = personToday
  // The identifier follows the countries of the person's legal entities; one that has none shows nothing (a German entity never sees PESEL).
  const offered = nationalIdTypesFor(data.employments.map((e) => e.legalEntityCountry))
  const kept = (d?.nationalIdType ?? null) as NationalIdType | null
  const idType = kept && (offered.includes(kept) || d?.nationalId) ? kept : (offered[0] ?? null)
  // German law's fields (DEÜV name parts, GdB and equal status under SGB IX) only where the person works in Germany; a
  // person of no legal entity's country yet sees them, as the hire does.
  const german = data.employments.length === 0 || data.employments.some((e) => !e.legalEntityCountry || e.legalEntityCountry === 'DE')
  return (
    <Stack gap="lg">
      <Text tone="muted">{data.self ? t('detailsSelfHint') : t('detailsHint')}</Text>
      <Section title={t('personalDetails')} description={t('personalDetailsSectionHint')}>
        <Properties>
          {field(t('dateOfBirth'), 'dateOfBirth', 'date')}
          {field(t('birthName'), 'birthName')}
          {german || d?.namePrefix ? field(t('namePrefix'), 'namePrefix') : null}
          {german || d?.nameSuffix ? field(t('nameSuffix'), 'nameSuffix') : null}
          {field(t('birthPlace'), 'birthPlace')}
          {field(t('birthCountry'), 'birthCountry', 'country')}
          <Property
            label={t('gender')}
            type="select"
            value={masked.has('gender') ? '' : (d?.gender ?? '')}
            placeholder={masked.has('gender') ? t('hidden') : undefined}
            options={GENDERS.map((g) => ({ value: g, label: t(`gender_${g}`) }))}
            readOnly={!editable || masked.has('gender')}
            onChange={editable ? (v) => run({ gender: typeof v === 'string' && v ? v : null }) : undefined}
          />
          {field(t('nationality'), 'nationality', 'country')}
          {idType ? (
            <Property
              label={t(`nationalId_${idType}`)}
              value={masked.has('nationalId') ? '' : (d?.nationalId ?? '')}
              placeholder={masked.has('nationalId') ? t('hidden') : undefined}
              readOnly={!editable || masked.has('nationalId')}
              onChange={editable ? (v) => run({ nationalIdType: idType, nationalId: typeof v === 'string' ? v.trim() || null : null }) : undefined}
            />
          ) : null}
          {field(t('privateEmail'), 'privateEmail')}
          {field(t('privatePhone'), 'privatePhone')}
          {field(t('emergencyContact'), 'emergencyContact')}
          <Property
            label={t('shareBirthday')}
            type="checkbox"
            value={d?.shareBirthday ? 'true' : 'false'}
            readOnly={!(data.self || (data.hr && d?.shareBirthday))}
            onChange={data.self || (data.hr && d?.shareBirthday) ? (v) => run({ shareBirthday: v === 'true' }) : undefined}
          />
        </Properties>
        <Text tone="muted" size="sm">
          {t('shareBirthdayHint')}
        </Text>
        {d ? (
          <CustomFields app={app} collection="personalDetails" record={d} readOnly={!editable} />
        ) : editable && added.length ? (
          <Stack direction="horizontal">
            <Button icon="add" loading={save.loading} onPress={() => run({})}>
              {t('fillInDetails')}
            </Button>
          </Stack>
        ) : null}
      </Section>
      <Section title={t('privateAddress')} description={t('privateAddressHint')} actions={editable ? <Button icon="calendar" onPress={() => setMoving(true)}>{t('moveFrom')}</Button> : undefined}>
        <Properties>
          {field(t('street'), 'privateAddress')}
          {field(t('postalCode'), 'privatePostalCode')}
          {field(t('city'), 'privateCity')}
          {field(t('country'), 'privateCountry', 'country')}
        </Properties>
      </Section>
      <Section title={t('workPermit')} description={t('workPermitHint')}>
        {!masked.has('workPermitValidUntil') && d?.workPermitValidUntil && d.workPermitValidUntil < today ? <Banner tone="danger">{t('permitExpired', { date: formatDate(d.workPermitValidUntil, locale) })}</Banner> : null}
        <Properties>
          {field(t('kind'), 'workPermit')}
          {field(t('validUntil'), 'workPermitValidUntil', 'date')}
        </Properties>
      </Section>
      <Section title={t('disability')} description={t('disabilityHint')}>
        <Properties>
          {german || d?.disabilityDegree != null ? (
          <Property
            label={t('disabilityDegree')}
            type="number"
            value={masked.has('disabilityDegree') || d?.disabilityDegree == null ? '' : String(d.disabilityDegree)}
            placeholder={masked.has('disabilityDegree') ? t('hidden') : undefined}
            readOnly={!editable || masked.has('disabilityDegree')}
            onChange={editable ? (v) => run({ disabilityDegree: typeof v === 'string' && v.trim() ? Number(v) : null }) : undefined}
          />
          ) : null}
          {german || d?.disabilityEqualStatus ? (
            <Property
              label={t('disabilityEqualStatus')}
              type="checkbox"
              value={d?.disabilityEqualStatus ? 'true' : 'false'}
              readOnly={!editable || masked.has('disabilityEqualStatus')}
              onChange={editable ? (v) => run({ disabilityEqualStatus: v === 'true' }) : undefined}
            />
          ) : null}
          {field(t('validUntil'), 'disabilityValidUntil', 'date')}
          {field(t('disabilitySince'), 'disabilitySince', 'date')}
          {data.employments.some((e) => e.legalEntityCountry === 'PL') || d?.disabilityClassPl ? (
            <Property
              label={t('disabilityClassPl')}
              type="select"
              value={masked.has('disabilityClassPl') ? '' : (d?.disabilityClassPl ?? '')}
              placeholder={masked.has('disabilityClassPl') ? t('hidden') : undefined}
              options={PL_DISABILITY_CLASSES.map((c) => ({ value: c, label: t(`disabilityClassPl_${c}`) }))}
              readOnly={!editable || masked.has('disabilityClassPl')}
              onChange={editable ? (v) => run({ disabilityClassPl: typeof v === 'string' && v ? v : null }) : undefined}
            />
          ) : null}
        </Properties>
      </Section>
      {data.changes.length ? (
        <Section title={t('changesTitle')} description={t('changesHint')}>
          <List>
            {data.changes.map((c) => (
              <ListItem
                key={c.id}
                icon={c.applied ? 'history' : 'clock'}
                title={`${t(`change_${c.kind}`)} · ${t('fromDate', { date: formatDate(c.validFrom, locale) })}`}
                subtitle={c.kind === 'name' ? [c.firstName, c.lastName].filter(Boolean).join(' ') : [c.street, [c.postalCode, c.city].filter(Boolean).join(' '), countryName(c.country, locale)].filter(Boolean).join(', ') || t('hidden')}
                meta={c.applied ? undefined : t('planned')}
                menu={!c.applied && c.validFrom > today && (data.hr || (data.self && c.kind === 'address')) ? [{ id: 'remove', label: t('cancelChange'), icon: 'trash', tone: 'danger' }] : undefined}
                onMenuSelect={() => void attempt(() => remove.run({ change: c.id }))}
              />
            ))}
          </List>
        </Section>
      ) : null}
      <AddressDialog open={moving} employee={data.person.id} country={d?.privateCountry ?? data.employments.find((e) => e.id === data.current)?.legalEntityCountry ?? ''} onClose={() => setMoving(false)} />
    </Stack>
  )
}

function AddressDialog({ open, employee, country, onClose }: { open: boolean; employee: string; country: string; onClose: () => void }) {
  const today = usePersonDay(employee)
  const { t, lang, locale } = useT()
  const save = useAction(app, 'savePersonalDetails')
  const empty = { validFrom: '', street: '', postalCode: '', city: '', country: '' }
  const [form, setForm] = useState(empty)
  useEffect(() => {
    if (open) setForm({ ...empty, validFrom: today, country })
  }, [open])
  const set = (k: keyof typeof empty) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  async function submit() {
    const ok = await attemptChange(
      () =>
        save.run({
          employee,
          validFrom: form.validFrom,
          privateAddress: form.street.trim() || null,
          privatePostalCode: form.postalCode.trim() || null,
          privateCity: form.city.trim() || null,
          privateCountry: form.country.trim().toUpperCase() || null,
          language: lang,
        }),
      t('proposal_sent'),
    )
    if (ok) onClose()
  }
  return (
    <Dialog
      open={open}
      size="sm"
      title={t('moveFrom')}
      description={t('moveFromHint')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!form.validFrom} loading={save.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('validFrom')} type="date" value={form.validFrom} onChange={set('validFrom')} required />
          <TextField label={t('street')} value={form.street} onChange={set('street')} autoFocus />
          <TextField label={t('postalCode')} value={form.postalCode} onChange={set('postalCode')} />
          <TextField label={t('city')} value={form.city} onChange={set('city')} />
          <Select label={t('country')} value={form.country} options={countryOptions(locale, form.country || null)} onChange={set('country')} />
        </Stack>
      </Form>
    </Dialog>
  )
}

function NameDialog({ open, person, onClose }: { open: boolean; person: Overview['person']; onClose: () => void }) {
  const today = usePersonDay(person.id)
  const { t } = useT()
  const update = useAction(app, 'updatePerson')
  const [form, setForm] = useState({ validFrom: '', firstName: '', lastName: '' })
  useEffect(() => {
    if (open) setForm({ validFrom: today, firstName: person.firstName, lastName: person.lastName })
    // The form starts from the name as it is when the dialog opens.
  }, [open])
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }))
  async function submit() {
    const ok = await attempt(() => update.run({ employee: person.id, validFrom: form.validFrom, firstName: form.firstName.trim(), lastName: form.lastName.trim() }))
    if (ok) onClose()
  }
  return (
    <Dialog
      open={open}
      size="sm"
      title={t('nameFrom')}
      description={t('nameFromHint')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!form.validFrom || !form.firstName.trim() || !form.lastName.trim()} loading={update.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <Stack gap="md">
          <TextField label={t('validFrom')} type="date" value={form.validFrom} onChange={set('validFrom')} required />
          <TextField label={t('firstName')} value={form.firstName} onChange={set('firstName')} required />
          <TextField label={t('lastName')} value={form.lastName} onChange={set('lastName')} required autoFocus />
        </Stack>
      </Form>
    </Dialog>
  )
}

/** Full years and months since a date, as HR counts seniority. */
function tenureText(from: string, to: string, t: T): string {
  const [fy, fm, fd] = from.split('-').map(Number) as [number, number, number]
  const [ty, tm, td] = to.split('-').map(Number) as [number, number, number]
  const months = Math.max(0, (ty - fy) * 12 + (tm - fm) - (td < fd ? 1 : 0))
  return t('tenureValue', { years: Math.floor(months / 12), months: months % 12 })
}

/** Saves a copy of a person's data (GDPR Art. 15) into the viewer's files. */
function useCopyOfData() {
  const dayOf = usePeopleDays()
  const { t } = useT()
  const client = useClient(app)
  const read = useAction(app, 'personData')
  return async (person: { id: string; name: string }) => {
    const target = await saveFileDialog({ name: `${t('copyOfData')} ${person.name} ${dayOf(person.id)}.json` })
    if (!target) return
    const ok = await attempt(async () => {
      const data = await read.run({ employee: person.id })
      await client.files.save(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), target)
    })
    if (ok) void notify({ message: t('exportDone', { name: target.name }), tone: 'success' })
  }
}

function NotesView({ data }: { data: Overview }) {
  const { t, locale } = useT()
  const add = useAction(app, 'addNote')
  const remove = useAction(app, 'removeNote')
  const [text, setText] = useState('')
  async function submit() {
    if (!text.trim()) return
    if (await attempt(() => add.run({ employee: data.person.id, text: text.trim() }))) setText('')
  }
  return (
    <Stack gap="lg">
      <Text tone="muted">{t('notesHint')}</Text>
      <Form onSubmit={() => void submit()}>
        <Stack gap="sm">
          <TextField label={t('newNote')} value={text} multiline onChange={setText} />
          <Stack direction="horizontal" justify="end">
            <Button variant="primary" icon="add" disabled={!text.trim()} loading={add.loading} onPress={() => void submit()}>
              {t('addNote')}
            </Button>
          </Stack>
        </Stack>
      </Form>
      {data.notes.length ? (
        <List>
          {data.notes.map((n) => (
            <ListItem
              key={n.id}
              icon="note"
              title={n.text}
              meta={n.createdAt ? formatDate(String(n.createdAt).slice(0, 10), locale) : undefined}
              menu={[{ id: 'remove', label: t('delete'), icon: 'trash', tone: 'danger' }]}
              onMenuSelect={() => void attempt(() => remove.run({ note: n.id }))}
            />
          ))}
        </List>
      ) : (
        <EmptyState icon="note" title={t('noNotes')} />
      )}
    </Stack>
  )
}

function RemoveHireDialog({ open, person, onClose }: { open: boolean; person: { id: string; name: string }; onClose: () => void }) {
  const { t } = useT()
  const navigate = useNavigate()
  const remove = useAction(app, 'removeHire')
  return (
    <Dialog
      open={open}
      size="sm"
      title={t('removeHire')}
      onClose={onClose}
      actions={
        <Stack direction="horizontal" gap="sm" justify="end">
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="danger" loading={remove.loading} onPress={() => void attempt(() => remove.run({ employee: person.id })).then((ok) => (ok ? navigate('/') : undefined))}>
            {t('delete')}
          </Button>
        </Stack>
      }
    >
      <Text>{t('removeHireConfirm', { name: person.name })}</Text>
    </Dialog>
  )
}

type Owed = { id: string; employment: string; kind: 'change' | 'request'; items: string[]; effectiveOn: string | null; receivedOn: string | null; dueOn: string; dueRestOn: string | null; statedOn: string | null; givenOutside: boolean }

/** Statements of the terms HR owes the person (§ 3 and § 5 NachwG, art. 29 § 3² KP): what changed and by when, with the way to write the statement. */
function StatementsOwed({ employee, onWrite }: { employee: string; onWrite: () => void }) {
  const today = usePersonDay(employee)
  const { t, locale } = useT()
  const { data } = useReadAction<{ changes: Owed[] }>(app, 'termChangeList', { employee }, { collections: ['termChanges'] })
  const mark = useAction(app, 'markStatementGiven')
  const [outside, setOutside] = useState<OutsideTarget | null>(null)
  const open = (data?.changes ?? []).filter((c) => !c.statedOn && !c.givenOutside).sort((a, b) => a.dueOn.localeCompare(b.dueOn))
  const heading = owedHeading(open, today)
  if (!open.length || !heading) return null
  const first = open[0]!
  const late = first.dueOn < today
  const date = (d: string) => formatDate(d, locale)
  const title =
    heading.kind === 'requested'
      ? heading.dueRestOn && heading.dueRestOn !== heading.dueOn
        ? t('tc_requestedBoth', { date: date(heading.dueOn), rest: date(heading.dueRestOn) })
        : t('tc_requested', { date: date(heading.dueOn) })
      : heading.kind === 'owed'
        ? t('tc_owed', { date: date(heading.dueOn) })
        : t('tc_overdue', { date: date(heading.dueOn) })
  const itemText = (items: string[]) => items.map((i) => t((i === 'collectiveAgreement' ? 'st_collective' : `st_${i}`) as never)).join(', ')
  const items = itemText([...new Set(open.flatMap((c) => c.items))])
  const employments = [...new Set(open.map((c) => c.employment))]
  return (
    <Banner tone={late ? 'danger' : 'warning'} title={title}>
      <Stack gap="sm">
        {heading.kind === 'requested' ? <Text>{items ? t('tc_requestCovers') : t('tc_hint')}</Text> : <Text>{items ? t('tc_changed', { items }) : t('tc_hint')}</Text>}
        {heading.kind === 'owed' && heading.lateSince ? <Text>{t('tc_alsoLate', { date: date(heading.lateSince) })}</Text> : null}
        {open.length > 1 || late ? (
          <List>
            {open.map((c) => (
              <ListItem
                key={c.id}
                icon={c.dueOn < today ? 'clock' : 'file'}
                title={c.kind === 'request' ? t('tc_requestRow') : itemText(c.items) || t('tc_hint')}
                subtitle={c.dueOn < today ? t('tc_wasDue', { date: formatDate(c.dueOn, locale) }) : t('tc_dueBy', { date: formatDate(c.dueOn, locale) })}
                menu={[{ id: 'outside', label: t('tc_outside'), icon: 'check' as const }]}
                onMenuSelect={() => setOutside({ change: c.id })}
              />
            ))}
          </List>
        ) : null}
        <Stack direction="horizontal" gap="sm">
          <Button size="sm" variant="primary" icon="file" onPress={onWrite}>
            {t('tc_write')}
          </Button>
          <Button size="sm" loading={mark.loading} onPress={() => void attempt(() => Promise.all(employments.map((employment) => mark.run({ employment }))))}>
            {t('tc_markGiven')}
          </Button>
          <Button size="sm" onPress={() => setOutside(open.length === 1 && !late ? { change: first.id } : { employments })}>
            {open.length === 1 && !late ? t('tc_outside') : t('tc_outsideMany')}
          </Button>
        </Stack>
      </Stack>
      <GivenOutsideDialog target={outside} onClose={() => setOutside(null)} />
    </Banner>
  )
}

/** § 5 NachwG: someone employed since before August 2022 asks for the statement of their terms. */
function StatementRequestDialog({ today, employment, onClose }: { today: string; employment: string; onClose: () => void }) {
  const { t } = useT()
  const record = useAction(app, 'recordStatementRequest')
  const [receivedOn, setReceivedOn] = useState(today)
  async function submit() {
    if (await attempt(() => record.run({ employment, receivedOn }))) onClose()
  }
  return (
    <Dialog
      open
      size="sm"
      title={t('tc_recordRequest')}
      description={t('tc_requestHint')}
      onClose={onClose}
      actions={
        <>
          <Button onPress={onClose}>{t('cancel')}</Button>
          <Button variant="primary" type="submit" disabled={!receivedOn} loading={record.loading}>
            {t('save')}
          </Button>
        </>
      }
    >
      <Form onSubmit={() => void submit()}>
        <TextField label={t('tc_receivedOn')} type="date" value={receivedOn} max={today} onChange={setReceivedOn} required />
      </Form>
    </Dialog>
  )
}
