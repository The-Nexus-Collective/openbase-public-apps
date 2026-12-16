import { defineAction } from '@openbase/app-sdk/server'
import { f, type InputOfFields } from '@openbase/app-sdk'
import app from '../openbase.app'
import { accountStatusOf } from '../shared/accounts'
import { addDays, addMonths, inEffect } from '../shared/dates'
import { CONTRACT_KINDS, EXIT_TYPES, PL_EXIT_BASIS, PL_EXIT_MODES, PL_MODE_OF_EXIT, PROBATION_OUTCOMES, fixedTermWarnings, overlap, probationOutcome, type ExitType, type FixedTermWarning, type PlExitMode } from '../shared/exits'
import { COUNTRY, EMAIL, LISTED_STATES, defaultTemplate, isGone, GENDERS, PHONE, RELATIONSHIPS, WORK_MODES, daysPerWeekOf, sameDayRefusal, mainCostCenter, shareList, sharesOf, splitIssues, type CostShare, fteOf, issuesOf, placeEntry, statutoryLeaveOf, weekFigures, weeksOf } from '../shared/hr'
import { NATIONAL_ID_TYPES, nationalIdIssue, nationalIdTypesFor, normalNationalId, type NationalIdType } from '../shared/national-ids'
import { changePercent, PAY_INTERVALS, PAY_REASONS, MAX_PAYMENTS, MIN_PAYMENTS } from '../shared/pay'
import { fingerprintOf } from '../shared/synced'
import { checkPayChange, managerSees, payHrOf, payOn, writePay, type PayChange } from './pay'
import { checkCostCenter, conflict, defaultLegalEntity, existing, forbidden, fullTimeFor, hasRight, hrOf, hrOfPerson, hrScope, invalid, isAnyHr, listAll, namedForAccount, nextPersonnelNumber, notFound, optional, patchOf, requireAnyHr, requireHrOf, requireHrOfPerson, teamMembers, trimmed, writeAccount, type Ctx, type Rec } from './model'
import { INVITE_LANGUAGES, invitePeople } from './accounts'
import { managerAccountOf, syncAccessEnd } from './access'
import { applyAssignments, applyPersonalChange, readerGrant, type ReaderGrant } from './sync'
import { storedWeeks } from './time'
import { tellPerson } from './tell'
import { createProposal, orgChangesNeedApproval, selfModeOf } from './proposals'
import { noteTermChange } from './term-changes'
import { CONTACT_FIELDS } from '../shared/proposals'
import { PL_DISABILITY_CLASSES } from '../shared/disability'
import { EMPLOYMENT_TERM_ITEMS, ORG_TERM_ITEMS } from '../shared/term-changes'
import type { StatementItem } from '../shared/statement'
import { dayOf, daysOf, personDay } from './zones'

const REF_HELP = 'The record’s id, or its ref from a contract call.'
const ref = (label: string, what: string) => f.string({ maxLength: 200, label, description: `${what}. ${REF_HELP}` })
const date = (label: string, description?: string) => f.date({ label, ...(description ? { description } : {}) })

/** The ZUS fields of an update (PL32): a filing day means the reports were filed; unmarking them clears the day. */
function zusPatch(input: { zusReported?: boolean | null; zusReportedOn?: string | null }): { zusReported?: boolean | null; zusReportedOn?: string | null } {
  const out: { zusReported?: boolean | null; zusReportedOn?: string | null } = {}
  if (input.zusReportedOn !== undefined) {
    out.zusReportedOn = input.zusReportedOn ?? null
    if (input.zusReportedOn) out.zusReported = true
  }
  if (input.zusReported !== undefined) {
    out.zusReported = input.zusReported ?? null
    if (!input.zusReported) out.zusReportedOn = null
  }
  return out
}

function datesIssues(d: { startDate: string; exitDate?: string | null; contractEndDate?: string | null; probationEndDate?: string | null }): string[] {
  const issues: string[] = []
  for (const k of ['exitDate', 'contractEndDate', 'probationEndDate'] as const) {
    const v = d[k]
    if (v && v < d.startDate) issues.push(`${k}: must not be before startDate (${d.startDate})`)
  }
  return issues
}

function checkEmail(value: string | null | undefined): void {
  if (value && !EMAIL.test(value)) throw invalid('That is no email address', ['workEmail: expected an address such as ada@example.com'])
}

/** A work email in lower case, refused when it already names another person. */
export async function workEmailOf(ctx: Ctx, value: string | null | undefined, except?: string, free = false): Promise<string | null> {
  const email = trimmed(value)?.toLowerCase() ?? null
  checkEmail(email)
  if (!email || free) return email
  const [other] = await ctx.db.collection('employees').list({ where: { workEmail: email }, limit: 1 })
  if (other && other.id !== except) throw conflict(`This work email already belongs to ${other.firstName} ${other.lastName}`)
  return email
}

/** A phone number in international format, e.g. +49 30 1234567, so other apps can call or text it. */
export function checkPhone(field: string, value: string | null | undefined): string | null {
  const phone = trimmed(value)
  if (phone && !PHONE.test(phone)) throw invalid('Give the phone number in international format', [`${field}: e.g. +49 30 1234567`])
  return phone
}

async function checkAccountFree(ctx: Ctx, account: string | null | undefined, except?: string): Promise<void> {
  if (!account) return
  const [other] = await ctx.db.collection('employees').list({ where: { account }, limit: 1 })
  if (other && other.id !== except) throw conflict(`This account already belongs to ${other.firstName} ${other.lastName}`)
}

/** Two employments of one person with one legal entity never run on the same day. */
async function checkNoOverlap(ctx: Ctx, next: { id?: string; employee: string; legalEntity: string; startDate: string; exitDate?: string | null; contractEndDate?: string | null }): Promise<void> {
  const others = await listAll(ctx, 'employments', { employee: next.employee })
  const clash = others.find((o) => o.id !== next.id && o.legalEntity === next.legalEntity && overlap(o, next))
  if (clash) {
    throw conflict(`This person already has an employment with this legal entity from ${clash.startDate}${clash.exitDate ?? clash.contractEndDate ? ` to ${clash.exitDate ?? clash.contractEndDate}` : ''}: end that one first, or start this one after it`)
  }
}

/** A change to an employment: `null` clears a field. */
type EmploymentPatch = { [K in keyof Rec<'employments'>]?: Rec<'employments'>[K] | null }
const asPatch = (p: EmploymentPatch) => p as Partial<Rec<'employments'>>

async function warningsOf(
  ctx: Ctx,
  e: { id?: string; employee: string; legalEntity: string; startDate: string; contractEndDate?: string | null; fixedTermWithReason?: boolean | null; contractExtensions?: number | null },
): Promise<FixedTermWarning[]> {
  if (!e.contractEndDate || e.fixedTermWithReason) return []
  return fixedTermWarnings(e, await listAll(ctx, 'employments', { employee: e.employee }))
}

async function requireRunning(ctx: Ctx, id: string): Promise<Rec<'employments'>> {
  const e = await ctx.db.collection('employments').get(id)
  if (!e) throw notFound('Employment')
  if (e.state === 'left') throw conflict('This employment has ended and no longer changes')
  return e
}

const hireInputs = {
  employee: f.ref('employees', { label: 'Person', description: 'A person HR Core already knows (from listPeople).' }),
  firstName: f.string({ maxLength: 100, label: 'First name' }),
  lastName: f.string({ maxLength: 100, label: 'Last name' }),
  displayName: f.string({ maxLength: 200, label: 'Called' }),
  workEmail: f.string({ maxLength: 320, label: 'Work email', description: 'Unique; stored in lower case.' }),
  workPhone: f.string({ maxLength: 40, label: 'Work phone', description: 'International format, e.g. +49 30 1234567.' }),
  account: f.person({ label: 'Openbase account', description: 'The person’s account in the workspace, when they have one.' }),
  legalEntity: ref('Legal entity', 'The legal entity employing the person; default: the one running the location, else the workspace’s default legal entity'),
  personnelNumber: f.string({ maxLength: 40, label: 'Personnel number', description: 'Unique within the legal entity.' }),
  relationship: f.enum(RELATIONSHIPS, { label: 'Relationship', description: 'Default: employee.' }),
  startDate: f.date({ required: true, label: 'Start', description: 'First working day, YYYY-MM-DD.' }),
  seniorityDate: date('Counts from', 'Seniority date, when it differs from the start.'),
  probationEndDate: date('Probation ends'),
  probationMonths: f.number({ min: 1, max: 6, integer: true, label: 'Probation (months)', description: 'Instead of probationEndDate: the probation ends the day before the same date that many months after the start.' }),
  contractEndDate: date('Contract ends', 'For fixed-term contracts.'),
  fixedTermWithReason: f.boolean({ label: 'Objective reason', description: 'The fixed term has an objective reason (§ 14 (1) TzBfG).' }),
  contractKind: f.enum(CONTRACT_KINDS, { label: 'Kind of contract', description: 'indefinite, fixed-term or trial (Poland’s trial contract); left out, derived from the contract end.' }),
  exitDate: date('Ends', 'When the end is already known.'),
  previous: ref('Follows', 'The employment of the same person this one follows; default: their latest one'),
  team: ref('Team', 'The team'),
  manager: ref('Manager', 'The person the new employee reports to'),
  location: ref('Location', 'The location'),
  workMode: f.enum(WORK_MODES, { label: 'Works', description: 'office, hybrid or remote.' }),
  jobTitle: f.string({ maxLength: 200, label: 'Job title' }),
  costCenter: f.string({ maxLength: 40, label: 'Cost centre' }),
  dottedLineManager: ref('Dotted-line manager', 'A second manager who sees the person like the line manager'),
  jobDescription: f.text({ maxLength: 4000, label: 'Job description' }),
  collectiveAgreement: f.string({ maxLength: 200, label: 'Collective agreement' }),
  template: f.ref('workingTimeTemplates', { label: 'Working time', description: 'A working-time template for the first working time.' }),
  inviteLanguage: f.enum(INVITE_LANGUAGES, { label: 'Invite to Openbase in', description: 'Invites the person’s Openbase account by their work email, in this language, once hired (as inviteAccounts); the answer says what became of it in `invite`.' }),
}

export type HireInput = InputOfFields<typeof hireInputs>

