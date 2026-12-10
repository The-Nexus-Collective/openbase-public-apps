import { f } from '@openbase/app-sdk'
import { defineImport, type ImportField, type ImportLookup, type ImportRow, type ImportTarget, type ImportWritten, type WrittenRecord } from '@openbase/app-sdk/import'
import app from '../openbase.app'
import { inEffect } from '../shared/dates'
import { RELATIONSHIPS, TEAM_KINDS, WEEKDAYS, WORKING_TIME_KINDS, WORK_MODES } from '../shared/hr'
import { COMPONENT_KINDS, MAX_PAYMENTS, MAX_PERCENT, MIN_PAYMENTS, MIN_PERCENT, PAY_INTERVALS, PAY_REASONS, RECURRENCES } from '../shared/pay'
import { FILE_PARTS, SYSTEM_CATEGORIES } from '../shared/documents'
import { customFieldOptions, type CustomField } from '@openbase/app-sdk'
import { IMPORT_LABELS as L } from '../shared/import-labels'
import { conflict, forbidden, hrOf, hrScope, invalid, isHr, listAll, meOf, notFound, trimmed, type Collections, type Ctx, type HrRight, type HrScope, type Place, type Rec } from './model'
import { assign, planHire, updateEmployment, updatePerson, writeHire, type HireInput } from './people'
import { deleteLocation, deleteTeam, saveCostCenter, saveJobTitle, saveLocation, saveTeam } from './org'
import { removeEverything } from './retention'
import { setWorkingTime } from './time'
import { removePayComponent, savePayComponent, setPay } from './pay'
import { addDocument, removeDocument } from './documents'
import { applyAssignments } from './sync'
import { dayOf, daysOf } from './zones'

type Target = ImportTarget<Collections>
type Lookup = ImportLookup<Collections>

/**
 * Who imports (ADR 0014 decision 13, Q12): holders of `hr` for the whole
 * company, HR teams with the import right for what they cover. Each row is
 * checked against the legal entity, location and team it lands in.
 */
export async function importScope(ctx: Ctx): Promise<HrScope> {
  const scope = await hrScope(ctx)
  if (!scope.all && !scope.teams.some((t) => t.imports)) throw forbidden('Only HR imports here: workspace admins, people with the HR role of HR Core, and HR teams with the import right')
  return scope
}

function requireImportOf(scope: HrScope, place: Place): void {
  if (!hrOf(scope, place, 'imports')) throw forbidden('Only HR with the import right for this legal entity, location and team imports this row')
}

const lower = (v: string) => v.trim().toLowerCase()

/** Records found by one of their text fields, compared without case: names of teams, locations and legal entities, codes. */
function byText<K extends keyof Collections & string>(name: K, fields: readonly string[]): Lookup['find'] {
  return async (values, ctx) => {
    const all = (await listAll(ctx, name)) as unknown as Record<string, unknown>[]
    const out = new Map<string, string>()
    for (const v of values) {
      const hit = all.find((r) => fields.some((k) => typeof r[k] === 'string' && lower(r[k] as string) === lower(v)))
      if (hit) out.set(v, hit.id as string)
    }
    return out
  }
}

/** People by work email or personnel number, up to 50 values a step. */
const findPeople: Lookup['find'] = async (values, ctx) => {
  const out = new Map<string, string>()
  const emails = values.filter((v) => v.includes('@'))
  if (emails.length) for (const p of await ctx.db.collection('employees').list({ where: { workEmail: { in: emails.map(lower) } }, limit: 50 })) for (const v of emails) if (lower(v) === p.workEmail) out.set(v, p.id)
  const numbers = values.filter((v) => !v.includes('@'))
  if (numbers.length) for (const e of await ctx.db.collection('employments').list({ where: { personnelNumber: { in: numbers.map((n) => n.trim()) } }, limit: 50 })) for (const v of numbers) if (v.trim() === e.personnelNumber && !out.has(v)) out.set(v, e.employee)
  return out
}

/** Creates a value the person ticked, when they may: HR of the whole company. For an HR team it stays missing, and its rows say so. */
const createAs = (make: (value: string, ctx: Ctx) => unknown): Lookup['create'] => async (value, ctx) => {
  if (await isHr(ctx)) await make(value, ctx)
}

const lookups = {
  legalEntity: { labels: L.legalEntity, find: byText('legalEntities', ['name']) },
  team: { labels: L.team, find: byText('teams', ['name', 'code']), create: createAs((name, ctx) => saveTeam({ name }, ctx)) },
  location: { labels: L.location, find: byText('locations', ['name']), create: createAs((name, ctx) => saveLocation({ name }, ctx)) },
  person: { labels: L.person, rows: true, find: findPeople },
  jobTitle: { labels: L.jobTitle, free: true, find: byText('jobTitles', ['name']), create: createAs((name, ctx) => saveJobTitle({ name }, ctx)) },
  costCenter: { labels: L.costCenter, free: true, find: byText('costCenters', ['code']), create: createAs((code, ctx) => saveCostCenter({ code }, ctx)) },
  template: { labels: L.template, find: byText('workingTimeTemplates', ['name']) },
} satisfies Record<string, Lookup>

const text = (labels: ImportField['labels'], max = 200, extra: Partial<ImportField> = {}): ImportField => ({ input: f.string({ maxLength: max }), labels, ...extra })
const date = (labels: ImportField['labels']): ImportField => ({ input: f.date(), labels })
const relationshipValues = Object.fromEntries(RELATIONSHIPS.map((r) => [r, L[`rel_${r}`]]))
const workModeValues = Object.fromEntries(WORK_MODES.map((m) => [m, L[`workMode_${m}`]]))

