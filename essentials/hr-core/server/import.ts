import { f } from '@openbase/app-sdk'
import { defineImport, type ImportField, type ImportLookup, type ImportRow, type ImportTarget, type ImportWritten, type WrittenRecord } from '@openbase/app-sdk/import'
import app from '../openbase.app'
import { inEffect } from '../shared/dates'
import { RELATIONSHIPS, TEAM_KINDS, WORK_MODES } from '../shared/hr'
import { IMPORT_LABELS as L } from '../shared/import-labels'
import { conflict, forbidden, hrOf, hrScope, invalid, isHr, listAll, today, trimmed, type Collections, type Ctx, type HrScope, type Place, type Rec } from './model'
import { assign, planHire, updateEmployment, updatePerson, writeHire, type HireInput } from './people'
import { deleteLocation, deleteTeam, saveCostCenter, saveJobTitle, saveLocation, saveTeam } from './org'
import { removeEverything } from './retention'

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
async function entityOf(ctx: Ctx, row: ImportRow): Promise<string | null> {
  if (row.refs.legalEntity) return row.refs.legalEntity
  const all = await ctx.db.collection('legalEntities').list({ limit: 2 })
  return all.length === 1 ? all[0]!.id : null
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
  await removeEverything(ctx, person.id)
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
    const plan = await planHire(ctx, input)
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
      if (input.workEmail && (await ctx.access.me()).isAdmin) {
        const [hit] = await ctx.people.byEmail([lower(input.workEmail)]).catch(() => [])
        if (hit && !(await ctx.db.collection('employees').count({ account: hit.person.id }))) input.account = hit.person.id
      }
      const plan = await planHire(ctx, input)
      requireImportOf(scope, { legalEntity: plan.legalEntity.id, location: plan.location?.id ?? null, team: plan.team?.id ?? null, relationship: plan.employment.relationship })
      const made = await writeHire(ctx, input, plan)
      return { status: 'created', records: [await record(ctx, 'employees', made.employee), await record(ctx, 'employments', made.id)] }
    }
    if (m.employment) requireImportOf(scope, placeOfRow(m.employment))
    else if (!scope.all) throw forbidden('Only HR of the whole company changes someone without a running employment')
    if (row.existing === 'skip') return { status: 'skipped' }
    const { person, employment, org, before } = changesOf(row, m)
    if (!Object.keys(person).length && !Object.keys(employment).length && !Object.keys(org).length) return { status: 'skipped' }
    if (Object.keys(person).length) await updatePerson({ employee: m.person.id, ...person } as Parameters<typeof updatePerson>[0], ctx)
    if (m.employment && Object.keys(employment).length) await updateEmployment({ employment: m.employment.id, ...employment } as Parameters<typeof updateEmployment>[0], ctx)
    let message: string | undefined
    if (m.employment && Object.keys(org).length) {
      // The file says how things are now: the entry in effect today is corrected; history comes with dated rows of their own.
      const current = inEffect(await listAll(ctx, 'orgAssignments', { employment: m.employment.id }), today())
      const result = (await assign({ employment: m.employment.id, validFrom: current?.validFrom ?? m.employment.startDate, ...org } as Parameters<typeof assign>[0], ctx)) as { proposal?: unknown }
      if (result && 'proposal' in result && result.proposal) message = 'The org change waits for approval, as the legal entity asks'
    }
    return { status: 'updated', before, ...(message ? { message } : {}) }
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

export const hrImport = defineImport(app, { targets: { people, teams, locations } })