/** What a hire writes, worked out with every rule checked and nothing written: the import's dry run runs this part alone. */
export async function planHire(ctx: Ctx, input: HireInput, checked: { emailFree?: boolean } = {}) {
  const scope = await requireAnyHr(ctx)
  if (Boolean(input.employee) === Boolean(trimmed(input.lastName))) {
    throw invalid('Name the person: either employee (someone HR Core knows) or firstName and lastName (someone new)', ['give exactly one of employee, lastName'])
  }
  if (input.probationMonths && input.probationEndDate) throw invalid('Give the probation as an end date or in months, not both', ['probationMonths: leave out with probationEndDate'])
  const probationEndDate = input.probationEndDate ?? (input.probationMonths ? addDays(addMonths(input.startDate, input.probationMonths), -1) : null)
  const issues = datesIssues({ ...input, probationEndDate })
  if (issues.length) throw invalid('The dates do not fit together', issues)
  let person: Rec<'employees'> | null = null
  if (input.employee) {
    person = await ctx.db.collection('employees').get(input.employee)
    if (!person) throw notFound('Person')
  } else {
    if (!trimmed(input.firstName)) throw invalid('A new person needs a first name', ['firstName: required with lastName'])
    await workEmailOf(ctx, input.workEmail, undefined, checked.emailFree)
    checkPhone('workPhone', input.workPhone)
    await checkAccountFree(ctx, input.account)
  }
  const team = await optional(ctx, 'teams', input.team, 'team')
  const manager = await optional(ctx, 'employees', input.manager, 'manager')
  if (manager && person && manager.id === person.id) throw invalid('Nobody is their own manager')
  const dotted = await optional(ctx, 'employees', input.dottedLineManager, 'dotted-line manager')
  if (dotted && person && dotted.id === person.id) throw invalid('Nobody is their own manager')
  const location = await optional(ctx, 'locations', input.location, 'location')
  const legalEntity = input.legalEntity
    ? await existing(ctx, 'legalEntities', input.legalEntity, 'legal entity')
    : ((location?.legalEntity ? await ctx.db.collection('legalEntities').get(location.legalEntity) : null) ?? (await defaultLegalEntity(ctx)))
  const place = { legalEntity: legalEntity.id, location: location?.id ?? null, team: team?.id ?? null, relationship: input.relationship ?? 'employee' }
  requireHrOf(scope, place)
  if (legalEntity.dissolvedOn && input.startDate >= legalEntity.dissolvedOn) throw conflict(`${legalEntity.name} is dissolved from ${legalEntity.dissolvedOn}: nobody is hired into it`)
  const covering = await teamMembers(ctx, [place])
  const template = input.template
    ? await ctx.db.collection('workingTimeTemplates').get(input.template)
    : input.template === undefined
      ? defaultTemplate(await listAll(ctx, 'workingTimeTemplates', { isDefault: true }), legalEntity.id)
      : null
  if (input.template && !template) throw notFound('Working-time template')
  if (template?.legalEntity && template.legalEntity !== legalEntity.id) throw invalid(`The working-time template ${template.name} is for another legal entity`, ['template: one of this legal entity, or for every legal entity'])
  let previous: Rec<'employments'> | null = null
  if (person) {
    if (input.previous) {
      previous = await existing(ctx, 'employments', input.previous, 'previous employment')
      if (previous.employee !== person.id) throw invalid('The previous employment belongs to someone else')
    } else {
      const earlier = await listAll(ctx, 'employments', { employee: person.id })
      previous = [...earlier].sort((a, b) => b.startDate.localeCompare(a.startDate))[0] ?? null
    }
  } else if (input.previous) throw invalid('A new person has no previous employment', ['previous: only with employee'])

  if (person) await checkNoOverlap(ctx, { employee: person.id, legalEntity: legalEntity.id, startDate: input.startDate, exitDate: input.exitDate ?? null, contractEndDate: input.contractEndDate ?? null })
  const costCenter = trimmed(input.costCenter) ?? team?.costCenter ?? null
  await checkCostCenter(ctx, costCenter, legalEntity.id)
  // HR of one legal entity may not change it; HR Core numbers their hires right after, as the app.
  const numbering = trimmed(input.personnelNumber) || !scope.all ? null : await nextPersonnelNumber(ctx, legalEntity)
  const fullTime = (location?.fullTimeHours ?? legalEntity.fullTimeHours) || null

  const employment = {
    legalEntity: legalEntity.id,
    personnelNumber: trimmed(input.personnelNumber) ?? numbering?.number ?? null,
    relationship: input.relationship ?? 'employee',
    startDate: input.startDate,
    // A move without a gap (to another legal entity, a new relationship) keeps the seniority unless HR gives another date.
    seniorityDate: input.seniorityDate !== undefined ? input.seniorityDate : previous && previous.exitDate === addDays(input.startDate, -1) ? (previous.seniorityDate ?? previous.startDate) : null,
    probationEndDate,
    contractEndDate: input.contractEndDate ?? null,
    fixedTermWithReason: input.contractEndDate ? (input.fixedTermWithReason ?? false) : null,
    contractExtensions: input.contractEndDate ? 0 : null,
    contractKind: input.contractKind ?? null,
    exitDate: input.exitDate ?? null,
    previous: previous?.id ?? null,
    team: team?.id ?? null,
    manager: manager?.id ?? null,
    location: location?.id ?? null,
    workMode: input.workMode ?? null,
    jobTitle: trimmed(input.jobTitle),
    job: await jobIdOf(ctx, trimmed(input.jobTitle)),
    costCenter,
    dottedLineManager: dotted?.id ?? null,
    jobDescription: trimmed(input.jobDescription),
    collectiveAgreement: trimmed(input.collectiveAgreement),
    // Set here, not only by the trigger: an HR team may write the new records only once its people are named on them.
    teamHr: covering.team,
    exitHr: covering.exits,
    account: person ? (person.account ?? null) : (input.account ?? null),
  }
  return { scope, person, team, manager, dotted, location, legalEntity, template, previous, numbering, fullTime, covering, employment }
}

export type HirePlan = Awaited<ReturnType<typeof planHire>>

/**
 * A new person, noted as followed up: the hire's own trigger does what the
 * person's follow-up would (directory, who reads them, their HR), so their
 * first change of reader lists or managers somewhere down a chain of
 * triggers starts no round of its own (OPEN-216).
 */
function withFollowedUp<T extends Record<string, unknown>>(data: T): T & { syncedOf: string } {
  return { ...data, syncedOf: fingerprintOf('employees', data) }
}

/**
 * Runs an atomic write built from the reader grant as it stands, again with
 * the new grant when HR changed it in between (at most three times); any
 * other refusal is thrown.
 */
async function withGrant(ctx: Ctx, legalEntity: Rec<'legalEntities'>, build: (grant: ReaderGrant) => Parameters<Ctx['db']['atomic']>[0]): Promise<unknown[]> {
  for (let attempt = 0; ; attempt++) {
    const grant = await readerGrant(ctx, legalEntity.id, attempt ? undefined : legalEntity)
    try {
      return (await ctx.db.atomic(build(grant))).results
    } catch (err) {
      if (attempt >= 2 || (await readerGrant(ctx, legalEntity.id)).check?.expectedVersion === grant.check?.expectedVersion) throw err
    }
  }
}

/** Writes a planned hire in one atomic call: the person when new, the employment, its first org entry and working time. */
export async function writeHire(ctx: Ctx, input: HireInput, plan: HirePlan): Promise<{ id: string; employee: string; warnings: FixedTermWarning[] }> {
  const { person, legalEntity, template, numbering, fullTime, employment, covering } = plan
  const templateWeeks = template ? await storedWeeks(ctx, { template: template.id }) : []
  const who = person ? person.id : { result: 'person' }
  // The new records name the apps HR lets read people from the start, checked against the grant in the same call: an
  // app asked about the hire (employment@1 hired) is let in at once, not only after HR Core's upkeep caught up.
  const results = await withGrant(ctx, legalEntity, (grant) => ({
    checks: grant.check ? [grant.check] : [],
    operations: [
      ...(person
        ? []
        : [
            {
              op: 'insert' as const,
              collection: 'employees' as const,
              as: 'person',
              data: withFollowedUp({ firstName: trimmed(input.firstName)!, lastName: trimmed(input.lastName)!, displayName: trimmed(input.displayName), workEmail: trimmed(input.workEmail)?.toLowerCase() ?? null, workPhone: trimmed(input.workPhone), account: input.account ?? null, teamHr: covering.team, readerApps: grant.apps }),
            },
          ]),
      { op: 'insert', collection: 'employments', as: 'employment', data: { ...employment, employee: who, readerApps: grant.apps } },
      {
        op: 'insert',
        collection: 'orgAssignments',
        data: {
          employment: { result: 'employment' },
          validFrom: input.startDate,
          team: employment.team,
          manager: employment.manager,
          location: employment.location,
          workMode: employment.workMode,
          jobTitle: employment.jobTitle,
          job: employment.job,
          costCenter: employment.costCenter,
          dottedLineManager: employment.dottedLineManager,
        },
      },
      ...(numbering ? [{ op: 'update' as const, collection: 'legalEntities' as const, id: legalEntity.id, patch: { nextPersonnelNumber: numbering.next }, expectedVersion: legalEntity.version }] : []),
      ...(template
        ? [
            {
              op: 'insert' as const,
              collection: 'workingTimes' as const,
              as: 'time',
              data: {
                employment: { result: 'employment' },
                validFrom: input.startDate,
                template: template.id,
                model: template.name,
                kind: template.kind,
                hoursMon: template.hoursMon ?? 0,
                hoursTue: template.hoursTue ?? 0,
                hoursWed: template.hoursWed ?? 0,
                hoursThu: template.hoursThu ?? 0,
                hoursFri: template.hoursFri ?? 0,
                hoursSat: template.hoursSat ?? 0,
                hoursSun: template.hoursSun ?? 0,
                weeks: templateWeeks.length + 1,
                rotationFrom: templateWeeks.length ? input.startDate : null,
                ...weekFigures(weeksOf(template, templateWeeks)),
                fullTimeHours: fullTime,
                fte: fteOf(weekFigures(weeksOf(template, templateWeeks)).weeklyHours, fullTime),
                leaveEntitlement: template.leaveEntitlement ?? null,
              },
            },
            ...templateWeeks.map((w, i) => ({ op: 'insert' as const, collection: 'workingTimeWeeks' as const, data: { workingTime: { result: 'time' }, week: i + 2, ...w } })),
          ]
        : []),
    ],
  }))
  const made = results[person ? 0 : 1] as { id: string }
  const personId = person ? person.id : (results[0] as { id: string }).id
  const warnings = await warningsOf(ctx, { id: made.id, employee: personId, legalEntity: legalEntity.id, startDate: input.startDate, contractEndDate: employment.contractEndDate, fixedTermWithReason: employment.fixedTermWithReason, contractExtensions: 0 })
  // A rehire keeps the person's access; a fixed-term contract ends it after its last day.
  await syncAccessEnd(ctx, personId, { person: person ?? (results[0] as Rec<'employees'>) })
  return { id: made.id, employee: personId, warnings }
}

export const hire = defineAction(
  app,
  {
    title: 'Hire',
    description:
      'Hires someone: an employment from startDate and, for someone new, the person. Give either `employee` (someone HR Core knows: a rehire, a move to another legal entity, a new relationship) or `firstName` and `lastName`, never both. Without `legalEntity` the location’s, else the default one. Refused when the person already has an employment with that legal entity on one of these days. A move without a gap keeps the seniority date. Team, manager, location, job title and cost centre become the first org entry, a `template` (default: the default template of the legal entity, else the one for every legal entity; null for none) the first working time. Returns the employment `id`, the person `employee` and `warnings` about a fixed term without an objective reason (over-two-years, over-three-extensions, earlier-employment).',
    effect: 'write',
    api: true,
    input: hireInputs,
  },
  async (input, ctx) => {
    const made = await writeHire(ctx, input, await planHire(ctx, input))
    if (!input.inviteLanguage) return made
    // The hire stands whatever becomes of the invite; the answer says what did.
    const hired = await ctx.db.collection('employees').get(made.employee)
    const sent = hired ? await invitePeople(ctx, [hired], input.inviteLanguage) : null
    return { ...made, invite: sent?.notChosen ? 'not_chosen' : (sent?.results[0]?.status ?? 'failed') }
  },
)

function weekOf(t: Partial<Record<'hoursMon' | 'hoursTue' | 'hoursWed' | 'hoursThu' | 'hoursFri' | 'hoursSat' | 'hoursSun', number | null>>): number {
  const sum = (t.hoursMon ?? 0) + (t.hoursTue ?? 0) + (t.hoursWed ?? 0) + (t.hoursThu ?? 0) + (t.hoursFri ?? 0) + (t.hoursSat ?? 0) + (t.hoursSun ?? 0)
  return Math.round(sum * 100) / 100
}