const personFields = {
  firstName: text(L.firstName, 100),
  lastName: text(L.lastName, 100),
  displayName: text(L.displayName),
  workEmail: text(L.workEmail, 320, { aliases: ['Email', 'E-Mail', 'Mail'] }),
  workPhone: text(L.workPhone, 40),
  personnelNumber: text(L.personnelNumber, 40, { aliases: ['Employee number', 'Employee ID', 'Personalnr', 'Pers.-Nr.'] }),
  legalEntity: text(L.legalEntity, 200, { lookup: 'legalEntity', hints: L.legalEntityHint, aliases: ['Company', 'Firma', 'Unternehmen'] }),
  relationship: { input: f.enum(RELATIONSHIPS), labels: L.relationship, values: relationshipValues },
  startDate: { ...date(L.startDate), aliases: ['Start date', 'Hire date', 'Eintrittsdatum'] },
  seniorityDate: date(L.seniorityDate),
  probationEndDate: date(L.probationEndDate),
  contractEndDate: date(L.contractEndDate),
  fixedTermWithReason: { input: f.boolean(), labels: L.fixedTermWithReason },
  team: text(L.team, 200, { lookup: 'team', aliases: ['Department', 'Abteilung'] }),
  manager: text(L.manager, 320, { lookup: 'person', hints: L.managerHint, aliases: ['Supervisor', 'Vorgesetzte', 'Vorgesetzter'] }),
  dottedLineManager: text(L.dottedLineManager, 320, { lookup: 'person', hints: L.managerHint }),
  location: text(L.location, 200, { lookup: 'location', aliases: ['Office', 'Büro'] }),
  workMode: { input: f.enum(WORK_MODES), labels: L.workMode, values: workModeValues },
  jobTitle: text(L.jobTitle, 200, { lookup: 'jobTitle', aliases: ['Position', 'Role'] }),
  costCenter: text(L.costCenter, 40, { lookup: 'costCenter' }),
  template: text(L.template, 200, { lookup: 'template', hints: L.templateHint }),
  jobDescription: { input: f.text({ maxLength: 4000 }), labels: L.jobDescription },
  collectiveAgreement: text(L.collectiveAgreement),
} satisfies Record<string, ImportField>

const str = (v: unknown) => (typeof v === 'string' ? v : undefined)

/** The legal entity a row names, else the only one there is; null when the workspace has several and the row names none. */
const entities = new WeakMap<ImportRow, Promise<string | null>>()

function entityOf(ctx: Ctx, row: ImportRow): Promise<string | null> {
  if (row.refs.legalEntity) return Promise.resolve(row.refs.legalEntity)
  let entity = entities.get(row)
  if (!entity) {
    entity = ctx.db.collection('legalEntities').list({ limit: 2 }).then((all) => (all.length === 1 ? all[0]!.id : null))
    entities.set(row, entity)
  }
  return entity
}

type Match = { person: Rec<'employees'>; employment: Rec<'employments'> | null }

/** The person a row means (decided 6): by work email, else by personnel number within the legal entity. */
async function matchPerson(ctx: Ctx, row: ImportRow): Promise<Match | null> {
  const email = str(row.values.workEmail)
  const number = trimmed(str(row.values.personnelNumber))
  const entity = await entityOf(ctx, row)
  let person: Rec<'employees'> | null = null
  if (email) [person = null] = await ctx.db.collection('employees').list({ where: { workEmail: lower(email) }, limit: 1 })
  if (!person && number && entity) {
    const [e] = await ctx.db.collection('employments').list({ where: { legalEntity: entity, personnelNumber: number }, limit: 1 })
    if (e) person = await ctx.db.collection('employees').get(e.employee)
  }
  if (!person) return null
  const employments = (await listAll(ctx, 'employments', { employee: person.id })).filter((e) => e.state !== 'left')
  const employment = employments.find((e) => (entity ? e.legalEntity === entity : true) && (!number || e.personnelNumber === number)) ?? employments.sort((a, b) => b.startDate.localeCompare(a.startDate))[0] ?? null
  return { person, employment }
}

/** The input of `hire` a row gives; values another row or a ticked value plans are left out for the dry run. */
async function hireInputOf(ctx: Ctx, row: ImportRow): Promise<HireInput> {
  const v = row.values
  const ref = (k: string) => (row.planned.includes(k) ? undefined : row.refs[k])
  const freeText = (k: string) => (row.planned.includes(k) ? undefined : row.texts[k])
  const input: HireInput = {
    firstName: str(v.firstName),
    lastName: str(v.lastName),
    displayName: str(v.displayName),
    workEmail: str(v.workEmail),
    workPhone: str(v.workPhone),
    personnelNumber: str(v.personnelNumber),
    legalEntity: (await entityOf(ctx, row)) ?? undefined,
    relationship: v.relationship as HireInput['relationship'],
    startDate: str(v.startDate)!,
    seniorityDate: str(v.seniorityDate),
    probationEndDate: str(v.probationEndDate),
    contractEndDate: str(v.contractEndDate),
    fixedTermWithReason: typeof v.fixedTermWithReason === 'boolean' ? v.fixedTermWithReason : undefined,
    team: ref('team'),
    manager: ref('manager'),
    dottedLineManager: ref('dottedLineManager'),
    location: ref('location'),
    workMode: v.workMode as HireInput['workMode'],
    jobTitle: freeText('jobTitle'),
    costCenter: freeText('costCenter'),
    template: ref('template'),
    jobDescription: str(v.jobDescription),
    collectiveAgreement: str(v.collectiveAgreement),
  }
  return Object.fromEntries(Object.entries(input).filter(([, x]) => x !== undefined)) as HireInput
}

function needsForNew(row: ImportRow): void {
  const missing = (['firstName', 'lastName', 'startDate'] as const).filter((k) => row.values[k] === undefined)
  if (!row.values.workEmail && !row.values.personnelNumber) throw invalid('A new person needs a work email or a personnel number, so a later import finds them again', ['workEmail or personnelNumber: required for someone new'])
  if (missing.length) throw invalid('A new person needs a first name, a last name and a start', missing.map((k) => `${k}: required for someone new`))
}

const placeOfRow = (e: Pick<Rec<'employments'>, 'legalEntity' | 'location' | 'team' | 'relationship'>): Place => ({ legalEntity: e.legalEntity, location: e.location ?? null, team: e.team ?? null, relationship: e.relationship ?? null })

/** Whether a personnel number is taken in a legal entity by someone else. */
async function numberTaken(ctx: Ctx, entity: string, number: string | null | undefined, except?: string): Promise<boolean> {
  if (!number) return false
  const [other] = await ctx.db.collection('employments').list({ where: { legalEntity: entity, personnelNumber: number.trim() }, limit: 1 })
  return Boolean(other && other.employee !== except)
}

const PERSON_KEYS = ['firstName', 'lastName', 'displayName', 'workPhone'] as const
const EMPLOYMENT_KEYS = ['seniorityDate', 'probationEndDate', 'contractEndDate', 'fixedTermWithReason', 'jobDescription', 'collectiveAgreement'] as const
const ORG_KEYS = ['team', 'manager', 'dottedLineManager', 'location', 'workMode', 'jobTitle', 'costCenter'] as const