export const updatePerson = defineAction(
  app,
  {
    title: 'Change person',
    description:
      'Changes a person’s name, title, how they are called, their work email and phone, the Openbase account linked to them or whether their card shows in the org chart. With `validFrom` a new first or last name is a change from that date (e.g. after a marriage): kept in the history, and applied on its day when it lies ahead. Without it the name is corrected. Fields left out keep their value; null clears an optional one. Returns the person. A person who is not HR changes only how they are called and their work phone, as their legal entity lets them: it returns `{ proposal }`, applied at once or once the Approvals app approves it.',
    effect: 'write',
    api: true,
    input: {
      employee: f.ref('employees', { required: true, label: 'Person' }),
      firstName: f.string({ maxLength: 100, label: 'First name' }),
      lastName: f.string({ maxLength: 100, label: 'Last name' }),
      validFrom: f.date({ label: 'From', description: 'For a change of name from a date; leave out to correct.' }),
      displayName: f.string({ maxLength: 200, label: 'Called' }),
      workEmail: f.string({ maxLength: 320, label: 'Work email', description: 'Unique; stored in lower case.' }),
      workPhone: f.string({ maxLength: 40, label: 'Work phone', description: 'International format, e.g. +49 30 1234567.' }),
      title: f.string({ maxLength: 40, label: 'Title', description: 'Academic title before the name, e.g. Dr.' }),
      account: f.person({ label: 'Openbase account' }),
      hiddenInOrgChart: f.boolean({ label: 'Hidden in the org chart', description: 'true takes the card out of the org chart; their reports show under their manager.' }),
      language: f.string({ maxLength: 10, label: 'Language', description: 'The person’s language, in which approvers read a proposal; default English.' }),
    },
  },
  async (input, ctx) => {
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person) throw notFound('Person')
    const self = Boolean(person.account) && person.account === ctx.user.id
    if (self && !(await hrOfPerson(ctx, await hrScope(ctx), person.id))) return proposeContact(ctx, person, input)
    await requireHrOfPerson(ctx, person.id)
    if (input.firstName !== undefined && !trimmed(input.firstName)) throw invalid('The first name cannot be empty')
    if (input.lastName !== undefined && !trimmed(input.lastName)) throw invalid('The last name cannot be empty')
    const workEmail = input.workEmail === undefined ? undefined : await workEmailOf(ctx, input.workEmail, person.id)
    const workPhone = input.workPhone === undefined ? undefined : checkPhone('workPhone', input.workPhone)
    if (input.account !== undefined) await checkAccountFree(ctx, input.account, person.id)
    const contact = { ...(workEmail !== undefined ? { workEmail } : {}), ...(workPhone !== undefined ? { workPhone } : {}), ...(input.title !== undefined ? { title: trimmed(input.title) } : {}), ...(input.hiddenInOrgChart !== undefined ? { hiddenInOrgChart: Boolean(input.hiddenInOrgChart) } : {}) }
    if (input.validFrom && (input.firstName !== undefined || input.lastName !== undefined)) {
      const change = await namedForAccount(ctx, 'personalChanges', await ctx.db.collection('personalChanges').insert({
        employee: person.id,
        person: person.account ?? null,
        teamHr: [...(person.teamHr ?? [])],
        kind: 'name',
        validFrom: input.validFrom,
        applied: false,
        firstName: trimmed(input.firstName) ?? person.firstName,
        lastName: trimmed(input.lastName) ?? person.lastName,
      }))
      if (input.validFrom <= (await personDay(ctx, person.id))) await applyPersonalChange(ctx, change)
      const rest: Record<string, unknown> = { ...patchOf(input, ['displayName', 'account']), ...contact }
      if ('displayName' in rest) rest.displayName = trimmed(rest.displayName as string | null)
      const result = await savePerson(ctx, person, rest)
      await tellPerson(ctx, person.id, 'person', `person:${change.id}`)
      return result
    }
    const patch: Record<string, unknown> = { ...patchOf(input, ['firstName', 'lastName', 'displayName', 'account']), ...contact }
    for (const k of ['firstName', 'lastName', 'displayName'] as const) if (k in patch) patch[k] = trimmed(patch[k] as string | null)
    const updated = await savePerson(ctx, person, patch)
    await tellPerson(ctx, person.id, 'person', `person:${person.id}:${updated.version}`)
    return updated
  },
)

/** HR's edit of a person: a changed account goes through writeAccount, with the person's details and waiting changes. */
async function savePerson(ctx: Ctx, person: Rec<'employees'>, patch: Record<string, unknown>): Promise<Rec<'employees'>> {
  if (!Object.keys(patch).length) return (await ctx.db.collection('employees').get(person.id)) ?? person
  const account = patch.account as string | null | undefined
  if (account !== undefined && (account ?? null) !== (person.account ?? null)) return writeAccount(ctx, person.id, { ...patch, account: account ?? null })
  return ctx.db.collection('employees').update(person.id, patch as Partial<Rec<'employees'>>)
}

/** A person changes how they are called or their work phone: they may not write their record, so HR Core applies it as the app, at once or once approved. */
async function proposeContact(ctx: Ctx, person: Rec<'employees'>, input: Record<string, unknown>): Promise<{ proposal: Rec<'proposals'> }> {
  const given = Object.keys(input).filter((k) => k !== 'employee' && k !== 'language' && input[k] !== undefined)
  if (!given.length) throw invalid('Say what changes', [CONTACT_FIELDS.join(', ')])
  if (given.some((k) => !(CONTACT_FIELDS as readonly string[]).includes(k))) throw forbidden('You change how you are called and your work phone; HR changes the rest')
  const mode = await selfModeOf(ctx, person.id, 'contact')
  if (mode === 'hr') throw forbidden('HR changes your contact details; ask HR')
  const changes: Record<string, unknown> = {}
  if (input.displayName !== undefined) changes.displayName = trimmed(input.displayName as string | null)
  if (input.workPhone !== undefined) changes.workPhone = checkPhone('workPhone', input.workPhone as string | null)
  const before = Object.fromEntries(Object.keys(changes).map((k) => [k, (person as Record<string, unknown>)[k] ?? null]))
  return { proposal: await createProposal(ctx, { employee: person, area: 'contact', changes, before, language: (input.language as string | undefined) ?? null, needsApproval: mode === 'approval' }) }
}

export const updateEmployment = defineAction(
  app,
  {
    title: 'Change employment',
    description:
      'Corrects an employment’s personnel number, relationship, start, seniority date, the day its leave seniority counts from (never after the start), probation end, probation outcome or contract end, whether a fixed term has an objective reason, its job description and collective agreement, and in Germany whether the person is an executive (§ 5(3) BetrVG). The start moves into the future and the relationship changes only before the employment started; afterwards a change of relationship is a new employment (hire with employee). A contract end moved later while the employment runs counts as an extension and takes back the exit HR Core recorded for the old end. Exits go through endEmployment, team or manager changes through assign. Fields left out keep their value; null clears an optional one. Returns the employment and its `warnings`.',
    effect: 'write',
    api: true,
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      personnelNumber: f.string({ maxLength: 40, label: 'Personnel number' }),
      relationship: f.enum(RELATIONSHIPS, { label: 'Relationship' }),
      startDate: f.date({ label: 'Start' }),
      seniorityDate: date('Counts from'),
      leaveSeniorityFrom: date('Leave seniority counts from', 'The day from which leave seniority counts as one unbroken stretch: the start moved back by the periods credited from proofs (earlier jobs, school, periods proved through ZUS). Not after the start.'),
      probationEndDate: date('Probation ends'),
      probationOutcome: f.enum(PROBATION_OUTCOMES, { label: 'Probation' }),
      contractEndDate: date('Contract ends'),
      fixedTermWithReason: f.boolean({ label: 'Objective reason' }),
      contractKind: f.enum(CONTRACT_KINDS, { label: 'Kind of contract' }),
      zusReported: f.boolean({ label: 'ZUS OSW and RIA filed', description: 'Poland, employments that began 1999–2018: the file is kept 10 years instead of 50.' }),
      zusReportedOn: date('ZUS RIA filed on', 'Poland, employments that began 1999–2018: the day the RIA report was filed; the file is kept 10 years from the end of that year. Sets ZUS OSW and RIA filed.'),
      jobDescription: f.text({ maxLength: 4000, label: 'Job description' }),
      collectiveAgreement: f.string({ maxLength: 200, label: 'Collective agreement' }),
      executive: f.boolean({ label: 'Executive (§ 5(3) BetrVG)', description: 'Germany: the person is an executive under § 5(3) BetrVG; the works council does not represent them.' }),
    },
  },
  async (input, ctx) => {
    const scope = await requireAnyHr(ctx)
    // Whether the ZUS reports were filed decides how long a Polish file is kept, so HR may record it after the exit too.
    const given = Object.keys(input).filter((k) => k !== 'employment' && (input as Record<string, unknown>)[k] !== undefined)
    if (given.length && given.every((k) => k === 'zusReported' || k === 'zusReportedOn')) {
      const ended = await ctx.db.collection('employments').get(input.employment)
      if (!ended) throw notFound('Employment')
      requireHrOf(scope, ended)
      return ctx.db.collection('employments').update(ended.id, zusPatch(input))
    }
    const e = await requireRunning(ctx, input.employment)
    requireHrOf(scope, e)
    const now = await dayOf(ctx, e)
    const started = e.state !== 'hired'
    if (input.relationship && input.relationship !== e.relationship && started) {
      throw conflict('The employment has started: a change of relationship is a new employment of the same person (hire with employee)')
    }
    if (input.startDate && input.startDate !== e.startDate && started && input.startDate > now) {
      throw conflict('The employment has started already; its start can only move to a day that has come')
    }
    const startDate = input.startDate ?? e.startDate
    const next = { startDate, exitDate: e.exitDate, contractEndDate: input.contractEndDate === undefined ? e.contractEndDate : input.contractEndDate, probationEndDate: input.probationEndDate === undefined ? e.probationEndDate : input.probationEndDate }
    const issues = datesIssues(next)
    const leaveSeniority = input.leaveSeniorityFrom === undefined ? (e.leaveSeniorityFrom ?? null) : input.leaveSeniorityFrom
    if (leaveSeniority && leaveSeniority > startDate) issues.push(`leaveSeniorityFrom: must not be after startDate (${startDate})`)
    if (issues.length) throw invalid('The dates do not fit together', issues)
    const patch: EmploymentPatch = patchOf(input, ['personnelNumber', 'relationship', 'startDate', 'seniorityDate', 'leaveSeniorityFrom', 'probationEndDate', 'probationOutcome', 'contractEndDate', 'fixedTermWithReason', 'contractKind', 'jobDescription', 'collectiveAgreement', 'executive'])
    Object.assign(patch, zusPatch(input))
    for (const k of ['personnelNumber', 'jobDescription', 'collectiveAgreement'] as const) if (k in patch) patch[k] = trimmed(patch[k] as string | null)
    const end = next.contractEndDate ?? null
    if (end !== (e.contractEndDate ?? null)) {
      const autoExit = e.exitType === 'fixed-term-end' && e.exitDate === e.contractEndDate
      if (e.exitDate && !autoExit && end) throw conflict('An exit is recorded for this employment: take it back before changing the contract end')
      if (started && e.contractEndDate && end && end > e.contractEndDate) patch.contractExtensions = (e.contractExtensions ?? 0) + 1
      if (end && e.fixedTermWithReason == null && input.fixedTermWithReason === undefined) patch.fixedTermWithReason = false
      // The exit HR Core recorded for the old end goes with it: an extended or open-ended contract no longer ends then.
      if (autoExit) Object.assign(patch, CLEARED_EXIT, e.probationOutcome === 'ended' ? { probationOutcome: null } : {})
    }
    if (input.probationEndDate !== undefined && input.probationOutcome === undefined && input.probationEndDate !== e.probationEndDate) patch.probationOutcome = null
    await checkNoOverlap(ctx, { id: e.id, employee: e.employee, legalEntity: e.legalEntity, startDate, exitDate: 'exitDate' in patch ? patch.exitDate : e.exitDate, contractEndDate: end })
    const updated = await ctx.db.collection('employments').update(e.id, asPatch(patch))
    await noteTermChange(ctx, updated, termItemsOf(Object.keys(patch).filter((k) => (patch as Record<string, unknown>)[k] !== ((e as Record<string, unknown>)[k] ?? null)), EMPLOYMENT_TERM_ITEMS), await dayOf(ctx, updated))
    if (startDate !== e.startDate) {
      // The first dated entries started with the employment; they move with it.
      for (const name of ['orgAssignments', 'workingTimes'] as const) {
        const entries = await listAll(ctx, name, { employment: e.id })
        const first = [...entries].sort((a, b) => a.validFrom.localeCompare(b.validFrom))[0]
        const second = entries.find((x) => x !== first && first && x.validFrom > first.validFrom)
        if (first && first.validFrom === e.startDate && (!second || startDate < second.validFrom)) await ctx.db.collection(name).update(first.id, { validFrom: startDate })
      }
    }
    await tellPerson(ctx, e.employee, 'employment', `employment:${e.id}:${updated.version}`)
    // ADR 0063: a moved contract end moves the end of the person's access.
    if (end !== (e.contractEndDate ?? null)) await syncAccessEnd(ctx, e.employee)
    return { ...updated, warnings: await warningsOf(ctx, updated) }
  },
)

const CLEARED_EXIT = { exitDate: null, lastWorkingDay: null, exitType: null, noticeReceivedOn: null, exitReason: null, regretted: null, exitMode: null, exitLegalBasis: null } as const

/**
 * The Polish mode and legal basis of an exit (OP19): as HR gives them, else
 * proposed from the exit type for a legal entity in Poland; elsewhere only
 * what HR gives.
 */
async function plExitOf(ctx: Ctx, e: Rec<'employments'>, input: { exitType: ExitType; exitMode?: PlExitMode | null; exitLegalBasis?: string | null }): Promise<{ exitMode: PlExitMode | null; exitLegalBasis: string | null }> {
  const entity = await ctx.db.collection('legalEntities').get(e.legalEntity)
  const polish = entity?.country === 'PL'
  const mode = input.exitMode ?? (polish ? PL_MODE_OF_EXIT[input.exitType] : null)
  const basis = trimmed(input.exitLegalBasis) ?? (mode && polish ? PL_EXIT_BASIS[mode] : null)
  return { exitMode: mode, exitLegalBasis: basis }
}

export const endEmployment = defineAction(
  app,
  {
    title: 'Record exit',
    description:
      'Records an exit: the day the employment ends, how it ends (exitType; for a Polish legal entity also the mode and legal basis the work certificate names, proposed from the type) and, for HR only, when notice was received, the reason and whether it is regretted. lastWorkingDay is the last day worked when it is earlier, e.g. when released from work until the end. The employment is leaving until its end and left the day after; a day in the past ends it at once. Calling it again changes the exit until the end has passed; takeBackExit removes it. An exit on or before the end of probation marks probation as ended. Returns the employment.',
    effect: 'write',
    api: true,
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      exitDate: f.date({ required: true, label: 'Ends', description: 'The last day of the employment, YYYY-MM-DD, not before the start.' }),
      exitType: f.enum(EXIT_TYPES, { required: true, label: 'Exit type' }),
      lastWorkingDay: date('Last working day', 'When it is before the end.'),
      noticeReceivedOn: date('Notice received'),
      exitReason: f.string({ maxLength: 200, label: 'Exit reason' }),
      regretted: f.boolean({ label: 'Regretted' }),
      exitMode: f.enum(PL_EXIT_MODES, { label: 'Polish exit mode', description: 'Poland: how the employment ends as the work certificate states it; left out for a Polish legal entity, the mode the exit type suggests.' }),
      exitLegalBasis: f.string({ maxLength: 100, label: 'Legal basis', description: 'Poland: e.g. art. 30 § 1 pkt 2 KP; left out, the basis HR Core proposes for the mode.' }),
      handOverToManager: f.boolean({ label: 'Hand over to the line manager', description: 'When the person’s access ends, the records and own files they own go to their line manager’s account. Default: they stay for an admin to hand over (personal files may hold private content).' }),
    },
  },
  async (input, ctx) => {
    const scope = await requireAnyHr(ctx)
    const e = await requireRunning(ctx, input.employment)
    requireHrOf(scope, e, 'exits')
    const issues: string[] = []
    if (input.exitDate < e.startDate) issues.push(`exitDate: not before ${e.startDate}`)
    if (input.lastWorkingDay && (input.lastWorkingDay > input.exitDate || input.lastWorkingDay < e.startDate)) issues.push(`lastWorkingDay: between ${e.startDate} and ${input.exitDate}`)
    if (input.noticeReceivedOn && input.noticeReceivedOn > input.exitDate) issues.push(`noticeReceivedOn: not after ${input.exitDate}`)
    if (issues.length) throw invalid('The dates of the exit do not fit together', issues)
    await checkNoOverlap(ctx, { id: e.id, employee: e.employee, legalEntity: e.legalEntity, startDate: e.startDate, exitDate: input.exitDate, contractEndDate: e.contractEndDate })
    const exit = {
      exitDate: input.exitDate,
      exitType: input.exitType,
      lastWorkingDay: input.lastWorkingDay && input.lastWorkingDay < input.exitDate ? input.lastWorkingDay : null,
      noticeReceivedOn: input.noticeReceivedOn ?? null,
      exitReason: trimmed(input.exitReason),
      regretted: input.regretted ?? null,
      ...(await plExitOf(ctx, e, input)),
    }
    const outcome = probationOutcome({ ...e, ...exit }, await dayOf(ctx, e))
    const updated = await ctx.db.collection('employments').update(e.id, asPatch({ ...exit, ...(outcome === 'ended' || e.probationOutcome === 'ended' ? { probationOutcome: outcome } : {}) }))
    // ADR 0063: access ends the day after the last employment, plus HR's delay; the OS keeps the date.
    await syncAccessEnd(ctx, e.employee, { handoverTo: input.handOverToManager ? await managerAccountOf(ctx, e) : null })
    return updated
  },
)

export const takeBackExit = defineAction(
  app,
  {
    title: 'Take back exit',
    description:
      'Takes back a recorded exit before the employment has ended, e.g. a resignation withdrawn with the employer’s consent: the exit and its details are cleared and the employment runs on (active again, which raises `started` on employment@1 once more). After the end it is a rehire instead (hire with employee). The history keeps the exit. Returns the employment.',
    effect: 'write',
    api: true,
    input: { employment: f.ref('employments', { required: true, label: 'Employment' }) },
  },
  async (input, ctx) => {
    const scope = await requireAnyHr(ctx)
    const e = await requireRunning(ctx, input.employment)
    requireHrOf(scope, e, 'exits')
    if (!e.exitDate) throw conflict('No exit is recorded for this employment')
    if (e.exitDate < (await dayOf(ctx, e))) throw conflict('The employment has ended: hire the person again instead')
    if (e.exitType === 'fixed-term-end' && e.contractEndDate === e.exitDate) {
      throw conflict('This exit follows the end of the fixed term: move the contract end (an extension) or clear it (a permanent contract) instead')
    }
    const patch: EmploymentPatch = { ...CLEARED_EXIT }
    if (e.probationOutcome === 'ended') patch.probationOutcome = null
    const updated = await ctx.db.collection('employments').update(e.id, asPatch(patch))
    // A withdrawn exit withdraws the end of the person's access.
    await syncAccessEnd(ctx, e.employee)
    return updated
  },
)

const ORG_KEYS = ['team', 'manager', 'location', 'workMode', 'jobTitle', 'job', 'costCenter', 'dottedLineManager'] as const

/** The job of the catalog a job title names: the list's title of that name, or none for free text. */
export async function jobIdOf(ctx: Ctx, title: string | null | undefined): Promise<string | null> {
  if (!title) return null
  const [job] = await ctx.db.collection('jobTitles').list({ where: { name: title }, limit: 1 })
  return job?.id ?? null
}

type OrgValues = { [K in (typeof ORG_KEYS)[number]]: NonNullable<Rec<'orgAssignments'>[K]> | null }

/** Writes the org values from a date as one dated entry: it replaces an entry of the same date, else it ends the one before. */
async function writeEntry(ctx: Ctx, e: Rec<'employments'>, validFrom: string, values: OrgValues): Promise<Rec<'orgAssignments'>> {
  const entries = await listAll(ctx, 'orgAssignments', { employment: e.id })
  const place = placeEntry(entries, validFrom)
  const operations = [
    ...(place.before && !place.replaces && place.before.validTo !== addDays(validFrom, -1)
      ? [{ op: 'update' as const, collection: 'orgAssignments' as const, id: place.before.id, patch: { validTo: addDays(validFrom, -1) }, expectedVersion: place.before.version }]
      : []),
    place.replaces
      ? { op: 'update' as const, collection: 'orgAssignments' as const, id: place.replaces.id, patch: values, expectedVersion: place.replaces.version }
      : { op: 'insert' as const, collection: 'orgAssignments' as const, data: { employment: e.id, validFrom, validTo: place.validTo, ...values } },
  ]
  const { results } = await ctx.db.atomic({ operations })
  return results[results.length - 1] as unknown as Rec<'orgAssignments'>
}

type OrgInput = {
  validFrom: string
  until?: string | null
  team?: string | null
  manager?: string | null
  location?: string | null
  workMode?: (typeof WORK_MODES)[number] | null
  jobTitle?: string | null
  costCenter?: string | null
  costShares?: Record<string, number> | null
  dottedLineManager?: string | null
}

/** Why an org change cannot be written for this employment, or null when it can. */
export function orgDateIssue(e: Rec<'employments'>, validFrom: string, until?: string | null): string | null {
  if (validFrom < e.startDate || (e.exitDate && validFrom > e.exitDate)) return `validFrom: between ${e.startDate} and ${e.exitDate ?? 'its end'}`
  if (until && until < validFrom) return 'until: on or after validFrom'
  return null
}