/** What an update row changes, by the field: values that differ from the record's. */
function changesOf(row: ImportRow, m: Match) {
  const differs = (a: unknown, b: unknown) => (a ?? null) !== (b ?? null) && !(typeof a === 'string' && typeof b === 'string' && a.trim() === b.trim())
  const person: Record<string, unknown> = {}
  const before: Record<string, unknown> = {}
  for (const k of PERSON_KEYS) if (row.values[k] !== undefined && differs(row.values[k], m.person[k])) ((person[k] = row.values[k]), (before[k] = m.person[k] ?? null))
  const email = str(row.values.workEmail)
  if (email && lower(email) !== (m.person.workEmail ?? '')) ((person.workEmail = email), (before.workEmail = m.person.workEmail ?? null))
  const employment: Record<string, unknown> = {}
  const org: Record<string, unknown> = {}
  const e = m.employment
  if (e) {
    for (const k of EMPLOYMENT_KEYS) if (row.values[k] !== undefined && differs(row.values[k], e[k])) ((employment[k] = row.values[k]), (before[k] = e[k] ?? null))
    const number = trimmed(str(row.values.personnelNumber))
    if (number && number !== e.personnelNumber) ((employment.personnelNumber = number), (before.personnelNumber = e.personnelNumber ?? null))
    for (const k of ORG_KEYS) {
      const value = k === 'workMode' ? row.values.workMode : k === 'jobTitle' || k === 'costCenter' ? row.texts[k] : row.refs[k]
      if (value !== undefined && differs(value, e[k])) ((org[k] = value), (before[k] = e[k] ?? null))
    }
  }
  return { person, employment, org, before }
}

const record = async (ctx: Ctx, collection: 'employees' | 'employments' | 'teams' | 'locations', id: string): Promise<WrittenRecord> => {
  const r = (await ctx.db.collection(collection).get(id)) as { version: number } | null
  return { collection, id, version: r?.version ?? 1 }
}

/**
 * HR Core's own reverse (ADR 0014 decision 10): `removeHire` refuses
 * employments that started, and every imported employee's did. It deletes
 * the person a row created, with what HR Core keeps about them, for HR of the
 * person with the deletion right.
 */
async function removeImportedPerson(records: readonly WrittenRecord[], ctx: Ctx): Promise<void> {
  const person = records.find((r) => r.collection === 'employees')
  if (!person) return
  const scope = await hrScope(ctx)
  const employments = await listAll(ctx, 'employments', { employee: person.id })
  if (!scope.all && !employments.every((e) => hrOf(scope, e, 'deletion'))) throw forbidden('Only HR with the deletion right undoes an import of people')
  await removeEverything(ctx, person.id, employments)
}

export const people: Target = {
  labels: L.people,
  fields: personFields,
  lookups,
  needs: [['workEmail', 'personnelNumber']],
  key: (v) => (typeof v.workEmail === 'string' ? lower(v.workEmail) : null),
  allowed: async (ctx) => void (await importScope(ctx as Ctx)),
  async check(row, c) {
    const ctx = c as Ctx
    const scope = await importScope(ctx)
    const m = await matchPerson(ctx, row)
    if (m) {
      if (m.employment) requireImportOf(scope, placeOfRow(m.employment))
      else if (!scope.all) throw forbidden('Only HR of the whole company changes someone without a running employment')
      if (row.existing === 'skip') return 'skip'
      const { person, employment } = changesOf(row, m)
      if (person.workEmail) {
        const [other] = await ctx.db.collection('employees').list({ where: { workEmail: lower(String(person.workEmail)) }, limit: 1 })
        if (other && other.id !== m.person.id) throw conflict(`This work email already belongs to ${other.firstName} ${other.lastName}`)
      }
      if (employment.personnelNumber && m.employment && (await numberTaken(ctx, m.employment.legalEntity, String(employment.personnelNumber), m.person.id))) throw conflict(`The personnel number ${employment.personnelNumber} is taken in this legal entity`)
      return 'update'
    }
    needsForNew(row)
    const input = await hireInputOf(ctx, row)
    if (!input.legalEntity && !row.refs.legalEntity && row.values.personnelNumber && (await ctx.db.collection('legalEntities').count()) > 1) throw invalid('Name the legal entity: the personnel number counts within one', ['legalEntity: required with a personnel number when there are several'])
    const plan = await planHire(ctx, input, { emailFree: true })
    requireImportOf(scope, { legalEntity: plan.legalEntity.id, location: plan.location?.id ?? null, team: plan.team?.id ?? null, relationship: plan.employment.relationship })
    if (await numberTaken(ctx, plan.legalEntity.id, input.personnelNumber)) throw conflict(`The personnel number ${input.personnelNumber} is taken in ${plan.legalEntity.name}`)
    if (row.planned.some((k) => k === 'team' || k === 'location') && !scope.all) throw forbidden('Only HR of the whole company creates teams and locations; create them first, or leave the column out')
    return 'create'
  },
  async write(row, c): Promise<ImportWritten> {
    const ctx = c as Ctx
    const scope = await importScope(ctx)
    const m = await matchPerson(ctx, row)
    if (!m) {
      needsForNew(row)
      const input = await hireInputOf(ctx, row)
      // People who already sign in with their work email are linked; only workspace admins may match addresses, and nobody is invited (decided 7).
      if (input.workEmail && (await meOf(ctx)).isAdmin) {
        const [hit] = await ctx.people.byEmail([lower(input.workEmail)]).catch(() => [])
        if (hit && !(await ctx.db.collection('employees').count({ account: hit.person.id }))) input.account = hit.person.id
      }
      const plan = await planHire(ctx, input, { emailFree: true })
      requireImportOf(scope, { legalEntity: plan.legalEntity.id, location: plan.location?.id ?? null, team: plan.team?.id ?? null, relationship: plan.employment.relationship })
      const made = await writeHire(ctx, input, plan)
      return { status: 'created', records: [await record(ctx, 'employees', made.employee), await record(ctx, 'employments', made.id)] }
    }
    if (m.employment) requireImportOf(scope, placeOfRow(m.employment))
    else if (!scope.all) throw forbidden('Only HR of the whole company changes someone without a running employment')
    // A matched row names its person too, so "Invite these people" after the run finds them; undo removes only created rows.
    const matched = { collection: 'employees', id: m.person.id, version: m.person.version }
    if (row.existing === 'skip') return { status: 'skipped', records: [matched] }
    const { person, employment, org, before } = changesOf(row, m)
    if (!Object.keys(person).length && !Object.keys(employment).length && !Object.keys(org).length) return { status: 'skipped', records: [matched] }
    if (Object.keys(person).length) await updatePerson({ employee: m.person.id, ...person } as Parameters<typeof updatePerson>[0], ctx)
    if (m.employment && Object.keys(employment).length) await updateEmployment({ employment: m.employment.id, ...employment } as Parameters<typeof updateEmployment>[0], ctx)
    let message: string | undefined
    if (m.employment && Object.keys(org).length) {
      // The file says how things are now: the entry in effect today is corrected; history comes with dated rows of their own.
      const current = inEffect(await listAll(ctx, 'orgAssignments', { employment: m.employment.id }), await dayOf(ctx, m.employment))
      const result = (await assign({ employment: m.employment.id, validFrom: current?.validFrom ?? m.employment.startDate, ...org } as Parameters<typeof assign>[0], ctx)) as { proposal?: unknown }
      if (result && 'proposal' in result && result.proposal) message = 'The org change waits for approval, as the legal entity asks'
    }
    return { status: 'updated', records: [matched], before, ...(message ? { message } : {}) }
  },
  reverse: (records, ctx) => removeImportedPerson(records, ctx as Ctx),
}