/** The org values given, checked and as ids; `undefined` keeps a value. `split` is the cost centre split: undefined keeps it, null ends it. */
async function orgValuesOf(ctx: Ctx, e: Rec<'employments'>, input: Omit<OrgInput, 'validFrom' | 'until'>): Promise<{ values: Partial<OrgValues>; split: CostShare[] | null | undefined }> {
  const team = input.team === undefined ? undefined : await optional(ctx, 'teams', input.team, 'team')
  const manager = input.manager === undefined ? undefined : await optional(ctx, 'employees', input.manager, 'manager')
  if (manager && manager.id === e.employee) throw invalid('Nobody is their own manager')
  const dotted = input.dottedLineManager === undefined ? undefined : await optional(ctx, 'employees', input.dottedLineManager, 'dotted-line manager')
  if (dotted && dotted.id === e.employee) throw invalid('Nobody is their own manager')
  if (input.costCenter !== undefined) await checkCostCenter(ctx, trimmed(input.costCenter), e.legalEntity)
  // A split names its cost centres with their shares; the largest is the cost centre. A cost centre alone ends a split.
  const given = sharesOf(input.costShares)
  const split = given.length ? given : input.costShares !== undefined || input.costCenter !== undefined ? null : undefined
  if (split) {
    const issues = splitIssues(split)
    if (issues.length) throw invalid('The cost centre split does not add up', issues)
    for (const c of split) await checkCostCenter(ctx, c.code, e.legalEntity)
  }
  const location = input.location === undefined ? undefined : await optional(ctx, 'locations', input.location, 'location')
  const values = {
    ...(team !== undefined ? { team: team?.id ?? null } : {}),
    ...(manager !== undefined ? { manager: manager?.id ?? null } : {}),
    ...(location !== undefined ? { location: location?.id ?? null } : {}),
    ...(input.workMode !== undefined ? { workMode: input.workMode ?? null } : {}),
    // A title of HR Core's list names its job of the catalog (C2); free text names none.
    ...(input.jobTitle !== undefined ? { jobTitle: trimmed(input.jobTitle), job: await jobIdOf(ctx, trimmed(input.jobTitle)) } : {}),
    ...(input.costCenter !== undefined ? { costCenter: trimmed(input.costCenter) } : {}),
    ...(split ? { costCenter: mainCostCenter(split) } : {}),
    ...(dotted !== undefined ? { dottedLineManager: dotted?.id ?? null } : {}),
  }
  return { values, split }
}

/** The cost centre split of an org entry, or none. */
export async function sharesOfEntry(ctx: Ctx, entry: string | null | undefined): Promise<CostShare[]> {
  if (!entry) return []
  return (await listAll(ctx, 'costShares', { assignment: entry })).map((c) => ({ code: c.code, share: c.share }))
}

const sameList = (a: readonly string[] | null | undefined, b: readonly string[] | null) => JSON.stringify(a ?? null) === JSON.stringify(b)

/** Replaces the cost centre split of an org entry, and the copy on the entry that `org-assignment@1` shares. */
export async function setShares(ctx: Ctx, entry: string, shares: readonly CostShare[], written?: Rec<'orgAssignments'>): Promise<void> {
  const old = await listAll(ctx, 'costShares', { assignment: entry })
  const record = written ?? (await ctx.db.collection('orgAssignments').get(entry))
  const list = shareList(shares)
  const stale = record && !sameList(record.costShares, list)
  if (!old.length && !shares.length && !stale) return
  await ctx.db.atomic({
    operations: [
      ...old.map((c) => ({ op: 'delete' as const, collection: 'costShares' as const, id: c.id, expectedVersion: c.version })),
      ...shares.map((c) => ({ op: 'insert' as const, collection: 'costShares' as const, data: { assignment: entry, code: c.code, share: c.share } })),
      ...(record && stale ? [{ op: 'update' as const, collection: 'orgAssignments' as const, id: record.id, patch: { costShares: list }, expectedVersion: record.version }] : []),
    ],
  })
}

/** Brings the shared copy of every split up to date, for entries split before the copy existed. */
export async function syncShareLists(ctx: Ctx): Promise<void> {
  const by = new Map<string, CostShare[]>()
  for (const c of await listAll(ctx, 'costShares', {})) by.set(c.assignment, [...(by.get(c.assignment) ?? []), { code: c.code, share: c.share }])
  for (const [entry, shares] of by) {
    const record = await ctx.db.collection('orgAssignments').get(entry)
    const list = shareList(shares)
    if (record && !sameList(record.costShares, list)) await ctx.db.collection('orgAssignments').update(record.id, { costShares: list }, { expectedVersion: record.version })
  }
}

/** Writes an org change of one employment from a date, temporary with `until`, and applies it when it takes effect today or before. */
export async function planOrgChange(ctx: Ctx, e: Rec<'employments'>, validFrom: string, until: string | null | undefined, given: Partial<OrgValues>, split?: CostShare[] | null): Promise<Rec<'orgAssignments'>> {
  // A change planned before the job catalog (an approved proposal) names the title alone: its job follows the title.
  if (given.jobTitle !== undefined && given.job === undefined) given = { ...given, job: await jobIdOf(ctx, given.jobTitle) }
  const back = until && (!e.exitDate || until < e.exitDate) ? addDays(until, 1) : null
  const entries = await listAll(ctx, 'orgAssignments', { employment: e.id })
  const base = inEffect(entries, validFrom)
  const valuesOn = (entry: Rec<'orgAssignments'> | null | undefined) => Object.fromEntries(ORG_KEYS.map((k) => [k, entry?.[k] ?? null])) as OrgValues
  // What goes back after a temporary change: the values the change replaced, the rest as planned for that day.
  const returning = back ? { ...valuesOn(inEffect(entries, back)), ...Object.fromEntries(Object.keys(given).map((k) => [k, valuesOn(base)[k as keyof OrgValues]])) } : null
  const baseShares = await sharesOfEntry(ctx, base?.id)
  const backShares = back ? (split !== undefined ? baseShares : await sharesOfEntry(ctx, inEffect(entries, back)?.id)) : []
  const entry = await writeEntry(ctx, e, validFrom, { ...valuesOn(base), ...given })
  await setShares(ctx, entry.id, split === undefined ? baseShares : (split ?? []), entry)
  if (back && returning) {
    const after = await writeEntry(ctx, e, back, returning as OrgValues)
    await setShares(ctx, after.id, backShares, after)
  }
  const days = await daysOf(ctx)
  if (validFrom <= days.of(e)) await applyAssignments(ctx, [e], days)
  await noteTermChange(ctx, e, termItemsOf(Object.keys(given), ORG_TERM_ITEMS), validFrom)
  await tellPerson(ctx, e.employee, 'org', `org:${entry.id}:${entry.version}`)
  return entry
}

const orgInputs = {
  team: ref('Team', 'The new team'),
  manager: ref('Manager', 'The new manager (a person of HR Core)'),
  location: ref('Location', 'The new location'),
  workMode: f.enum(WORK_MODES, { label: 'Works', description: 'office, hybrid or remote.' }),
  jobTitle: f.string({ maxLength: 200, label: 'Job title' }),
  costCenter: f.string({ maxLength: 40, label: 'Cost centre', description: 'One of the list in Settings once there is one.' }),
  costShares: f.json<Record<string, number>>({ label: 'Cost centre split', description: 'Costs across 2 to 10 cost centres: share in percent by code, e.g. { "4100": 60, "4200": 40 }, adding up to 100; the largest becomes costCenter. null or {} ends a split, as costCenter alone does.' }),
  dottedLineManager: ref('Dotted-line manager', 'A second manager (a person of HR Core) who sees the person like the line manager'),
}

const payInputs = {
  payAmount: f.money({ label: 'New base pay', description: 'Changes the base pay from the same date as part of this change, as setPay does: gross per payInterval, e.g. { "amount": "4600.00", "currency": "EUR" }. HR with the pay right.' }),
  payInterval: f.enum(PAY_INTERVALS, { label: 'Pay per', description: 'month or year for a salary, hour for an hourly wage; default the current one, else month.' }),
  payPaymentsPerYear: f.number({ min: MIN_PAYMENTS, max: MAX_PAYMENTS, integer: true, label: 'Salaries a year', description: 'Monthly salary only; default the current one, else 12.' }),
  payReason: f.enum(PAY_REASONS, { label: 'Reason for the pay change' }),
  payNote: f.text({ maxLength: 1000, label: 'Note on the pay change' }),
}

export const assign = defineAction(
  app,
  {
    title: 'Plan org change',
    description:
      'Changes an employment’s team, manager, dotted-line manager, location, work mode, job title or cost centre (or a split across several) from a date on, as a dated entry: a date today or in the past takes effect at once, a future one on that day. Fields left out keep the value valid on that date; null clears one. With `until`, the change is temporary (a secondment, an acting lead): the day after, the values changed go back. An entry from the same date today or before is replaced, which is how past entries are corrected; a second one ahead is refused (cancel the planned one). With `payAmount` the base pay changes from the same date as part of the same change (HR with the pay right; not with `until`); the team and the other values may then be left out, and it returns `{ assignment, pay }`. Otherwise it returns the entry. Where the legal entity wants org changes approved, it returns `{ proposal }` instead, pay included, and the change takes effect once the Approvals app approves it.',
    effect: 'write',
    api: true,
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      validFrom: f.date({ required: true, label: 'From', description: 'YYYY-MM-DD, within the employment.' }),
      until: f.date({ label: 'Until', description: 'Last day of a temporary change; the day after, the changed values go back.' }),
      ...orgInputs,
      ...payInputs,
      language: f.string({ maxLength: 10, label: 'Language', description: 'The language approvers read a proposal in; default English.' }),
    },
  },
  async (input, ctx) => {
    const scope = await requireAnyHr(ctx)
    const e = await requireRunning(ctx, input.employment)
    requireHrOf(scope, e)
    const issue = orgDateIssue(e, input.validFrom, input.until)
    if (issue) throw invalid(issue.startsWith('until') ? 'A temporary change ends after it starts' : 'The date lies outside the employment', [issue])
    const pay = await payPartOf(ctx, scope, e, input)
    const { employment: _e, validFrom: _f, until: _u, language: _l, payAmount: _a, payInterval: _i, payPaymentsPerYear: _n, payReason: _r, payNote: _t, ...given } = input
    // A change of pay alone leaves the org values as they are; without pay, an entry with nothing new still corrects the date's entry.
    const withOrg = !pay || Object.values(given).some((v) => v !== undefined)
    if (withOrg) {
      const refusal = sameDayRefusal(await listAll(ctx, 'orgAssignments', { employment: e.id }), input.validFrom, await dayOf(ctx, e))
      if (refusal) throw conflict(refusal)
    }
    const { values, split } = withOrg ? await orgValuesOf(ctx, e, input) : { values: {}, split: undefined }
    if (await orgChangesNeedApproval(ctx, e)) {
      const person = await ctx.db.collection('employees').get(e.employee)
      if (person) {
        const before = {
          ...Object.fromEntries(Object.keys(values).map((k) => [k, (e as Record<string, unknown>)[k] ?? null])),
          ...(pay ? { pay: await payOn(ctx, e.id, input.validFrom) } : {}),
        }
        const changes = { ...(withOrg ? { values, split: split ?? null, keepsSplit: split === undefined } : {}), ...(pay ? { pay } : {}) }
        // Pay in a proposal is read only by HR with the pay right, as the pay itself.
        const readers = pay ? await payHrOf(ctx, e) : undefined
        return { proposal: await createProposal(ctx, { employee: person, employment: e, area: 'org', changes, before, validFrom: input.validFrom, until: input.until ?? null, language: input.language ?? null, needsApproval: true, readers }) }
      }
    }
    const assignment = withOrg ? await planOrgChange(ctx, e, input.validFrom, input.until, values, split) : null
    if (!pay) return assignment
    return { assignment, pay: await writePay(ctx, e, input.validFrom, pay) }
  },
)

type PayInput = { validFrom: string; until?: string | null; payAmount?: PayChange['amount'] | null; payInterval?: PayChange['interval'] | null; payPaymentsPerYear?: number | null; payReason?: PayChange['reason']; payNote?: string | null }

/** The base pay part of an org change, checked before anything is written; none without `payAmount`. */
async function payPartOf(ctx: Ctx, scope: Awaited<ReturnType<typeof hrScope>>, e: Rec<'employments'>, input: PayInput): Promise<PayChange | null> {
  if (!input.payAmount) {
    if (input.payInterval || input.payPaymentsPerYear || input.payReason || input.payNote) throw invalid('Say the new base pay', ['payAmount: required with the other pay fields'])
    return null
  }
  requireHrOf(scope, e, 'pay')
  if (input.until) throw invalid('A temporary change leaves pay as it is', ['until: leave it out, or change pay on its own'])
  const now = await payOn(ctx, e.id, input.validFrom)
  const interval = input.payInterval ?? now?.interval ?? 'month'
  const paymentsPerYear = interval === 'month' ? (input.payPaymentsPerYear ?? (now?.interval === 'month' ? now.paymentsPerYear : null) ?? MIN_PAYMENTS) : (input.payPaymentsPerYear ?? null)
  return checkPayChange(ctx, e, input.validFrom, { amount: input.payAmount, interval, paymentsPerYear, reason: input.payReason ?? null, note: input.payNote ?? null })
}

const MAX_BULK = 200

/** The running employments of a bulk change, all checked before anything is written: HR of each, and the date within each. */
async function bulkTargets(ctx: Ctx, ids: readonly string[], dateOf: (e: Rec<'employments'>) => string, until?: string | null): Promise<Rec<'employments'>[]> {
  const unique = [...new Set(ids)]
  if (!unique.length) throw invalid('Choose the people to change', ['employments: at least one'])
  if (unique.length > MAX_BULK) throw invalid(`At most ${MAX_BULK} people at a time`, [`employments: at most ${MAX_BULK}`])
  const scope = await requireAnyHr(ctx)
  const out: Rec<'employments'>[] = []
  const issues: string[] = []
  for (const id of unique) {
    const e = await ctx.db.collection('employments').get(id)
    if (!e) throw notFound('Employment')
    requireHrOf(scope, e)
    if (e.state === 'left') {
      issues.push(`${id}: this employment has ended`)
      continue
    }
    const issue = orgDateIssue(e, dateOf(e), until)
    if (issue) issues.push(`${id}: ${issue}`)
    const refusal = issue ? null : sameDayRefusal(await listAll(ctx, 'orgAssignments', { employment: e.id }), dateOf(e), await dayOf(ctx, e))
    if (refusal) issues.push(`${id}: ${refusal}`)
    out.push(e)
  }
  if (issues.length) throw invalid('Some of these people cannot be changed this way; nothing was changed', issues.slice(0, 50))
  return out
}

export const bulkAssign = defineAction(
  app,
  {
    title: 'Change org values of several people',
    description:
      'Changes the team, manager, dotted-line manager, location, work mode, job title or cost centre of up to 200 running employments at once, as assign does for one: from a date, or with `fromStart` back to each one’s start (to correct values entered wrong from the beginning), temporary with `until`. Everything is checked first; when one employment cannot be changed nothing is. Returns how many changed.',
    effect: 'write',
    api: true,
    input: {
      employments: f.refs('employments', { required: true, label: 'Employments' }),
      validFrom: f.date({ label: 'From', description: 'YYYY-MM-DD; or fromStart.' }),
      fromStart: f.boolean({ label: 'From each start', description: 'Each employment from its own start date.' }),
      until: f.date({ label: 'Until', description: 'Last day of a temporary change.' }),
      ...orgInputs,
    },
  },
  async (input, ctx) => {
    if (!input.fromStart && !input.validFrom) throw invalid('Say from when', ['validFrom: a date, or fromStart'])
    const dateOf = (e: Rec<'employments'>) => (input.fromStart ? e.startDate : input.validFrom!)
    const targets = await bulkTargets(ctx, input.employments, dateOf, input.until)
    const approved: string[] = []
    for (const e of targets) if (await orgChangesNeedApproval(ctx, e)) approved.push(e.id)
    if (approved.length) throw conflict(`${approved.length} of these employments belong to a legal entity whose org changes need approval; change them one by one`)
    const { employments: _ids, validFrom: _from, fromStart: _start, until: _until, ...values } = input
    if (!Object.values(values).some((v) => v !== undefined)) throw invalid('Say what changes', ['team, manager, location, workMode, jobTitle, costCenter, costShares or dottedLineManager'])
    const planned: [Rec<'employments'>, Awaited<ReturnType<typeof orgValuesOf>>][] = []
    for (const e of targets) planned.push([e, await orgValuesOf(ctx, e, values)])
    for (const [e, { values: given, split }] of planned) await planOrgChange(ctx, e, dateOf(e), input.until, given, split)
    return { changed: planned.length }
  },
)

/**
 * Another app (Compensation's write-back of a promotion, C5) gives an
 * employment another job of the catalog from a date, as HR of the person in
 * an action they run; the key makes a retried call write once.
 */
export const changeJob = defineAction(
  app,
  {
    title: 'Change job from another app',
    description:
      'Gives an employment another job of the catalog from `validFrom` as a dated org entry with the job’s title, the other values as they are that day, e.g. a promotion agreed in a compensation review. Only HR of the person, in an action they run; never an app acting as itself. Refused when an org entry later than `validFrom` exists. The same `key` for the same employment answers the entry it wrote, with `repeated: true`. The approval, where one is needed, is the calling app’s.',
    effect: 'write',
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      validFrom: f.date({ required: true, label: 'From' }),
      job: f.ref('jobTitles', { required: true, label: 'Job' }),
      key: f.string({ required: true, maxLength: 200, label: 'Key', description: 'The same key for the same employment writes once.' }),
    },
  },
  async (input, ctx) => {
    if (ctx.user.app) throw forbidden('HR changes a job in an action they run; an app acting as itself changes none')
    const scope = await requireAnyHr(ctx)
    const e = await requireRunning(ctx, input.employment)
    requireHrOf(scope, e)
    const [done] = await ctx.db.collection('orgAssignments').list({ where: { employment: e.id, writeKey: input.key }, limit: 1 })
    if (done) return { id: done.id, repeated: true }
    const issue = orgDateIssue(e, input.validFrom)
    if (issue) throw invalid('The date lies outside the employment', [issue])
    const job = await ctx.db.collection('jobTitles').get(input.job)
    if (!job) throw notFound('Job')
    const later = (await listAll(ctx, 'orgAssignments', { employment: e.id })).find((x) => x.validFrom > input.validFrom)
    if (later) throw conflict(`An org change from ${later.validFrom} is planned after this date: change or cancel that one first`)
    const entry = await planOrgChange(ctx, e, input.validFrom, null, { jobTitle: job.name, job: job.id })
    await ctx.db.collection('orgAssignments').update(entry.id, { writeKey: input.key })
    return { id: entry.id, repeated: false }
  },
)

export const removeAssignment = defineAction(
  app,
  {
    title: 'Cancel planned org change',
    description: 'Removes an org assignment that has not taken effect yet (it starts after today); the entry before it then runs on. Entries that took effect stay; correct them with assign from the same date.',
    effect: 'write',
    input: { entry: f.ref('orgAssignments', { required: true, label: 'Org assignment' }) },
  },
  async (input, ctx) => {
    const scope = await requireAnyHr(ctx)
    const entry = await ctx.db.collection('orgAssignments').get(input.entry)
    if (!entry) throw notFound('Org assignment')
    const of = await ctx.db.collection('employments').get(entry.employment)
    if (!of) throw notFound('Employment')
    requireHrOf(scope, of)
    if (entry.validFrom <= (await dayOf(ctx, of))) throw conflict('This change has taken effect and stays; correct it with a new change from the same date')
    const entries = await listAll(ctx, 'orgAssignments', { employment: entry.employment })
    const before = [...entries].filter((x) => x.validFrom < entry.validFrom).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0]
    await setShares(ctx, entry.id, [])
    // Clearing the split writes the entry's shared copy too, so it is deleted at its version after that.
    const version = (await ctx.db.collection('orgAssignments').get(entry.id))?.version ?? entry.version
    await ctx.db.atomic({
      operations: [
        ...(before ? [{ op: 'update' as const, collection: 'orgAssignments' as const, id: before.id, patch: { validTo: entry.validTo ?? null }, expectedVersion: before.version }] : []),
        { op: 'delete', collection: 'orgAssignments', id: entry.id, expectedVersion: version },
      ],
    })
    return { removed: entry.id }
  },
)

const ADDRESS = ['privateAddress', 'privatePostalCode', 'privateCity', 'privateCountry'] as const
const TEXTS = ['privateEmail', 'privatePhone', 'emergencyContact', 'workPermit', 'birthName', 'namePrefix', 'nameSuffix', 'birthPlace', ...ADDRESS] as const

export const savePersonalDetails = defineAction(
  app,
  {
    title: 'Save personal details',
    description:
      'Saves a person’s private details: date of birth, birth name, name prefix (von) and suffix (Freiherr), gender, nationality, the national identifier where the country of the person’s legal entity has one (PESEL in Poland, checked; none elsewhere), private address (street, postal code, city, country), private email and phone, emergency contact, work permit and until when it is valid, and a disability (degree, equal status, valid until), and whether colleagues may see day and month of the birthday (only the person agrees). Only HR and the person themself; never shared with other apps. With `validFrom` a new address is a move from that date: kept in the history, applied on its day when it lies ahead. Fields left out keep their value; null clears one. Returns the details. When the person changes their own and their legal entity asks for approval, it returns `{ proposal }` instead: the change waits for the Approvals app (sharing the birthday never waits).',
    effect: 'write',
    input: {
      employee: f.ref('employees', { required: true, label: 'Person' }),
      dateOfBirth: f.date({ label: 'Date of birth' }),
      birthName: f.string({ maxLength: 100, label: 'Birth name' }),
      namePrefix: f.string({ maxLength: 20, label: 'Name prefix', description: 'e.g. von, van der.' }),
      nameSuffix: f.string({ maxLength: 20, label: 'Name suffix', description: 'e.g. Freiherr, Gräfin.' }),
      birthPlace: f.string({ maxLength: 100, label: 'Place of birth' }),
      birthCountry: f.string({ maxLength: 2, label: 'Country of birth', description: 'ISO country code, e.g. DE.' }),
      gender: f.enum(GENDERS, { label: 'Gender' }),
      nationality: f.string({ maxLength: 2, label: 'Nationality', description: 'ISO country code, e.g. DE.' }),
      nationalIdType: f.enum(NATIONAL_ID_TYPES, { label: 'National identifier type', description: 'pesel; only a type the country of one of the person’s legal entities has (Poland: pesel). Left out, the one type those countries have.' }),
      nationalId: f.string({ maxLength: 40, label: 'National identifier', description: 'The national identification number, e.g. a PESEL (11 digits with a check digit); spaces and dashes are dropped. null clears it with its type.' }),
      privateAddress: f.text({ maxLength: 500, label: 'Street', description: 'Street and number.' }),
      privatePostalCode: f.string({ maxLength: 20, label: 'Postal code' }),
      privateCity: f.string({ maxLength: 100, label: 'City' }),
      privateCountry: f.string({ maxLength: 2, label: 'Country', description: 'ISO country code, e.g. DE.' }),
      validFrom: f.date({ label: 'Moves on', description: 'For a new address from a date; leave out to correct the address.' }),
      privateEmail: f.string({ maxLength: 320, label: 'Private email' }),
      privatePhone: f.string({ maxLength: 40, label: 'Private phone' }),
      emergencyContact: f.text({ maxLength: 500, label: 'Emergency contact', description: 'Name, relation and phone number.' }),
      workPermit: f.string({ maxLength: 200, label: 'Work permit' }),
      workPermitValidUntil: f.date({ label: 'Work permit valid until' }),
      disabilityDegree: f.number({ min: 20, max: 100, label: 'Degree of disability' }),
      disabilityEqualStatus: f.boolean({ label: 'Equal status' }),
      disabilityValidUntil: f.date({ label: 'Disability valid until' }),
      disabilitySince: f.date({ label: 'Disability recognised on' }),
      disabilityClassPl: f.enum(PL_DISABILITY_CLASSES, { label: 'Degree of disability (Poland)', description: 'mild, moderate or severe; null clears it.' }),
      shareBirthday: f.boolean({ label: 'Share birthday', description: 'Colleagues see day and month. Only the person turns it on; HR may turn it off.' }),
      language: f.string({ maxLength: 10, label: 'Language', description: 'The person’s language, in which approvers read a proposal; default English.' }),
    },
  },
  async (input, ctx) => {
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person) throw notFound('Person')
    const self = Boolean(person.account) && person.account === ctx.user.id
    const hr = await hrOfPerson(ctx, await hrScope(ctx), person.id, 'personalDetails')
    if (!self && !hr) throw forbidden('Only the person themself and HR with the personal-details right change personal details')
    if (input.shareBirthday && !self) throw forbidden('Only the person themself agrees to share their birthday')
    const patch = { ...detailsPatch(input, await personDay(ctx, person.id)), ...(await identifierPatch(ctx, person, input)) }
    if (self && !hr) {
      const mode = await selfModeOf(ctx, person.id, 'personalDetails')
      if (mode === 'hr') throw forbidden('HR changes your personal details; ask HR')
      if (mode === 'approval') {
        // Agreeing to show the birthday is the person's own consent, never something to approve.
        const consent = 'shareBirthday' in patch ? { shareBirthday: patch.shareBirthday } : null
        delete patch.shareBirthday
        if (consent) await writeDetails(ctx, person, consent, null, false)
        if (!Object.keys(patch).length) return { proposal: null }
        const current = await detailsOf(ctx, person.id)
        const before = Object.fromEntries(Object.keys(patch).map((k) => [k, (current as Record<string, unknown> | null)?.[k] ?? null]))
        return { proposal: await createProposal(ctx, { employee: person, area: 'personalDetails', changes: patch, before, validFrom: input.validFrom ?? null, language: input.language ?? null, needsApproval: true }) }
      }
    }
    return writeDetails(ctx, person, patch, input.validFrom ?? null, !self)
  },
)