const teamFields = {
  name: text(L.name, 200),
  code: text(L.code, 20),
  kind: { input: f.enum(TEAM_KINDS), labels: L.kind, values: { department: L.teamKind_department, team: L.teamKind_team } },
  parent: text(L.parent, 200, { lookup: 'team' }),
  lead: text(L.lead, 320, { lookup: 'person', hints: L.managerHint }),
  coLead: text(L.coLead, 320, { lookup: 'person', hints: L.managerHint }),
  deputyLead: text(L.deputyLead, 320, { lookup: 'person', hints: L.managerHint }),
  description: { input: f.text({ maxLength: 1000 }), labels: L.description },
  costCenter: text(L.costCenter, 40),
} satisfies Record<string, ImportField>

async function matchTeam(ctx: Ctx, row: ImportRow): Promise<Rec<'teams'> | null> {
  const all = await listAll(ctx, 'teams')
  const code = str(row.values.code)
  const name = str(row.values.name)
  return (code && all.find((t) => t.code && lower(t.code) === lower(code))) || (name && all.find((t) => lower(t.name) === lower(name))) || null
}

function teamInput(row: ImportRow, existing: Rec<'teams'> | null) {
  const ref = (k: string) => (row.planned.includes(k) ? undefined : row.refs[k])
  const input: Record<string, unknown> = { ...(existing ? { team: existing.id } : {}), name: row.values.name, code: row.values.code, kind: row.values.kind, parent: ref('parent'), lead: ref('lead'), coLead: ref('coLead'), deputyLead: ref('deputyLead'), description: row.values.description, costCenter: row.values.costCenter }
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) as Parameters<typeof saveTeam>[0]
}

export const teams: Target = {
  labels: L.teams,
  fields: teamFields,
  lookups: { team: { labels: L.team, rows: true, find: byText('teams', ['name', 'code']) }, person: lookups.person },
  needs: [['name']],
  key: (v) => (typeof v.name === 'string' ? lower(v.name) : null),
  allowed: async (ctx) => void (await importScope(ctx as Ctx)),
  async check(row, c) {
    const ctx = c as Ctx
    if (!(await isHr(ctx))) throw forbidden('Only HR of the whole company imports teams')
    const had = await matchTeam(ctx, row)
    if (had) return row.existing === 'skip' ? 'skip' : 'update'
    if (!str(row.values.name)) throw invalid('A team needs a name', ['name: required'])
    return 'create'
  },
  async write(row, c) {
    const ctx = c as Ctx
    const had = await matchTeam(ctx, row)
    if (had && row.existing === 'skip') return { status: 'skipped' }
    const saved = (await saveTeam(teamInput(row, had), ctx)) as Rec<'teams'>
    return had ? { status: 'updated', before: { name: had.name, code: had.code ?? null, parent: had.parent ?? null } } : { status: 'created', records: [await record(ctx, 'teams', saved.id)] }
  },
  async reverse(records, c) {
    for (const r of records) await deleteTeam({ team: r.id }, c as Ctx)
  },
}

const locationFields = {
  name: text(L.name, 200),
  street: text(L.street, 200),
  postalCode: text(L.postalCode, 20),
  city: text(L.city, 100),
  country: text(L.country, 2),
  legalEntity: text(L.legalEntity, 200, { lookup: 'legalEntity', hints: L.legalEntityHint }),
  holidayCalendar: text(L.holidayCalendar, 10),
  timeZone: text(L.timeZone, 60),
  fullTimeHours: { input: f.number({ min: 1, max: 80 }), labels: L.fullTimeHours },
} satisfies Record<string, ImportField>

async function matchLocation(ctx: Ctx, row: ImportRow): Promise<Rec<'locations'> | null> {
  const name = str(row.values.name)
  return (name && (await listAll(ctx, 'locations')).find((l) => lower(l.name) === lower(name))) || null
}

export const locations: Target = {
  labels: L.locations,
  fields: locationFields,
  lookups: { legalEntity: lookups.legalEntity },
  needs: [['name']],
  key: (v) => (typeof v.name === 'string' ? lower(v.name) : null),
  allowed: async (ctx) => void (await importScope(ctx as Ctx)),
  async check(row, c) {
    const ctx = c as Ctx
    if (!(await isHr(ctx))) throw forbidden('Only HR of the whole company imports locations')
    const had = await matchLocation(ctx, row)
    if (had) return row.existing === 'skip' ? 'skip' : 'update'
    if (!str(row.values.name)) throw invalid('A location needs a name', ['name: required'])
    return 'create'
  },
  async write(row, c) {
    const ctx = c as Ctx
    const had = await matchLocation(ctx, row)
    if (had && row.existing === 'skip') return { status: 'skipped' }
    const v = row.values
    const input = Object.fromEntries(
      Object.entries({ ...(had ? { location: had.id } : {}), name: v.name, street: v.street, postalCode: v.postalCode, city: v.city, country: typeof v.country === 'string' ? v.country.toUpperCase() : undefined, legalEntity: row.refs.legalEntity, holidayCalendar: v.holidayCalendar, timeZone: v.timeZone, fullTimeHours: v.fullTimeHours }).filter(([, x]) => x !== undefined),
    ) as Parameters<typeof saveLocation>[0]
    const saved = (await saveLocation(input, ctx)) as Rec<'locations'>
    return had ? { status: 'updated', before: { street: had.street ?? null, city: had.city ?? null } } : { status: 'created', records: [await record(ctx, 'locations', saved.id)] }
  },
  async reverse(records, c) {
    for (const r of records) await deleteLocation({ location: r.id }, c as Ctx)
  },
}