/** The checked and normalised fields of a personal-details change; refuses what cannot be right. */
function detailsPatch(input: Record<string, unknown> & { dateOfBirth?: string | null; privateEmail?: string | null; privatePhone?: string | null }, today: string): Record<string, unknown> {
  if (input.dateOfBirth && (input.dateOfBirth > today || input.dateOfBirth < '1900-01-01')) throw invalid('That date of birth cannot be right', ['dateOfBirth: between 1900-01-01 and today'])
  if (input.privateEmail && !EMAIL.test(input.privateEmail)) throw invalid('That is no email address', ['privateEmail: expected an address such as ada@example.com'])
  checkPhone('privatePhone', input.privatePhone)
  for (const k of ['nationality', 'privateCountry', 'birthCountry'] as const) {
    const v = trimmed(input[k] as string | null | undefined)?.toUpperCase()
    if (v && !COUNTRY.test(v)) throw invalid('A country is its two-letter ISO code', [`${k}: e.g. DE, AT, PL`])
  }
  const patch: Record<string, unknown> = patchOf(input, ['dateOfBirth', 'gender', 'nationality', 'privateEmail', 'privatePhone', 'emergencyContact', 'workPermit', 'workPermitValidUntil', 'disabilityDegree', 'disabilityEqualStatus', 'disabilityValidUntil', 'disabilitySince', 'disabilityClassPl', 'shareBirthday', 'birthName', 'namePrefix', 'nameSuffix', 'birthPlace', 'birthCountry', ...ADDRESS])
  for (const k of TEXTS) if (k in patch) patch[k] = trimmed(patch[k] as string | null)
  for (const k of ['nationality', 'privateCountry', 'birthCountry'] as const) if (typeof patch[k] === 'string') patch[k] = (patch[k] as string).toUpperCase()
  return patch
}

/**
 * The national identifier of a change: a type the country of one of the person's legal entities has, or the one
 * already kept, and a value that type accepts. Refusals name the field, never the value.
 */
async function identifierPatch(ctx: Ctx, person: Rec<'employees'>, input: { nationalIdType?: NationalIdType | null; nationalId?: string | null }): Promise<Record<string, unknown>> {
  if (input.nationalId === undefined && input.nationalIdType === undefined) return {}
  const value = input.nationalId === undefined ? undefined : input.nationalId === null ? null : normalNationalId(input.nationalId) || null
  if (value === null) return { nationalId: null, nationalIdType: null }
  const employments = await listAll(ctx, 'employments', { employee: person.id })
  const entities = await Promise.all([...new Set(employments.map((e) => e.legalEntity))].map((id) => ctx.db.collection('legalEntities').get(id)))
  const offered = nationalIdTypesFor(entities.map((l) => l?.country))
  const current = await detailsOf(ctx, person.id)
  const kept = current?.nationalIdType ?? null
  const type = input.nationalIdType ?? (offered.length === 1 ? offered[0]! : kept)
  if (!type) throw invalid('This person works for no legal entity in a country with a national identifier', ['nationalId: only where the legal entity’s country has one, e.g. PESEL in Poland'])
  if (!offered.includes(type) && type !== kept) throw invalid('No legal entity of this person is in a country with this identifier', [`nationalIdType: one of ${offered.join(', ') || 'none for this person'}`])
  const checked = value ?? current?.nationalId ?? null
  if (!checked) return { nationalIdType: type }
  const issue = nationalIdIssue(type, checked)
  if (issue) throw invalid('That national identifier cannot be right', [`nationalId: ${issue}`])
  return value === undefined ? { nationalIdType: type } : { nationalIdType: type, nationalId: value }
}

export async function detailsOf(ctx: Ctx, employee: string): Promise<Rec<'personalDetails'> | null> {
  const [found] = await ctx.db.collection('personalDetails').list({ where: { employee }, limit: 1 })
  return found ?? null
}

/** Writes checked personal details; with `validFrom` a new address is a move from that day. `tell` tells the person, when someone else changed them. */
export async function writeDetails(ctx: Ctx, person: Rec<'employees'>, given: Record<string, unknown>, validFrom: string | null, tell: boolean, read?: { details: Rec<'personalDetails'> | null; employments?: readonly Rec<'employments'>[] }): Promise<Rec<'personalDetails'>> {
  const patch = { ...given }
  const found = read ? read.details : await detailsOf(ctx, person.id)
  const allowed = (await teamMembers(ctx, read?.employments ?? (await listAll(ctx, 'employments', { employee: person.id })))).private
  const current = found ?? (await namedForAccount(ctx, 'personalDetails', await ctx.db.collection('personalDetails').insert({ employee: person.id, person: person.account ?? null, privateHr: allowed })))
  const moving = validFrom && ADDRESS.some((k) => k in patch)
  if (moving) {
    const value = (k: (typeof ADDRESS)[number]) => (k in patch ? (patch[k] as string | null) : ((current[k] as string | null | undefined) ?? null))
    const change = await namedForAccount(ctx, 'personalChanges', await ctx.db.collection('personalChanges').insert({
      employee: person.id,
      person: person.account ?? null,
      teamHr: allowed,
      kind: 'address',
      validFrom,
      applied: false,
      street: value('privateAddress'),
      postalCode: value('privatePostalCode'),
      city: value('privateCity'),
      country: value('privateCountry'),
    }))
    for (const k of ADDRESS) delete patch[k]
    if (validFrom <= (await personDay(ctx, person.id))) await applyPersonalChange(ctx, change)
  }
  if (!Object.keys(patch).length) return (await ctx.db.collection('personalDetails').get(current.id)) ?? current
  const saved = await ctx.db.collection('personalDetails').update(current.id, patch as Partial<Rec<'personalDetails'>>)
  if (tell) await tellPerson(ctx, person.id, 'details', `details:${saved.id}:${saved.version}`)
  return saved
}

export const removePersonalChange = defineAction(
  app,
  {
    title: 'Cancel planned personal change',
    description: 'Removes a change of name or address that has not been applied yet. Changes already applied stay in the history. HR, and for an address the person themself.',
    effect: 'write',
    input: { change: f.ref('personalChanges', { required: true, label: 'Change' }) },
  },
  async (input, ctx) => {
    const change = await ctx.db.collection('personalChanges').get(input.change)
    if (!change) throw notFound('Change')
    const self = Boolean(change.person) && change.person === ctx.user.id
    if (!(await hrOfPerson(ctx, await hrScope(ctx), change.employee, change.kind === 'address' ? 'personalDetails' : undefined)) && !(self && change.kind === 'address')) {
      throw forbidden('Only HR, and for an address the person themself, cancel a planned change')
    }
    if (change.applied) throw conflict('This change has been applied and stays in the history')
    await ctx.db.collection('personalChanges').delete(change.id)
    return { removed: change.id }
  },
)

type Names = { teams: Map<string, string>; locations: Map<string, string>; entities: Map<string, string>; countries: Map<string, string | null> }

async function names(ctx: Ctx): Promise<Names> {
  const [teams, locations, entities] = await Promise.all([listAll(ctx, 'teams'), listAll(ctx, 'locations'), listAll(ctx, 'legalEntities')])
  return {
    teams: new Map(teams.map((t) => [t.id, t.name])),
    locations: new Map(locations.map((l) => [l.id, l.name])),
    entities: new Map(entities.map((l) => [l.id, l.name])),
    countries: new Map(entities.map((l) => [l.id, l.country ?? null])),
  }
}

const RANK: Record<string, number> = { active: 0, leaving: 1, hired: 2, left: 3 }

/** The employment that describes a person now: a running one first, the latest start among equals. */
export function currentOf(employments: readonly Rec<'employments'>[]): Rec<'employments'> | null {
  return [...employments].sort((a, b) => (RANK[a.state] ?? 9) - (RANK[b.state] ?? 9) || b.startDate.localeCompare(a.startDate))[0] ?? null
}

/** The values of fields the workspace added (`$key`), as the caller may read them. */
export function customOf(r: Record<string, unknown> | null | undefined): Record<string, unknown> {
  return r ? Object.fromEntries(Object.entries(r).filter(([k, v]) => k.startsWith('$') && v !== null && v !== undefined)) : {}
}

export const nameOf = (p: { firstName: string; lastName: string; displayName?: string | null }) => p.displayName?.trim() || `${p.firstName} ${p.lastName}`

/** A team and every team inside it, however deep. */
function withSubTeams(all: readonly Rec<'teams'>[], root: string): Set<string> {
  const out = new Set([root])
  for (let grew = true; grew; ) {
    grew = false
    for (const t of all) if (t.parent && out.has(t.parent) && !out.has(t.id)) (out.add(t.id), (grew = true))
  }
  return out
}