/**
 * Columns of the fields the workspace added to people and employments (ADR
 * 0043), keyed `$key` and `employment.$key`. Person, people and file fields
 * name records a file cannot, so they are left out.
 */
async function customFields(ctx: Ctx): Promise<Record<string, ImportField>> {
  const [person, employment] = await Promise.all([ctx.customFields.list('employees').catch(() => [] as CustomField[]), ctx.customFields.list('employments').catch(() => [] as CustomField[])])
  const out: Record<string, ImportField> = {}
  const add = (prefix: string, c: CustomField) => {
    const labels = { en: c.label, ...(c.labels ?? {}) }
    const options = customFieldOptions(c).filter((o) => !o.archived)
    const values = Object.fromEntries(options.map((o) => [o.value, { en: o.label, ...(o.labels ?? {}) }]))
    const input =
      c.type === 'string' ? f.string({ maxLength: c.maxLength ?? 1000 })
      : c.type === 'text' ? f.text({ maxLength: c.maxLength ?? 50_000 })
      : c.type === 'url' ? f.string({ format: 'url' })
      : c.type === 'number' ? f.number({ ...(c.min !== undefined ? { min: c.min } : {}), ...(c.max !== undefined ? { max: c.max } : {}) })
      : c.type === 'boolean' ? f.boolean()
      : c.type === 'date' ? f.date()
      : c.type === 'datetime' ? f.datetime()
      : c.type === 'money' ? f.money(c.currency ? { currency: c.currency } : {})
      : c.type === 'enum' && options.length ? (c.multiple ? f.enums(options.map((o) => o.value) as [string, ...string[]]) : f.enum(options.map((o) => o.value) as [string, ...string[]]))
      : null
    if (input) out[`${prefix}$${c.key}`] = { input, labels, ...(Object.keys(values).length ? { values } : {}) }
  }
  for (const c of person) if (!c.archived) add('', c)
  for (const c of employment) if (!c.archived) add('employment.', c)
  return out
}

/** The values a row gives for fields the workspace added, by collection, and what they were before. */
function customOf(row: ImportRow, person: Record<string, unknown> | null, employment: Record<string, unknown> | null) {
  const patch: { employees: Record<string, unknown>; employments: Record<string, unknown> } = { employees: {}, employments: {} }
  const before: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row.values)) {
    if (v === undefined) continue
    const [collection, key, rec] = k.startsWith('employment.$') ? (['employments', k.slice('employment.'.length), employment] as const) : k.startsWith('$') ? (['employees', k, person] as const) : [null, null, null]
    if (!collection || JSON.stringify(rec?.[key] ?? null) === JSON.stringify(v)) continue
    patch[collection][key] = v
    if (rec) before[k] = rec[key] ?? null
  }
  return { patch, before }
}

async function writeCustom(ctx: Ctx, patch: ReturnType<typeof customOf>['patch'], person: string, employment: string | null): Promise<void> {
  if (Object.keys(patch.employees).length) await ctx.db.collection('employees').update(person, patch.employees as never)
  if (employment && Object.keys(patch.employments).length) await ctx.db.collection('employments').update(employment, patch.employments as never)
}

{
  // People take the fields the workspace added as columns of their own.
  const base = people.write.bind(people)
  people.fields = async (ctx) => ({ ...personFields, ...(await customFields(ctx as Ctx)) })
  people.write = async (row, c) => {
    const ctx = c as Ctx
    const done = await base(row, ctx)
    if (done.status === 'skipped' && row.existing === 'skip') return done
    const m = await matchPerson(ctx, row)
    if (!m) return done
    const { patch, before } = customOf(row, m.person as unknown as Record<string, unknown>, (m.employment as unknown as Record<string, unknown>) ?? null)
    if (!Object.keys(patch.employees).length && !Object.keys(patch.employments).length) return done
    await writeCustom(ctx, patch, m.person.id, m.employment?.id ?? null)
    if (done.status === 'created') return { ...done, records: await Promise.all((done.records ?? []).map((r) => record(ctx, r.collection as 'employees' | 'employments', r.id))) }
    return { ...done, status: 'updated', before: { ...(done.before ?? {}), ...before } }
  }
}

/** The columns that name whose entry a row is: work email, else personnel number with the legal entity. */
const whoFields = {
  workEmail: { ...personFields.workEmail, hints: L.personHint },
  personnelNumber: personFields.personnelNumber,
  legalEntity: personFields.legalEntity,
} satisfies Record<string, ImportField>

/** The employment a dated row is about: of the person it names, with its legal entity, running on its date. */
async function employmentOfRow(ctx: Ctx, row: ImportRow): Promise<Rec<'employments'>> {
  const m = await matchPerson(ctx, row)
  if (!m) throw invalid('Nobody in HR Core has this work email or personnel number; import the people first', ['workEmail or personnelNumber: someone HR Core knows'])
  const day = str(row.values.validFrom) ?? str(row.values.date)
  const entity = row.refs.legalEntity
  const all = (await listAll(ctx, 'employments', { employee: m.person.id })).filter((e) => !entity || e.legalEntity === entity)
  const fits = all.filter((e) => !day || (e.startDate <= day && (!e.exitDate || e.exitDate >= day)))
  const e = [...(fits.length ? fits : all)].sort((a, b) => b.startDate.localeCompare(a.startDate))[0]
  if (!e) throw invalid('This person has no employment with that legal entity', ['legalEntity: one the person is employed by'])
  return e
}

type Dated = 'orgAssignments' | 'workingTimes' | 'payEntries'

/** Earlier values of an entry, as the report lists them after an update. */
const pick = (r: Record<string, unknown>, keys: readonly string[]) => Object.fromEntries(keys.filter((k) => k in r).map((k) => [k, r[k] ?? null]))

/**
 * A target of dated entries in the past or ahead ("valid since"): one row per
 * entry, matched by employment and `validFrom`. A row on a day that has an
 * entry corrects it (as the action does for a day today or before); a new
 * day adds one.
 */
function dated(opts: {
  labels: ImportField['labels']
  collection: Dated
  fields: Record<string, ImportField>
  lookups?: Target['lookups']
  right?: HrRight
  rightMessage?: string
  keys: readonly string[]
  checkRow?: (row: ImportRow, e: Rec<'employments'>, ctx: Ctx) => Promise<void>
  write: (row: ImportRow, e: Rec<'employments'>, ctx: Ctx) => Promise<{ proposal?: unknown } | unknown>
}): Target {
  const prepare = async (row: ImportRow, ctx: Ctx) => {
    const scope = await importScope(ctx)
    const e = await employmentOfRow(ctx, row)
    requireImportOf(scope, placeOfRow(e))
    if (opts.right && !hrOf(scope, e, opts.right)) throw forbidden(opts.rightMessage ?? 'This row needs a right the HR team does not have')
    const day = str(row.values.validFrom)!
    if (day < e.startDate || (e.exitDate && day > e.exitDate)) throw invalid('The date lies outside the employment', [`validFrom: between ${e.startDate} and ${e.exitDate ?? 'its end'}`])
    const [had] = (await ctx.db.collection(opts.collection).list({ where: { employment: e.id, validFrom: day }, limit: 1 })) as unknown as (Record<string, unknown> & { id: string })[]
    if (had && day > (await dayOf(ctx, e))) throw conflict(`A change is already planned for ${day}: cancel it first, or change it from another day`)
    return { e, had: had ?? null, day }
  }
  return {
    labels: opts.labels,
    fields: { ...whoFields, validFrom: { input: f.date({ required: true }), labels: L.validFrom, aliases: ['Valid from', 'Valid since', 'Gültig ab', 'Gültig seit', 'From', 'Ab'] }, ...opts.fields },
    lookups: { legalEntity: lookups.legalEntity, ...(opts.lookups ?? {}) },
    needs: [['workEmail', 'personnelNumber'], ['validFrom']],
    allowed: async (ctx) => void (await importScope(ctx as Ctx)),
    async check(row, c) {
      const ctx = c as Ctx
      if (!row.values.validFrom) throw invalid('Each row needs the date it is valid from', ['validFrom: required'])
      const { e, had } = await prepare(row, ctx)
      await opts.checkRow?.(row, e, ctx)
      if (row.planned.some((k) => k === 'team' || k === 'location') && !(await isHr(ctx))) throw forbidden('Only HR of the whole company creates teams and locations; create them first, or leave the column out')
      return had ? (row.existing === 'skip' ? 'skip' : 'update') : 'create'
    },
    async write(row, c): Promise<ImportWritten> {
      const ctx = c as Ctx
      if (!row.values.validFrom) throw invalid('Each row needs the date it is valid from', ['validFrom: required'])
      const { e, had, day } = await prepare(row, ctx)
      if (had && row.existing === 'skip') return { status: 'skipped' }
      const result = await opts.write(row, e, ctx)
      if (result && typeof result === 'object' && 'proposal' in result && (result as { proposal?: unknown }).proposal) return { status: 'skipped', message: 'Sent for approval, as the legal entity asks; it takes effect once approved' }
      if (had) return { status: 'updated', before: pick(had, opts.keys) }
      const [made] = (await ctx.db.collection(opts.collection).list({ where: { employment: e.id, validFrom: day }, limit: 1 })) as unknown as { id: string; version: number }[]
      return { status: 'created', records: made ? [{ collection: opts.collection, id: made.id, version: made.version }] : [] }
    },
    reverse: (records, c) => removeImportedEntries(records, c as Ctx),
  }
}

/**
 * Undo of dated entries an import created (ADR 0014 decision 10), also of
 * days that have come, which `removeAssignment`, `removeWorkingTime` and
 * `removePay` refuse: the entry before runs on, and the employment shows what
 * is valid today again. HR of the person with the deletion right, and for pay
 * the pay right.
 */
async function removeImportedEntries(records: readonly WrittenRecord[], ctx: Ctx): Promise<void> {
  const scope = await hrScope(ctx)
  for (const r of records) {
    if (r.collection === 'personnelDocuments') {
      await removeDocument({ document: r.id }, ctx)
      continue
    }
    if (r.collection === 'payComponents') {
      const part = await ctx.db.collection('payComponents').get(r.id)
      const e = part?.employment ? await ctx.db.collection('employments').get(part.employment) : null
      if (!part || !e) continue
      if (!hrOf(scope, e, 'deletion') || !hrOf(scope, e, 'pay')) throw forbidden('Only HR with the deletion and the pay right undoes pay components')
      await removePayComponent({ component: part.id }, ctx)
      continue
    }
    const collection = r.collection as Dated
    const entry = (await ctx.db.collection(collection).get(r.id)) as (Record<string, unknown> & { id: string; version: number; employment: string; validFrom: string; validTo?: string | null }) | null
    if (!entry) continue
    const e = await ctx.db.collection('employments').get(entry.employment)
    if (!e) throw notFound('Employment')
    if (!hrOf(scope, e, 'deletion') || (collection === 'payEntries' && !hrOf(scope, e, 'pay'))) throw forbidden('Only HR with the deletion right (and for pay the pay right) undoes these entries')
    const entries = (await listAll(ctx, collection, { employment: e.id })) as unknown as { id: string; version: number; validFrom: string }[]
    const before = entries.filter((x) => x.validFrom < entry.validFrom).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0]
    if (collection === 'orgAssignments') for (const s of await listAll(ctx, 'costShares', { assignment: entry.id })) await ctx.db.collection('costShares').delete(s.id)
    if (collection === 'workingTimes') for (const w of await listAll(ctx, 'workingTimeWeeks', { workingTime: entry.id })) await ctx.db.collection('workingTimeWeeks').delete(w.id)
    const fresh = (await ctx.db.collection(collection).get(entry.id)) as { version: number } | null
    await ctx.db.atomic({
      operations: [
        ...(before ? [{ op: 'update' as const, collection, id: before.id, patch: { validTo: entry.validTo ?? null }, expectedVersion: before.version }] : []),
        { op: 'delete' as const, collection, id: entry.id, expectedVersion: fresh?.version ?? entry.version },
      ],
    })
    if (collection === 'orgAssignments') {
      const now = await ctx.db.collection('employments').get(e.id)
      if (now) await applyAssignments(ctx, [now], await daysOf(ctx))
    }
  }
}

const ORG_FIELDS = ['team', 'manager', 'dottedLineManager', 'location', 'workMode', 'jobTitle', 'costCenter'] as const

export const orgHistory = dated({
  labels: L.orgChanges,
  collection: 'orgAssignments',
  fields: Object.fromEntries(ORG_FIELDS.map((k) => [k, personFields[k]])),
  lookups: { team: lookups.team, location: lookups.location, person: lookups.person, jobTitle: lookups.jobTitle, costCenter: lookups.costCenter },
  keys: ORG_FIELDS,
  async write(row, e, ctx) {
    const values = Object.fromEntries(
      ORG_FIELDS.flatMap((k) => {
        const v = k === 'workMode' ? row.values.workMode : k === 'jobTitle' || k === 'costCenter' ? row.texts[k] : row.refs[k]
        return v === undefined ? [] : [[k, v]]
      }),
    )
    return assign({ employment: e.id, validFrom: str(row.values.validFrom)!, ...values } as Parameters<typeof assign>[0], ctx)
  },
})