export const listPeople = defineAction(
  app,
  {
    description:
      'Lists the people the caller may see (HR: everyone, or the people of the legal entities naming them; a manager: their reports; anyone: themself), sorted by last name, with their state, where their Openbase account stands (`accountStatus`: none, invited, joined), current job title, team, location, legal entity, start, manager (a person id) and, for HR, `issues`: data still missing (noWorkingTime, noPersonnelNumber, noLocation, noManager). `custom`: values of fields the workspace added to the person and the current employment. Filters: words of the name, email, job title or personnel number (`query`), `team`, `location` and `state`; former people only with state former or `includeFormer`. `mine` is the caller’s own person record, if any.',
    effect: 'read',
    api: true,
    input: {
      query: f.string({ maxLength: 200, label: 'Search' }),
      team: f.ref('teams', { label: 'Team', description: 'Includes the teams inside it.' }),
      location: f.ref('locations', { label: 'Location' }),
      state: f.enum(LISTED_STATES, { label: 'State' }),
      includeFormer: f.boolean({ label: 'Include former people' }),
    },
  },
  async (input, ctx) => {
    const [people, employments, n, scope] = await Promise.all([listAll(ctx, 'employees'), listAll(ctx, 'employments'), names(ctx), hrScope(ctx)])
    // Missing data is HR's to fix, so only HR is told; nobody else reads all working times anyway.
    const timed = isAnyHr(scope) ? new Set((await listAll(ctx, 'workingTimes')).map((w) => w.employment)) : new Set<string>()
    const byPerson = new Map<string, Rec<'employments'>[]>()
    for (const e of employments) byPerson.set(e.employee, [...(byPerson.get(e.employee) ?? []), e])
    const words = (input.query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    const teams = input.team ? withSubTeams(await listAll(ctx, 'teams'), input.team) : null
    const rows = people.flatMap((p) => {
      const current = currentOf(byPerson.get(p.id) ?? [])
      if (p.state === 'erased' || (input.state ? p.state !== input.state : isGone(p.state) && !input.includeFormer)) return []
      if (teams && !(current?.team && teams.has(current.team))) return []
      if (input.location && current?.location !== input.location) return []
      const hay = [p.firstName, p.lastName, p.displayName, p.workEmail, current?.jobTitle, current?.personnelNumber].filter(Boolean).join(' ').toLowerCase()
      if (!words.every((w) => hay.includes(w))) return []
      return [
        {
          id: p.id,
          name: nameOf(p),
          firstName: p.firstName,
          lastName: p.lastName,
          account: p.account ?? null,
          accountStatus: accountStatusOf(p),
          workEmail: p.workEmail ?? null,
          state: p.state,
          employment: current?.id ?? null,
          employmentState: current?.state ?? null,
          jobTitle: current?.jobTitle ?? null,
          team: current?.team ?? null,
          teamName: current?.team ? (n.teams.get(current.team) ?? null) : null,
          location: current?.location ?? null,
          locationName: current?.location ? (n.locations.get(current.location) ?? null) : null,
          legalEntityName: current ? (n.entities.get(current.legalEntity) ?? null) : null,
          startDate: current?.startDate ?? null,
          since: current ? (current.seniorityDate ?? current.startDate) : null,
          exitDate: current?.exitDate ?? null,
          manager: current?.manager ?? null,
          issues: current && current.state !== 'left' && hrOf(scope, current) ? issuesOf(current, timed.has(current.id)) : [],
          custom: { person: customOf(p), employment: customOf(current) },
        },
      ]
    })
    rows.sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName))
    const mine = people.find((p) => p.account === ctx.user.id)?.id ?? null
    // hrLimits: where HR teams may hire (the legal entities and locations they cover); null for HR of the whole company.
    const whole = scope.all || scope.teams.some((t) => t.everywhere)
    const ownOf = (t: Rec<'hrTeams'>, k: 'legalEntity' | 'location' | 'team') => (t.own ?? []).includes(k) && Boolean(scope.mine?.[k])
    const hrLimits = whole
      ? null
      : {
          legalEntities: [...new Set(scope.teams.flatMap((t) => [...(t.legalEntities ?? []), ...(ownOf(t, 'legalEntity') ? [scope.mine!.legalEntity] : [])]))],
          locations: [...new Set(scope.teams.flatMap((t) => [...(t.locations ?? []), ...(ownOf(t, 'location') ? [scope.mine!.location!] : [])]))],
          teams: [...new Set(scope.teams.flatMap((t) => [...(t.teamsCovered ?? []), ...(ownOf(t, 'team') ? [scope.mine!.team!] : [])]))],
        }
    return { people: rows, total: rows.length, mine, hr: isAnyHr(scope), hrLimits, canDelete: hasRight(scope, 'deletion'), canPrivate: hasRight(scope, 'personalDetails'), canExport: hasRight(scope, 'export'), canImport: hasRight(scope, 'imports') }
  },
)

export const personOverview = defineAction(
  app,
  {
    description:
      'Everything about one person the caller may see: the person, each employment (newest first) with its dated org assignments and working times, the personal details for the person themself and HR (null for others), whether the caller sees their pay and the base pay changes that took effect (day, change in percent, reason; for the person and HR with the pay right), the people reporting to them and their peers (same manager), and the time zone of their location. Names of teams, locations, legal entities and managers are filled in.',
    effect: 'read',
    api: true,
    input: { employee: f.ref('employees', { required: true, label: 'Person' }) },
  },
  async (input, ctx) => {
    const person = await ctx.db.collection('employees').get(input.employee)
    if (!person || person.state === 'erased') throw notFound('Person')
    const [employments, n, scope] = await Promise.all([listAll(ctx, 'employments', { employee: person.id }), names(ctx), hrScope(ctx)])
    const hr = scope.all || employments.some((e) => hrOf(scope, e))
    const privateRight = scope.all || employments.some((e) => hrOf(scope, e, 'personalDetails'))
    const ids = employments.map((e) => e.id)
    const [assignments, times] = ids.length
      ? await Promise.all([listAll(ctx, 'orgAssignments', { employment: { in: ids.slice(0, 50) } }), listAll(ctx, 'workingTimes', { employment: { in: ids.slice(0, 50) } })])
      : [[], []]
    // The cost centre split of the entry each employment has today.
    const days = await daysOf(ctx)
    const nowIds = employments.map((e) => inEffect(assignments.filter((a) => a.employment === e.id), days.of(e))?.id).filter((x): x is string => Boolean(x))
    const shares = nowIds.length ? await listAll(ctx, 'costShares', { assignment: { in: nowIds } }) : []
    const managerIds = [
      ...new Set([...employments.flatMap((e) => [e.manager, e.dottedLineManager]), ...assignments.flatMap((a) => [a.manager, a.dottedLineManager])].filter((m): m is string => Boolean(m))),
    ]
    const managers = new Map<string, string | null>()
    for (const id of managerIds) {
      const m = await ctx.db.collection('employees').get(id)
      managers.set(id, m ? nameOf(m) : null)
    }
    // OPEN-223: a person does not read their manager's record; the name comes from the directory everyone reads.
    const unread = managerIds.filter((id) => !managers.get(id))
    if (unread.length) for (const d of await listAll(ctx, 'directory', { employee: { in: unread.slice(0, 50) } })) if (d.employee) managers.set(d.employee, d.name)
    const [details] = await ctx.db.collection('personalDetails').list({ where: { employee: person.id }, limit: 1 })
    const named = (x: { team?: string | null; location?: string | null; manager?: string | null; dottedLineManager?: string | null }) => ({
      teamName: x.team ? (n.teams.get(x.team) ?? null) : null,
      locationName: x.location ? (n.locations.get(x.location) ?? null) : null,
      managerName: x.manager ? (managers.get(x.manager) ?? null) : null,
      dottedLineManagerName: x.dottedLineManager ? (managers.get(x.dottedLineManager) ?? null) : null,
    })
    const self = Boolean(person.account) && person.account === ctx.user.id
    const canNotes = scope.all || employments.some((e) => hrOf(scope, e, 'notes'))
    const [changes, notes] = await Promise.all([hr || self ? listAll(ctx, 'personalChanges', { employee: person.id }) : [], hr && canNotes ? listAll(ctx, 'notes', { employee: person.id }) : []])
    const canDelete = scope.all || employments.some((e) => hrOf(scope, e, 'deletion'))
    const payVisible = self || employments.some((e) => hrOf(scope, e, 'pay')) || (await someAsync(employments, (e) => managerSees(ctx, e)))
    const payChanges = payVisible && ids.length ? payChangesOf(await listAll(ctx, 'payEntries', { employment: { in: ids.slice(0, 50) } }), (id) => days.of(employments.find((e) => e.id === id) ?? {})) : []
    const running = currentOf(employments.filter((e) => e.state !== 'left'))
    const directory = await listAll(ctx, 'directory')
    const card = (d: Rec<'directory'>) => ({ id: d.employee ?? null, name: d.name, jobTitle: d.jobTitle ?? null, account: d.account ?? null })
    const reports = directory.filter((d) => d.manager === person.id && d.employee).map(card)
    const peers = running?.manager ? directory.filter((d) => d.manager === running.manager && d.employee && d.employee !== person.id).map(card) : []
    const place = running?.location ? await ctx.db.collection('locations').get(running.location) : null
    return {
      person: { ...person, name: nameOf(person) },
      hr,
      self,
      current: currentOf(employments)?.id ?? null,
      employments: [...employments]
        .sort((a, b) => b.startDate.localeCompare(a.startDate))
        .map((e) => ({
          ...e,
          ...named(e),
          legalEntityName: n.entities.get(e.legalEntity) ?? null,
          legalEntityCountry: n.countries.get(e.legalEntity) ?? null,
          assignments: assignments
            .filter((a) => a.employment === e.id)
            .sort((a, b) => b.validFrom.localeCompare(a.validFrom))
            .map((a) => ({ ...a, ...named(a) })),
          workingTimes: times.filter((w) => w.employment === e.id).sort((a, b) => b.validFrom.localeCompare(a.validFrom)),
          costShares: shares.filter((c) => c.assignment === inEffect(assignments.filter((a) => a.employment === e.id), days.of(e))?.id).map((c) => ({ code: c.code, share: c.share })),
          hr: hrOf(scope, e),
          exits: hrOf(scope, e, 'exits'),
          warnings: hrOf(scope, e) && e.state !== 'left' ? fixedTermWarnings(e, employments) : [],
        })),
      details: details ?? null,
      detailsVisible: privateRight || self,
      payVisible,
      payChanges,
      canDelete,
      canNotes: hr && canNotes,
      reports: reports.slice(0, 50),
      peers: peers.slice(0, 50),
      timeZone: place?.timeZone ?? null,
      changes: [...changes].sort((a, b) => b.validFrom.localeCompare(a.validFrom)),
      notes: [...notes].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))),
    }
  },
)

/** Base pay changes that took effect, for the timeline: the day, the change in percent where it compares, and the reason. */
function payChangesOf(entries: readonly Rec<'payEntries'>[], dayOf: (employment: string | null | undefined) => string): { date: string; percent: number | null; reason: string | null }[] {
  const out: { date: string; percent: number | null; reason: string | null }[] = []
  for (const id of new Set(entries.map((x) => x.employment))) {
    const day = dayOf(id)
    const mine = entries.filter((x) => x.employment === id).sort((a, b) => a.validFrom.localeCompare(b.validFrom))
    mine.forEach((x, i) => {
      if (i && x.validFrom <= day) out.push({ date: x.validFrom, percent: changePercent(mine[i - 1]!, x), reason: x.reason ?? null })
    })
  }
  return out
}

async function someAsync<T>(items: readonly T[], test: (item: T) => Promise<boolean>): Promise<boolean> {
  for (const item of items) if (await test(item)) return true
  return false
}

/** The statement items the changed keys belong to. */
function termItemsOf(keys: readonly string[], items: Readonly<Record<string, StatementItem>>): StatementItem[] {
  return [...new Set(keys.flatMap((k) => (items[k] ? [items[k]!] : [])))]
}