const HOURS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const

export const workingTime = dated({
  labels: L.workingTime,
  collection: 'workingTimes',
  fields: {
    template: personFields.template,
    kind: { input: f.enum(WORKING_TIME_KINDS), labels: L.kind, values: Object.fromEntries(WORKING_TIME_KINDS.map((k) => [k, L[`kind_${k}`]])) },
    ...Object.fromEntries(WEEKDAYS.map((d, i) => [d, { input: f.number({ min: 0, max: 24 }), labels: L[HOURS[i]!] } satisfies ImportField])),
    leaveEntitlement: { input: f.number({ min: 0, max: 366 }), labels: L.leaveEntitlement },
  },
  lookups: { template: lookups.template },
  keys: ['template', 'kind', ...WEEKDAYS, 'leaveEntitlement', 'weeklyHours'],
  async checkRow(row) {
    if (!row.refs.template && !WEEKDAYS.some((d) => row.values[d] !== undefined)) throw invalid('Give the hours of the weekdays or a working-time template', ['hoursMon … hoursSun or template'])
  },
  async write(row, e, ctx) {
    const input = Object.fromEntries(
      Object.entries({ employment: e.id, validFrom: row.values.validFrom, template: row.refs.template, kind: row.values.kind, leaveEntitlement: row.values.leaveEntitlement, ...Object.fromEntries(WEEKDAYS.map((d) => [d, row.values[d]])) }).filter(([, v]) => v !== undefined),
    )
    return setWorkingTime(input as Parameters<typeof setWorkingTime>[0], ctx)
  },
})

export const pay = dated({
  labels: L.pay_base,
  collection: 'payEntries',
  right: 'pay',
  rightMessage: 'Pay rows need the pay right for this person',
  fields: {
    amount: { input: f.money({ required: true }), labels: L.pay_amount, aliases: ['Salary', 'Gehalt', 'Amount', 'Betrag'] },
    interval: { input: f.enum(PAY_INTERVALS), labels: L.payInterval, values: { month: L.pay_interval_month, year: L.pay_interval_year, hour: L.pay_interval_hour } },
    paymentsPerYear: { input: f.number({ min: MIN_PAYMENTS, max: MAX_PAYMENTS, integer: true }), labels: L.pay_paymentsPerYear },
    reason: { input: f.enum(PAY_REASONS), labels: L.pay_reason, values: Object.fromEntries(PAY_REASONS.map((r) => [r, L[`pay_reason_${r}`]])) },
    note: { input: f.text({ maxLength: 1000 }), labels: L.pay_note },
  },
  keys: ['amount', 'interval', 'paymentsPerYear', 'reason'],
  async checkRow(row) {
    if (!row.values.amount) throw invalid('Each pay row needs the amount', ['amount: e.g. 4.250,00 EUR'])
  },
  async write(row, e, ctx) {
    const v = row.values
    return setPay(Object.fromEntries(Object.entries({ employment: e.id, validFrom: v.validFrom, amount: v.amount, interval: v.interval ?? 'month', paymentsPerYear: v.paymentsPerYear, reason: v.reason, note: v.note }).filter(([, x]) => x !== undefined)) as Parameters<typeof setPay>[0], ctx)
  },
})

/** A component of an employment that a row names: the same kind and name, from the same day. */
async function componentOfRow(ctx: Ctx, row: ImportRow, e: Rec<'employments'>): Promise<Rec<'payComponents'> | null> {
  const name = lower(str(row.values.name) ?? '')
  const parts = await listAll(ctx, 'payComponents', { employment: e.id, validFrom: str(row.values.validFrom)! })
  return parts.find((c) => c.kind === row.values.kind && lower(c.name ?? '') === name) ?? null
}

/**
 * Pay components (allowances, benefits in kind, company cars, bonuses and
 * one-time payments, OPEN-200): one row per component, as a fixed amount or
 * a percent of base pay, through `savePayComponent`, so its checks apply. A
 * row with the kind, name and day of a component the employment has changes
 * that one. HR of the person with the pay right.
 */
export const payComponents: Target = {
  labels: L.pay_components,
  fields: {
    ...whoFields,
    kind: { input: f.enum(COMPONENT_KINDS, { required: true }), labels: L.pay_kind, values: Object.fromEntries(COMPONENT_KINDS.map((k) => [k, L[`pay_kind_${k}`]])) },
    name: text(L.pay_componentName, 100),
    amount: { input: f.money(), labels: L.pay_amount, aliases: ['Amount', 'Betrag', 'Kwota'] },
    percent: { input: f.number({ min: MIN_PERCENT, max: MAX_PERCENT }), labels: L.pay_percent, aliases: ['Percent', 'Prozent', 'Procent', '%'] },
    recurrence: { input: f.enum(RECURRENCES), labels: L.pay_recurrence, values: Object.fromEntries(RECURRENCES.map((r) => [r, L[`pay_recurrence_${r}`]])) },
    validFrom: { input: f.date({ required: true }), labels: L.validFrom, aliases: ['Valid from', 'Gültig ab', 'Paid on', 'Ausgezahlt am', 'From', 'Ab'] },
    validTo: { input: f.date(), labels: L.pay_until },
    note: { input: f.text({ maxLength: 1000 }), labels: L.pay_note },
  },
  lookups: { legalEntity: lookups.legalEntity },
  needs: [['workEmail', 'personnelNumber'], ['kind'], ['validFrom'], ['amount', 'percent']],
  allowed: async (ctx) => void (await importScope(ctx as Ctx)),
  async check(row, c) {
    const ctx = c as Ctx
    if (!row.values.validFrom) throw invalid('Each row needs the day the component starts or is paid', ['validFrom: required'])
    const byAmount = Boolean(row.values.amount)
    const byPercent = row.values.percent !== undefined && row.values.percent !== null
    if (byAmount === byPercent) throw invalid('Each row gives an amount or a percent of base pay, not both', ['amount or percent'])
    const scope = await importScope(ctx)
    const e = await employmentOfRow(ctx, row)
    requireImportOf(scope, placeOfRow(e))
    if (!hrOf(scope, e, 'pay')) throw forbidden('Pay rows need the pay right for this person')
    const had = await componentOfRow(ctx, row, e)
    return had ? (row.existing === 'skip' ? 'skip' : 'update') : 'create'
  },
  async write(row, c): Promise<ImportWritten> {
    const ctx = c as Ctx
    const scope = await importScope(ctx)
    const e = await employmentOfRow(ctx, row)
    requireImportOf(scope, placeOfRow(e))
    if (!hrOf(scope, e, 'pay')) throw forbidden('Pay rows need the pay right for this person')
    const had = await componentOfRow(ctx, row, e)
    if (had && row.existing === 'skip') return { status: 'skipped' }
    const v = row.values
    const input = Object.fromEntries(
      Object.entries({
        ...(had ? { component: had.id } : { employment: e.id }),
        kind: v.kind,
        // The row found the component by its name in any case; the name keeps how HR wrote it.
        name: had ? (had.name ?? null) : (str(v.name) ?? null),
        ...(v.amount ? { amount: v.amount } : { percent: v.percent }),
        recurrence: v.recurrence ?? had?.recurrence ?? 'monthly',
        validFrom: v.validFrom,
        validTo: v.validTo,
        note: v.note,
      }).filter(([, x]) => x !== undefined),
    )
    const saved = (await savePayComponent(input as Parameters<typeof savePayComponent>[0], ctx)) as { id: string }
    if (had) return { status: 'updated', before: pick(had as unknown as Record<string, unknown>, ['amount', 'percent', 'recurrence', 'validTo', 'note']) }
    return { status: 'created', records: [await recordOf(ctx, 'payComponents', saved.id)] }
  },
  reverse: (records, c) => removeImportedEntries(records, c as Ctx),
}

const CATEGORY_NAMES: Record<(typeof SYSTEM_CATEGORIES)[number], string[]> = {
  contract: ['Contracts and amendments', 'Verträge und Nachträge', 'Umowy i aneksy', 'Kontrakter og tillegg', 'Contract', 'Vertrag'],
  reference: ['References', 'Zeugnisse', 'Świadectwa i referencje', 'Attester', 'Zeugnis'],
  payroll: ['Payroll and tax', 'Lohn und Steuer', 'Płace i podatki', 'Lønn og skatt', 'Payroll'],
  identity: ['ID and work permit', 'Ausweis und Arbeitserlaubnis', 'Dokument tożsamości i zezwolenie na pracę', 'Legitimasjon og arbeidstillatelse'],
  qualification: ['Qualifications and training', 'Qualifikationen und Weiterbildung', 'Kwalifikacje i szkolenia', 'Kvalifikasjoner og opplæring'],
  health: ['Health', 'Gesundheit', 'Zdrowie', 'Helse'],
  correspondence: ['Letters and agreements', 'Schreiben und Vereinbarungen', 'Pisma i porozumienia', 'Brev og avtaler'],
  other: ['Other', 'Sonstiges', 'Inne', 'Annet'],
}

/** Categories of the personnel file by their name, or a system category by its name in any language. */
const findCategory: Lookup['find'] = async (values, ctx) => {
  const all = await listAll(ctx as Ctx, 'documentCategories')
  const out = new Map<string, string>()
  for (const v of values) {
    const hit = all.find((c) => !c.archived && ((c.name && lower(c.name) === lower(v)) || (c.system && !c.name && (CATEGORY_NAMES[c.system] ?? []).some((n) => lower(n) === lower(v)))))
    if (hit) out.set(v, hit.id)
  }
  return out
}

/**
 * Documents into the personnel file (§6, decided in ADR 0014 M1): the files
 * uploaded together with a list naming person, category, title and date per
 * file name. `addDocument` decides who may (health only with the
 * personal-details right); nobody is told, as for an archive brought over.
 */
export const documents: Target = {
  labels: L.documents,
  fields: {
    ...whoFields,
    file: { input: f.file({ required: true }), labels: L.documentFile, hints: L.fileHint, aliases: ['File name', 'Dateiname', 'Datei'] },
    category: { input: f.string({ maxLength: 100 }), labels: L.documentCategory, hints: L.categoryHint, lookup: 'category' },
    title: { input: f.string({ maxLength: 200 }), labels: L.documentTitle },
    date: { input: f.date(), labels: L.documentDate },
    validUntil: { input: f.date(), labels: L.validUntil },
    comment: { input: f.text({ maxLength: 2000 }), labels: L.documentComment },
    part: { input: f.enum(FILE_PARTS), labels: L.documentPart, values: Object.fromEntries(FILE_PARTS.map((p) => [p, L[`documentPart_${p}`]])) },
  },
  lookups: { legalEntity: lookups.legalEntity, category: { labels: L.documentCategory, find: findCategory } },
  needs: [['workEmail', 'personnelNumber'], ['file'], ['category']],
  attachments: { collection: 'personnelDocuments', field: 'file' },
  allowed: async (ctx) => void (await importScope(ctx as Ctx)),
  async check(row, c) {
    const ctx = c as Ctx
    const scope = await importScope(ctx)
    const e = await employmentOfRow(ctx, row)
    requireImportOf(scope, placeOfRow(e))
    if (!row.values.file) throw invalid('Each row names a file uploaded with the list', ['file: its file name'])
    if (!row.refs.category) throw invalid('Each row names a category of the personnel file', ['category: its name'])
    const category = await ctx.db.collection('documentCategories').get(row.refs.category)
    if (category?.archived) throw conflict('This category takes no new documents')
    if (category?.health && !hrOf(scope, e, 'personalDetails')) throw forbidden('Health documents need the personal-details right')
    return 'create'
  },
  async write(row, c) {
    const ctx = c as Ctx
    const scope = await importScope(ctx)
    const e = await employmentOfRow(ctx, row)
    requireImportOf(scope, placeOfRow(e))
    const file = row.values.file as { id: string; name: string }
    const title = str(row.values.title) ?? file.name.replace(/\.[a-z0-9]+$/i, '')
    const doc = (await addDocument({ employee: e.employee, category: row.refs.category!, title, date: str(row.values.date), comment: str(row.values.comment), validUntil: str(row.values.validUntil), file: file as never, notify: false, ...(row.values.part ? { part: row.values.part } : {}) } as Parameters<typeof addDocument>[0], ctx)) as { id: string }
    return { status: 'created', records: [await recordOf(ctx, 'personnelDocuments', doc.id)] }
  },
  reverse: (records, c) => removeImportedEntries(records, c as Ctx),
}

async function recordOf(ctx: Ctx, collection: keyof Collections & string, id: string): Promise<WrittenRecord> {
  const r = (await ctx.db.collection(collection).get(id)) as { version: number } | null
  return { collection, id, version: r?.version ?? 1 }
}

export const hrImport = defineImport(app, { targets: { people, teams, locations, orgHistory, workingTime, pay, payComponents, documents } })
