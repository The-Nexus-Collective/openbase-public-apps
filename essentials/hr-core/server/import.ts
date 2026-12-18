import { f } from '@openbase/app-sdk'
import { defineImport, lineOf, parseNumber, readTable, type ImportField, type ImportLookup, type ImportRow, type ImportTarget, type ImportWritten, type WrittenRecord } from '@openbase/app-sdk/import'
import app from '../openbase.app'
import { dateIn, inEffect } from '../shared/dates'
import { countryCodeOf } from '../shared/country-names'
import { COUNTRY, GENDERS, RELATIONSHIPS, TEAM_KINDS, WEEKDAYS, WORKING_TIME_KINDS, WORK_MODES } from '../shared/hr'
import { PERSONIO_COLUMNS as P, PERSONIO_EMPLOYMENT_TYPES, PERSONIO_GENDERS, PERSONIO_INTERVALS, PERSONIO_RELATIONSHIPS, SHEET_COLUMNS as S, folded, statusOf } from '../shared/personio'
import { COMPONENT_KINDS, MAX_PAYMENTS, MAX_PERCENT, MIN_PAYMENTS, MIN_PERCENT, PAY_INTERVALS, PAY_REASONS, RECURRENCES } from '../shared/pay'
import { FILE_PARTS, SYSTEM_CATEGORIES } from '../shared/documents'
import { customFieldOptions, type CustomField } from '@openbase/app-sdk'
import { IMPORT_LABELS as L } from '../shared/import-labels'
import { importMessage, labelIn, type ImportMessage } from '../shared/import-messages'
import { conflict, forbidden, hasRight, hrOf, hrScope, invalid, isHr, listAll, meOf, trimmed, type Collections, type Ctx, type HrRight, type HrScope, type Place, type Rec } from './model'
import { assign, planHire, updateEmployment, updatePerson, writeDetails, writeHire, type HireInput, type HirePlan } from './people'
import { deleteLocation, deleteTeam, saveCostCenter, saveJobTitle, saveLocation, saveTeam } from './org'
import { readingOnce } from './read-once'
import { sameName } from './identify'
import { removeEverything } from './retention'
import { setWorkingTime, writeWorkingTime } from './time'
import { checkPayChange, removePayComponent, savePayComponent, setPay, writePay } from './pay'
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
  if (!scope.all && !scope.teams.some((t) => t.imports)) throw forbidden(importMessage(await languageOfUser(ctx), 'importOnlyHr'))
  return scope
}

async function requireImportOf(ctx: Ctx, row: ImportRow, scope: HrScope, place: Place): Promise<void> {
  if (!hrOf(scope, place, 'imports')) throw forbidden(await say(ctx, row, 'importRight'))
}

const lower = (v: string) => v.trim().toLowerCase()

const runLanguages = new Map<string, string>()

/** The language of the person who runs an import: the dry run and the report speak it. */
async function languageOfRun(ctx: Ctx, run: string): Promise<string> {
  let lang = runLanguages.get(run)
  if (!lang) {
    const r = await ctx.db.collection('importRuns').get(run).catch(() => null)
    lang = r?.language ?? 'en'
    if (runLanguages.size > 100) runLanguages.clear()
    runLanguages.set(run, lang)
  }
  return lang
}

/** The language of the person acting, where no row names the run (an undo). */
async function languageOfUser(ctx: Ctx): Promise<string> {
  const me = await ctx.people.get(ctx.user.id).catch(() => null)
  return me?.language ?? me?.locale ?? 'en'
}

/** A row's message in the language of the run. */
const say = async (ctx: Ctx, row: ImportRow, key: ImportMessage, value?: string | number) => importMessage(await languageOfRun(ctx, row.run), key, value)

/** Records found by one of their text fields, compared without case: names of teams, locations and legal entities, codes. */
function byText<K extends keyof Collections & string>(name: K, fields: readonly string[]): Lookup['find'] {
  return async (values, c) => {
    const all = (await listAll(readingOnce(c as Ctx), name)) as unknown as Record<string, unknown>[]
    const out = new Map<string, string>()
    for (const v of values) {
      const hit = all.find((r) => fields.some((k) => typeof r[k] === 'string' && lower(r[k] as string) === lower(v)))
      if (hit) out.set(v, hit.id as string)
    }
    return out
  }
}

/** Legal entities by name, or by country code where one legal entity alone is in that country (DE, PL), as the HR apps' imports name them. */
const entitiesNamed: Lookup['find'] = async (values, c) => {
  const all = await listAll(readingOnce(c as Ctx), 'legalEntities')
  const out = new Map<string, string>()
  for (const v of values) {
    const named = all.filter((e) => lower(e.name) === lower(v))
    const country = /^[A-Za-z]{2}$/.test(v.trim()) ? all.filter((e) => e.country?.toUpperCase() === v.trim().toUpperCase()) : []
    const hit = named.length === 1 ? named[0] : !named.length && country.length === 1 ? country[0] : undefined
    if (hit) out.set(v, hit.id)
  }
  return out
}

/** The names a person is known by in another tool's export: "First Last", "Last, First" and the name they go by. */
export function namesOf(p: { firstName?: string | null; lastName?: string | null; displayName?: string | null }): string[] {
  const first = (p.firstName ?? '').trim()
  const last = (p.lastName ?? '').trim()
  const called = (p.displayName ?? '').trim()
  if (!last) return called ? [folded(called)] : []
  return [...new Set([`${first} ${last}`, `${last}, ${first}`, `${last} ${first}`, ...(called ? [called, `${called} ${last}`] : [])].map(folded).filter(Boolean))]
}

/** People by work email or personnel number, up to 50 values a step; a supervisor also by name, when only one person has it. */
const findPeople: Lookup['find'] = async (values, ctx) => {
  const out = new Map<string, string>()
  const emails = values.filter((v) => v.includes('@'))
  if (emails.length) for (const p of await ctx.db.collection('employees').list({ where: { workEmail: { in: emails.map(lower) } }, limit: 50 })) for (const v of emails) if (lower(v) === p.workEmail) out.set(v, p.id)
  const numbers = values.filter((v) => !v.includes('@'))
  if (numbers.length) {
    // A personnel number is unique within a legal entity only: one that people of several legal entities have names nobody, never the first of them.
    const byNumber = new Map<string, Set<string>>()
    for (const e of await ctx.db.collection('employments').list({ where: { personnelNumber: { in: numbers.map((n) => n.trim()) } }, limit: 50 })) byNumber.set(e.personnelNumber ?? '', (byNumber.get(e.personnelNumber ?? '') ?? new Set()).add(e.employee))
    for (const v of numbers) if (!out.has(v) && byNumber.get(v.trim())?.size === 1) out.set(v, [...byNumber.get(v.trim())!][0]!)
  }
  const names = numbers.filter((v) => !out.has(v) && /\p{L}/u.test(v))
  if (names.length) {
    const all = await listAll(readingOnce(ctx as Ctx), 'employees')
    for (const v of names) {
      const hits = all.filter((p) => namesOf(p).includes(folded(v)))
      if (hits.length === 1) out.set(v, hits[0]!.id)
    }
  }
  return out
}

/**
 * Cost centres as a cell names them: one code, or a split with shares as Personio writes several
 * (`Engineering (60%), Sales (40%)`). A lone share of 100 % is one cost centre.
 */
export function costSharesOf(cell: string): { code: string; share: number }[] {
  const out: { code: string; share: number }[] = []
  for (const m of cell.matchAll(/([^,;|()%]+?)\s*\(?\s*(\d{1,3}(?:[.,]\d+)?)\s*%\s*\)?/g)) out.push({ code: m[1]!.trim(), share: Number(m[2]!.replace(',', '.')) })
  return out.length ? out : [{ code: cell.trim(), share: 100 }]
}

/** The cost centre a cell makes the employment's: the one named, or the largest share of a split. */
const mainCostCenter = (cell: string) => [...costSharesOf(cell)].sort((a, b) => b.share - a.share)[0]!.code

/** Creates a value the person ticked, when they may: HR of the whole company. For an HR team it stays missing, and its rows say so. */
const createAs = (make: (value: string, ctx: Ctx) => unknown): Lookup['create'] => async (value, c) => {
  const ctx = readingOnce(c as Ctx)
  if (await isHr(ctx)) await make(value, ctx)
}

const lookups = {
  legalEntity: { labels: L.legalEntity, find: entitiesNamed },
  team: { labels: L.team, find: byText('teams', ['name', 'code']), create: createAs((name, ctx) => saveTeam({ name }, ctx)) },
  location: { labels: L.location, find: byText('locations', ['name']), create: createAs((name, ctx) => saveLocation({ name }, ctx)) },
  person: { labels: L.person, rows: true, find: findPeople },
  // A supervisor may be named by name, as Personio's export may write it: a name of another row is set once that row is written (supervisorsOf).
  supervisor: { labels: L.manager, rows: true, free: true, find: findPeople },
  jobTitle: { labels: L.jobTitle, free: true, find: byText('jobTitles', ['name']), create: createAs((name, ctx) => saveJobTitle({ name }, ctx)) },
  costCenter: {
    labels: L.costCenter,
    free: true,
    // A split is found when every cost centre of it is; ticking it creates those missing.
    find: async (values, ctx) => {
      const codes = [...new Set(values.flatMap((v) => costSharesOf(v).map((c) => c.code)))]
      const found = await byText('costCenters', ['code'])(codes, ctx)
      return new Map(values.flatMap((v) => (costSharesOf(v).every((c) => found.has(c.code)) ? [[v, found.get(mainCostCenter(v))!] as const] : [])))
    },
    create: createAs(async (cell, ctx) => {
      const had = await byText('costCenters', ['code'])(costSharesOf(cell).map((c) => c.code), ctx)
      for (const c of costSharesOf(cell)) if (!had.has(c.code)) await saveCostCenter({ code: c.code }, ctx)
    }),
  },
  template: { labels: L.template, find: byText('workingTimeTemplates', ['name']) },
} satisfies Record<string, Lookup>

const text = (labels: ImportField['labels'], max = 200, extra: Partial<ImportField> = {}): ImportField => ({ input: f.string({ maxLength: max }), labels, ...extra })
/**
 * An enum value's labels with further spellings other tools write (Personio's "Werkstudierende", "männlich"): keys
 * beyond the languages are only matched when a file is read, never shown.
 */
const spelled = (labels: ImportField['labels'], words: readonly string[]): ImportField['labels'] => ({ ...labels, ...Object.fromEntries(words.map((w, i) => [`spelling${i}`, w])) })
const spellingsOf = <V extends string>(map: Readonly<Record<string, V>>, value: V) => Object.entries(map).filter(([, v]) => v === value).map(([k]) => k)
const date = (labels: ImportField['labels']): ImportField => ({ input: f.date(), labels })
const relationshipValues = Object.fromEntries(RELATIONSHIPS.map((r) => [r, spelled(L[`rel_${r}`], PERSONIO_RELATIONSHIPS[r])]))
const genderValues = Object.fromEntries(GENDERS.map((g) => [g, spelled(L[`gender_${g}`], spellingsOf(PERSONIO_GENDERS, g))]))
const intervalValues = { month: spelled(L.pay_interval_month, spellingsOf(PERSONIO_INTERVALS, 'month')), year: spelled(L.pay_interval_year, spellingsOf(PERSONIO_INTERVALS, 'year')), hour: spelled(L.pay_interval_hour, spellingsOf(PERSONIO_INTERVALS, 'hour')) }
const workModeValues = Object.fromEntries(WORK_MODES.map((m) => [m, L[`workMode_${m}`]]))

export const personFields = {
  firstName: text(L.firstName, 100, { aliases: [...P.firstName] }),
  lastName: text(L.lastName, 100, { aliases: [...P.lastName] }),
  displayName: text(L.displayName, 200, { aliases: [...P.displayName] }),
  workEmail: text(L.workEmail, 320, { aliases: ['Email', 'E-Mail', 'Mail', ...P.workEmail] }),
  workPhone: text(L.workPhone, 40),
  personnelNumber: text(L.personnelNumber, 40, { aliases: ['Employee number', 'Employee ID', 'Personalnr', 'Pers.-Nr.', ...P.personnelNumber] }),
  legalEntity: text(L.legalEntity, 200, { lookup: 'legalEntity', hints: L.legalEntityHint, aliases: ['Company', 'Firma', 'Unternehmen', ...P.legalEntity] }),
  relationship: { input: f.enum(RELATIONSHIPS), labels: L.relationship, values: relationshipValues, aliases: [...P.relationship] },
  employmentType: text(L.employmentType, 40, { hints: L.employmentTypeHint, aliases: [...P.employmentType] }),
  startDate: { ...date(L.startDate), aliases: ['Start date', 'Hire date', 'Eintrittsdatum', ...P.startDate, ...S.startDate] },
  seniorityDate: { ...date(L.seniorityDate), aliases: [...P.seniorityDate] },
  probationEndDate: { ...date(L.probationEndDate), aliases: [...P.probationEndDate] },
  contractEndDate: { ...date(L.contractEndDate), aliases: [...P.contractEndDate] },
  exitDate: { ...date(L.exitDate), hints: L.exitHint, aliases: [...P.exitDate] },
  fixedTermWithReason: { input: f.boolean(), labels: L.fixedTermWithReason },
  team: text(L.team, 200, { lookup: 'team', aliases: ['Department', 'Abteilung', ...P.team] }),
  manager: text(L.manager, 320, { lookup: 'supervisor', hints: L.managerHint, aliases: ['Supervisor', 'Vorgesetzte', 'Vorgesetzter', ...P.manager] }),
  dottedLineManager: text(L.dottedLineManager, 320, { lookup: 'supervisor', hints: L.managerHint }),
  location: text(L.location, 200, { lookup: 'location', aliases: ['Office', 'Büro', ...P.location] }),
  workMode: { input: f.enum(WORK_MODES), labels: L.workMode, values: workModeValues },
  jobTitle: text(L.jobTitle, 200, { lookup: 'jobTitle', aliases: ['Position', 'Role', ...P.jobTitle] }),
  costCenter: text(L.costCenter, 40, { lookup: 'costCenter', aliases: [...P.costCenter] }),
  template: text(L.template, 200, { lookup: 'template', hints: L.templateHint }),
  weeklyHours: { input: f.number({ min: 0, max: 80 }), labels: L.weeklyHours, hints: L.weeklyHoursHint, aliases: [...P.weeklyHours, ...S.weeklyHours] },
  salary: text(L.salary, 40, { hints: L.salaryHint, aliases: [...P.salary, ...S.salary] }),
  salaryInterval: { input: f.enum(['month', 'year', 'hour'] as const), labels: L.payInterval, values: intervalValues, aliases: [...P.salaryInterval] },
  hourlyPay: text(L.pay_interval_hour, 40, { aliases: [...P.hourlyPay] }),
  gender: { input: f.enum(GENDERS), labels: L.gender, values: genderValues, aliases: [...P.gender, ...S.gender] },
  dateOfBirth: { ...date(L.dateOfBirth), aliases: [...P.dateOfBirth] },
  privateAddress: text(L.privateAddress, 500, { aliases: [...S.privateAddress] }),
  privateHouseNumber: text(L.privateHouseNumber, 20, { hints: L.privateHouseNumberHint, aliases: [...P.privateHouseNumber, ...S.privateHouseNumber] }),
  privatePostalCode: text(L.privatePostalCode, 20, { aliases: [...S.privatePostalCode] }),
  privateCity: text(L.privateCity, 100, { aliases: [...S.privateCity] }),
  privateCountry: text(L.privateCountry, 60, { hints: L.privateCountryHint, aliases: [...P.privateCountry, ...S.privateCountry] }),
  nationality: text(L.nationality, 60, { hints: L.privateCountryHint, aliases: [...P.nationality] }),
  birthCountry: text(L.birthCountry, 60, { hints: L.privateCountryHint, aliases: [...P.birthCountry] }),
  birthPlace: text(L.birthPlace, 100, { aliases: [...P.birthPlace] }),
  birthName: text(L.birthName, 100, { aliases: [...P.birthName] }),
  namePrefix: text(L.namePrefix, 20, { aliases: [...P.namePrefix] }),
  nameSuffix: text(L.nameSuffix, 20, { aliases: [...P.nameSuffix] }),
  addressFrom: { ...date(L.addressFrom), hints: L.addressFromHint },
  status: text(L.sourceStatus, 40, { hints: L.sourceStatusHint, aliases: [...P.status] }),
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

/** The legal entity in which matching found a row's personnel number free, so the check need not ask again. */
const freeNumbers = new WeakMap<ImportRow, string>()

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
    else freeNumbers.set(row, entity)
  }
  if (!person && !email && !number) person = await byNameAndBirth(ctx, row)
  if (!person) return null
  const employments = (await listAll(ctx, 'employments', { employee: person.id })).filter((e) => e.state !== 'left')
  const employment = employments.find((e) => (entity ? e.legalEntity === entity : true) && (!number || e.personnelNumber === number)) ?? employments.sort((a, b) => b.startDate.localeCompare(a.startDate))[0] ?? null
  return { person, employment }
}

/**
 * A row without work email or personnel number, as a spreadsheet kept by hand has for someone not numbered yet: the
 * one person with its first name, last name and date of birth, names compared as `identify` compares them. Two such
 * people refuse the row rather than add a third.
 */
async function byNameAndBirth(ctx: Ctx, row: ImportRow, entity?: string): Promise<Rec<'employees'> | null> {
  const first = trimmed(str(row.values.firstName))
  const last = trimmed(str(row.values.lastName))
  const born = str(row.values.dateOfBirth)
  if (!first || !last || !born) return null
  const details = await ctx.db.collection('personalDetails').list({ where: { dateOfBirth: born }, limit: 50 })
  if (!details.length) return null
  const people = await ctx.db.collection('employees').list({ where: { id: { in: [...new Set(details.map((d) => d.employee))] } }, limit: 50 })
  const named = people.filter((p) => sameName(p, { firstName: first, lastName: last }))
  // Narrowed to the row's legal entity when it names one: people with an employment there.
  const there = entity && named.length ? new Set((await ctx.db.collection('employments').list({ where: { employee: { in: named.map((p) => p.id) }, legalEntity: entity }, limit: 50 })).map((e) => e.employee)) : null
  const hits = there ? named.filter((p) => there.has(p.id)) : named
  if (hits.length > 1) throw invalid(await say(ctx, row, 'personSeveral'))
  return hits[0] ?? null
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
    relationship: relationshipOf(row, await languageOfRun(ctx, row.run)),
    startDate: str(v.startDate)!,
    exitDate: str(v.exitDate),
    seniorityDate: str(v.seniorityDate),
    probationEndDate: str(v.probationEndDate),
    contractEndDate: str(v.contractEndDate),
    fixedTermWithReason: typeof v.fixedTermWithReason === 'boolean' ? v.fixedTermWithReason : undefined,
    team: ref('team'),
    manager: ref('manager') ?? (await supervisorNow(ctx, row, 'manager')),
    dottedLineManager: ref('dottedLineManager') ?? (await supervisorNow(ctx, row, 'dottedLineManager')),
    location: ref('location'),
    workMode: v.workMode as HireInput['workMode'],
    jobTitle: freeText('jobTitle'),
    costCenter: freeText('costCenter') === undefined ? undefined : mainCostCenter(freeText('costCenter')!),
    template: ref('template'),
    jobDescription: str(v.jobDescription),
    collectiveAgreement: str(v.collectiveAgreement),
  }
  return Object.fromEntries(Object.entries(input).filter(([, x]) => x !== undefined)) as HireInput
}

/** The relationship a row names, else what Personio's internal or external says: external people are contractors. */
function relationshipOf(row: ImportRow, lang: string): HireInput['relationship'] {
  if (row.values.relationship) return row.values.relationship as HireInput['relationship']
  const type = str(row.values.employmentType)
  if (!type) return undefined
  const known = PERSONIO_EMPLOYMENT_TYPES[folded(type)]
  if (!known) throw invalid(importMessage(lang, 'unclearType', type))
  return known === 'contractor' ? 'contractor' : undefined
}

/**
 * The status the earlier tool gives (Personio: active, inactive, onboarding, leave) is only checked: someone
 * inactive left, so the row needs the day they left; otherwise HR Core would show them working.
 */
function checkStatus(row: ImportRow, lang: string): void {
  const cell = str(row.values.status)
  if (!cell) return
  const status = statusOf(cell)
  if (!status) throw invalid(importMessage(lang, 'unknownStatus', cell))
  if (status === 'inactive' && !row.values.exitDate) throw invalid(importMessage(lang, 'inactiveNoExit'))
}

/** An amount as other tools write it: `4500`, `4.500,00`, `4,500.00 €`, `62 000 PLN`; a lone separator before three digits groups thousands. */
export function amountOf(cell: string): { amount: number; currency: string | null } | null {
  let text = cell.trim()
  let currency: string | null = null
  const code = /\b([A-Z]{3})\b/.exec(text)
  if (code) currency = code[1]!
  else if (text.includes('€')) currency = 'EUR'
  else if (/zł/i.test(text)) currency = 'PLN'
  else if (text.includes('£')) currency = 'GBP'
  else if (text.includes('$')) currency = 'USD'
  text = text.replace(/\b[A-Z]{3}\b|€|zł|£|\$/gi, '').trim()
  const lone = /^-?\d{1,3}([.,])\d{3}$/.exec(text.replace(/[\s  ']/g, ''))
  const n = lone ? Number(text.replace(/[\s  '.,]/g, '')) : parseNumber(text, text.lastIndexOf(',') > text.lastIndexOf('.') ? ',' : '.')
  return n === null || !Number.isFinite(n) ? null : { amount: n, currency }
}

/** The base pay a row gives: a salary per its interval (default a month), else an hourly wage. Null without either. */
function payOfRow(row: ImportRow, currency: string, lang: string): { amount: { amount: string; currency: string }; interval: 'month' | 'year' | 'hour' } | null {
  const salary = str(row.values.salary)
  const hourly = str(row.values.hourlyPay)
  const cell = salary ?? hourly
  if (!cell) return null
  const parsed = amountOf(cell)
  if (!parsed || parsed.amount <= 0) throw invalid(importMessage(lang, 'notAnAmount', cell))
  const interval = salary ? ((row.values.salaryInterval as 'month' | 'year' | 'hour' | undefined) ?? 'month') : 'hour'
  return { amount: { amount: parsed.amount.toFixed(2), currency: parsed.currency ?? currency }, interval }
}

/** The weekly hours of a working-time template's first week, or null without one. */
function templateWeek(template: HirePlan['template']): number | null {
  if (!template) return null
  return Math.round(WEEKDAYS.reduce((sum, d) => sum + (Number((template as Record<string, unknown>)[d]) || 0), 0) * 100) / 100
}

/** The weekday hours a weekly figure gives: the same on Monday to Friday. */
function weekOf(weekly: number): Record<(typeof WEEKDAYS)[number], number> {
  const day = Math.round((weekly / 5) * 100) / 100
  return Object.fromEntries(WEEKDAYS.map((d, i) => [d, i < 5 ? day : 0])) as Record<(typeof WEEKDAYS)[number], number>
}

const PERSONAL = ['gender', 'dateOfBirth', 'birthName', 'namePrefix', 'nameSuffix', 'birthPlace', 'birthCountry', 'nationality'] as const
const COUNTRIES = ['birthCountry', 'nationality'] as const
const ADDRESS = ['privateAddress', 'privatePostalCode', 'privateCity', 'privateCountry'] as const

const hasPersonal = (row: ImportRow) => [...PERSONAL, ...ADDRESS, 'privateHouseNumber'].some((k) => row.values[k] !== undefined)

/** The personal details a row gives, as HR Core keeps them: trimmed, a country named by its name as its code. */
export function personalOf(values: Readonly<Record<string, unknown>>): Partial<Record<(typeof PERSONAL)[number], unknown>> {
  const out: Partial<Record<(typeof PERSONAL)[number], unknown>> = {}
  for (const k of PERSONAL) {
    const v = values[k]
    if (v === undefined) continue
    out[k] = typeof v !== 'string' ? v : (COUNTRIES as readonly string[]).includes(k) ? (countryCodeOf(v) ?? v.trim()) : v.trim()
  }
  return out
}

/**
 * The private address a row gives, as HR Core keeps it: trimmed, the country as its code. A house number in a column of
 * its own (Personio's `Straße` and `Hausnummer`) is added to the street. A German postal code of four digits lost its
 * leading zero to a spreadsheet that kept it as a number (01067 → 1067) and gets it back.
 */
export function addressOf(values: Readonly<Record<string, unknown>>, entityCountry: string | null | undefined): Partial<Record<(typeof ADDRESS)[number], string>> {
  const out: Partial<Record<(typeof ADDRESS)[number], string>> = {}
  for (const k of ADDRESS) {
    const v = trimmed(str(values[k]))
    if (v) out[k] = k === 'privateCountry' ? (countryCodeOf(v) ?? v) : v
  }
  const number = trimmed(str(values.privateHouseNumber))
  if (number && out.privateAddress && !out.privateAddress.endsWith(` ${number}`)) out.privateAddress = `${out.privateAddress} ${number}`
  if (out.privatePostalCode && /^\d{4}$/.test(out.privatePostalCode) && (out.privateCountry ?? entityCountry) === 'DE') out.privatePostalCode = `0${out.privatePostalCode}`
  return out
}

/** What a row brings beyond the hire, checked before anything is written: personal details and pay need their rights. */
async function checkExtras(ctx: Ctx, scope: HrScope, row: ImportRow, place: Place, currency: string): Promise<void> {
  const lang = await languageOfRun(ctx, row.run)
  checkStatus(row, lang)
  if (hasPersonal(row) && !hrOf(scope, place, 'personalDetails')) throw forbidden(importMessage(lang, 'personalRight'))
  const born = str(row.values.dateOfBirth)
  if (born && (born < '1900-01-01' || born > new Date().toISOString().slice(0, 10))) throw invalid(importMessage(lang, 'birthDate', born))
  for (const k of ['privateCountry', ...COUNTRIES] as const) {
    const country = trimmed(str(row.values[k]))
    if (country && !COUNTRY.test(countryCodeOf(country) ?? '')) throw invalid(importMessage(lang, 'countryCode', country))
  }
  if ((row.values.salary !== undefined || row.values.hourlyPay !== undefined) && !hrOf(scope, place, 'pay')) throw forbidden(importMessage(lang, 'payRight'))
  payOfRow(row, currency, lang)
  const split = row.texts.costCenter ? costSharesOf(row.texts.costCenter) : []
  if (split.length > 1 && Math.abs(split.reduce((sum, c) => sum + c.share, 0) - 100) > 0.01) throw invalid(importMessage(lang, 'sharesNot100', row.texts.costCenter))
}

/**
 * Writes what a row brings beyond the hire or the person's update: personal details, the weekly hours as the
 * working time and the salary as base pay. A new employment gets them from its start; an employment HR Core knew
 * has the entry in effect today corrected, as the file says how things are now.
 */
async function writeExtras(ctx: Ctx, e: Rec<'employments'>, row: ImportRow, isNew: boolean, plan?: HirePlan): Promise<{ before: Record<string, unknown>; changed: boolean }> {
  const before: Record<string, unknown> = {}
  let changed = false
  const entity = plan?.legalEntity.id === e.legalEntity ? plan.legalEntity : await ctx.db.collection('legalEntities').get(e.legalEntity)
  if (hasPersonal(row)) {
    // Someone new has no personal details yet; anyone else may.
    const [had] = isNew && !plan?.person ? [] : await ctx.db.collection('personalDetails').list({ where: { employee: e.employee }, limit: 1 })
    const given = personalOf(row.values)
    const patch: Record<string, unknown> = Object.fromEntries(PERSONAL.filter((k) => given[k] !== undefined && given[k] !== had?.[k]).map((k) => [k, given[k]]))
    // Like the earlier address, birth and nationality are not copied into the run's report.
    for (const k of Object.keys(patch)) if (had && (k === 'gender' || k === 'dateOfBirth')) before[k] = had[k] ?? null
    const address = addressOf(row.values, entity?.country)
    const moves = str(row.values.addressFrom) ?? null
    const differs = (Object.keys(address) as (typeof ADDRESS)[number][]).filter((k) => address[k] !== (had?.[k] ?? undefined))
    // A move is planned as one entered on screen: once, applied on its day. Without a day the address is corrected.
    // The earlier address is not copied into the run's report, which is not as private as the personal details.
    if (differs.length && moves) {
      const pending = had ? await ctx.db.collection('personalChanges').list({ where: { employee: e.employee, kind: 'address', applied: false, validFrom: moves }, limit: 5 }) : []
      const same = pending.some((c) => c.street === (address.privateAddress ?? had?.privateAddress ?? null) && c.postalCode === (address.privatePostalCode ?? had?.privatePostalCode ?? null) && c.city === (address.privateCity ?? had?.privateCity ?? null))
      if (!same) Object.assign(patch, address)
    } else for (const k of differs) patch[k] = address[k]
    if (Object.keys(patch).length) {
      changed = true
      // The rights were checked with the row (checkExtras); an import tells nobody (ADR 0014 decided 7).
      const person = plan?.person ?? (isNew ? null : await ctx.db.collection('employees').get(e.employee))
      // Someone new has this employment alone.
      await writeDetails(ctx, (person ?? { id: e.employee, account: plan?.employment.account ?? null }) as Rec<'employees'>, patch, moves, false, { details: had ?? null, ...(isNew && !plan?.person ? { employments: [e] } : {}) })
    }
  }
  // Someone who has not started yet is compared with the entries of their start day.
  const now = await dayOf(ctx, e)
  const today = now > e.startDate ? now : e.startDate
  const from = (entries: readonly { validFrom: string }[]) => (isNew ? e.startDate : (inEffect(entries as { validFrom: string; validTo?: string | null }[], today)?.validFrom ?? e.startDate))
  // A new employment's only working time is the template's of its hire: its hours are known without reading them.
  const templateHours = isNew && plan ? templateWeek(plan.template) : null
  if (typeof row.values.weeklyHours === 'number' && !(templateHours !== null && Math.abs(templateHours - row.values.weeklyHours) <= 0.01)) {
    const entries = await listAll(ctx, 'workingTimes', { employment: e.id })
    const current = inEffect(entries, isNew ? e.startDate : today)
    if (!current || Math.abs((current.weeklyHours ?? 0) - row.values.weeklyHours) > 0.01) {
      if (current && !isNew) before.weeklyHours = current.weeklyHours ?? null
      await writeWorkingTime(ctx, e, null, { validFrom: from(entries), ...weekOf(row.values.weeklyHours) }, false, entries)
      changed = true
    }
  }
  const split = row.texts.costCenter ? costSharesOf(row.texts.costCenter) : []
  // An employment that has ended takes no org change any more; its split stays in the earlier tool.
  if (split.length > 1 && e.state !== 'left') {
    const entries = await listAll(ctx, 'orgAssignments', { employment: e.id })
    const current = inEffect(entries, isNew ? e.startDate : today)
    const had = current ? (await listAll(ctx, 'costShares', { assignment: current.id })).map((c) => `${c.code}:${c.share}`).sort().join() : ''
    if (had !== split.map((c) => `${c.code}:${c.share}`).sort().join()) {
      await assign({ employment: e.id, validFrom: current?.validFrom ?? e.startDate, costShares: Object.fromEntries(split.map((c) => [c.code, c.share])) } as Parameters<typeof assign>[0], ctx)
      changed = true
    }
  }
  const pay = payOfRow(row, entity?.currency ?? 'EUR', await languageOfRun(ctx, row.run))
  if (pay) {
    // A new employment has no pay yet.
    const entries = isNew ? [] : await listAll(ctx, 'payEntries', { employment: e.id })
    const current = inEffect(entries, isNew ? e.startDate : today)
    if (!current || current.amount.amount !== pay.amount.amount || current.amount.currency !== pay.amount.currency || current.interval !== pay.interval) {
      if (current && !isNew) before.salary = `${current.amount.amount} ${current.amount.currency} / ${current.interval}`
      const validFrom = from(entries)
      // A new employment's first pay starts with it and has nothing to refuse or replace; any other is checked as setPay checks it.
      await writePay(ctx, e, validFrom, isNew && !entries.length && /^[A-Z]{3}$/.test(pay.amount.currency) ? { ...pay, reason: 'hire' } : await checkPayChange(ctx, e, validFrom, { ...pay, reason: isNew ? 'hire' : 'correction' }, entries), entries)
      changed = true
    }
  }
  return { before, changed }
}

/**
 * The rows of the file, as far as supervisors named by name need them: who each row is and whom it names. A
 * supervisor whose row comes later in the file is set once that row is written. Read once per run, header row and mapping.
 */
type FileRow = { line: number; key: string | null; names: string[]; manager: string | null; dotted: string | null }
const fileRows = new Map<string, Promise<FileRow[]>>()
const runsRead = new WeakMap<object, Map<string, Promise<Rec<'importRuns'> | null>>>()

/** The run record, read once per step: its mapping does not change while a step runs. */
function runOf(ctx: Ctx, run: string): Promise<Rec<'importRuns'> | null> {
  let read = runsRead.get(ctx)
  if (!read) runsRead.set(ctx, (read = new Map()))
  let r = read.get(run)
  if (!r) read.set(run, (r = ctx.db.collection('importRuns').get(run)))
  return r
}

async function rowsOfFile(ctx: Ctx, run: string): Promise<FileRow[]> {
  const r = await runOf(ctx, run)
  if (!r) return []
  const mapping = (r.mapping ?? {}) as Record<string, number>
  const id = `${run}:${r.headerRow ?? ''}:${JSON.stringify(mapping)}`
  let rows = fileRows.get(id)
  if (!rows) {
    rows = (async () => {
      const { bytes } = await ctx.files.read((r.source as { id: string }).id)
      const sheet = readTable(bytes, { headerRow: r.headerRow })
      const cell = (cells: string[], k: string) => (mapping[k] !== undefined && mapping[k]! >= 0 ? (cells[mapping[k]!] ?? '').trim() || null : null)
      return sheet.rows.map((cells, i) => ({
        line: lineOf(sheet, i),
        key: (cell(cells, 'workEmail') ?? cell(cells, 'personnelNumber'))?.toLowerCase() ?? null,
        names: namesOf({ firstName: cell(cells, 'firstName'), lastName: cell(cells, 'lastName'), displayName: cell(cells, 'displayName') }),
        manager: cell(cells, 'manager'),
        dotted: cell(cells, 'dottedLineManager'),
      }))
    })()
    if (fileRows.size > 20) fileRows.clear()
    fileRows.set(id, rows)
  }
  return rows
}

/** Rows of the file a supervisor cell names by name, other than the row itself. */
async function rowsNamed(ctx: Ctx, row: ImportRow, value: string): Promise<FileRow[]> {
  const n = folded(value)
  return (await rowsOfFile(ctx, row.run)).filter((r) => r.line !== row.line && r.names.includes(n))
}

/** A supervisor cell the lookup did not resolve: a name of another row is fine (set later); anything else refuses the row. */
async function checkSupervisors(ctx: Ctx, row: ImportRow): Promise<void> {
  for (const k of ['manager', 'dottedLineManager'] as const) {
    const value = row.texts[k]
    if (!value || row.refs[k] || row.planned.includes(k)) continue
    const named = await rowsNamed(ctx, row, value)
    if (named.length > 1) throw invalid(await say(ctx, row, 'supervisorSeveral', value))
    if (!named.length) throw invalid(await say(ctx, row, 'supervisorNobody', value))
  }
}

/** A supervisor named by name who is in HR Core by now (written earlier in this run). */
async function supervisorNow(ctx: Ctx, row: ImportRow, k: 'manager' | 'dottedLineManager'): Promise<string | undefined> {
  const value = row.texts[k]
  if (!value || row.planned.includes(k)) return undefined
  return (await findPeople([value], ctx)).get(value)
}

/**
 * Once a person's row is written, the rows written before it that name them as supervisor by name get them: the
 * file's order need not follow the hierarchy. Answers how many.
 */
async function supervisorsOf(ctx: Ctx, row: ImportRow, person: Pick<Rec<'employees'>, 'id' | 'firstName' | 'lastName' | 'displayName' | 'workEmail'>): Promise<number> {
  const names = new Set(namesOf(person))
  const email = person.workEmail ?? null
  const names_ = (v: string | null) => Boolean(v && (names.has(folded(v)) || (email && v.toLowerCase() === email)))
  const wanting = (await rowsOfFile(ctx, row.run)).filter((r) => r.line !== row.line && r.key && (names_(r.manager) || names_(r.dotted)))
  if (!wanting.length) return 0
  // The reports written before this row, found at once: by work email, else by personnel number.
  const keys = wanting.map((r) => r.key!)
  const found = await findPeople(keys, ctx)
  const employees = [...new Set([...found.values()].filter((id) => id !== person.id))]
  if (!employees.length) return 0
  const jobs = (await ctx.db.collection('employments').list({ where: { employee: { in: employees } }, limit: 200 })).filter((e) => e.state !== 'left')
  if (!jobs.length) return 0
  const entries = await ctx.db.collection('orgAssignments').list({ where: { employment: { in: jobs.map((j) => j.id) } }, limit: 500 })
  const today = await dayOf(ctx, jobs[0]!)
  let set = 0
  for (const r of wanting) {
    const employee = found.get(r.key!)
    const job = jobs.filter((e) => e.employee === employee).sort((a, b) => b.startDate.localeCompare(a.startDate))[0]
    if (!employee || employee === person.id || !job) continue
    const patch: Record<string, string> = {}
    if (names_(r.manager) && !job.manager) patch.manager = person.id
    if (names_(r.dotted) && !job.dottedLineManager) patch.dottedLineManager = person.id
    if (!Object.keys(patch).length) continue
    // The entry in effect today is corrected, or the first one of someone who starts later.
    const current = inEffect(entries.filter((x) => x.employment === job.id), today)
    // The supervisor's own row stays written when a report's org change is refused (an approval it waits for, a closed day).
    try {
      await assign({ employment: job.id, validFrom: current?.validFrom ?? job.startDate, ...patch } as Parameters<typeof assign>[0], ctx)
      set++
    } catch {
      continue
    }
  }
  return set
}

async function needsForNew(ctx: Ctx, row: ImportRow): Promise<void> {
  const missing = (['firstName', 'lastName', 'startDate'] as const).filter((k) => row.values[k] === undefined)
  if (!row.values.workEmail && !row.values.personnelNumber && !(row.values.firstName && row.values.lastName && row.values.dateOfBirth)) throw invalid(await say(ctx, row, 'needsKey'))
  if (!missing.length) return
  const lang = await languageOfRun(ctx, row.run)
  throw invalid(importMessage(lang, 'needsNames'), [missing.map((k) => labelIn(L[k], lang)).join(', ')])
}

/** Whether a row brings back someone whose employments all ended: a start after the last exit. */
async function rehireOf(ctx: Ctx, row: ImportRow, m: Match): Promise<boolean> {
  const start = str(row.values.startDate)
  if (!start) return false
  const ended = await listAll(ctx, 'employments', { employee: m.person.id })
  const last = ended.map((e) => e.exitDate ?? '').sort().pop()
  return Boolean(last) && start > last!
}

/** A hire input for someone HR Core knows: the person by id, not by name. */
function asRehire(input: HireInput, employee: string): HireInput {
  const { firstName: _f, lastName: _l, displayName: _d, workEmail: _w, workPhone: _p, ...rest } = input
  return { ...rest, employee }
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
/** The org values an employment has on a day: its entry in effect then, else the employment's own copy. */
async function orgOn(ctx: Ctx, e: Rec<'employments'>): Promise<Record<string, unknown>> {
  const day = await dayOf(ctx, e)
  const entry = inEffect(await listAll(ctx, 'orgAssignments', { employment: e.id }), day > e.startDate ? day : e.startDate)
  return { ...e, ...(entry ? Object.fromEntries(ORG_KEYS.map((k) => [k, (entry as Record<string, unknown>)[k] ?? null])) : {}) }
}

function changesOf(row: ImportRow, m: Match, org0?: Record<string, unknown>) {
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
      const value = k === 'workMode' ? row.values.workMode : k === 'costCenter' ? (row.texts[k] === undefined ? undefined : mainCostCenter(row.texts[k]!)) : k === 'jobTitle' ? row.texts[k] : row.refs[k]
      const had = org0 ? org0[k] : e[k]
      if (value !== undefined && differs(value, had)) ((org[k] = value), (before[k] = had ?? null))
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
  if (!person) {
    if (records.some((r) => r.collection === 'employments')) throw conflict(importMessage(await languageOfUser(ctx), 'rehireStays'))
    return
  }
  const scope = await hrScope(ctx)
  const employments = await listAll(ctx, 'employments', { employee: person.id })
  if (!scope.all && !employments.every((e) => hrOf(scope, e, 'deletion'))) throw forbidden(importMessage(await languageOfUser(ctx), 'deletionRightPeople'))
  await removeEverything(ctx, person.id, employments)
}

/**
 * What the check of a row worked out, for the write right after it: the run checks every row again before writing it
 * (ADR 0014, decided 4), and the two run on the same row in one step, so the write takes the match and the plan
 * instead of reading them a second time.
 */
type Checked = { m: Match | null; input?: HireInput; plan?: HirePlan }
const checkedRows = new WeakMap<ImportRow, Checked>()

/**
 * Writes a planned hire. The step reads the legal entity once (readingOnce), so a hire that takes the next personnel
 * number may meet a legal entity another hire or HR Core's upkeep has written since: it plans once more with what is
 * there now, as a row checked and written at that moment would.
 */
async function hireOf(ctx: Ctx, input: HireInput, plan: HirePlan, again: () => Promise<HirePlan>): Promise<Awaited<ReturnType<typeof writeHire>>> {
  try {
    return await writeHire(ctx, input, plan)
  } catch (err) {
    if (!plan.numbering) throw err
    return writeHire(ctx, input, await again())
  }
}

const placeOfPlan = (plan: HirePlan): Place => ({ legalEntity: plan.legalEntity.id, location: plan.location?.id ?? null, team: plan.team?.id ?? null, relationship: plan.employment.relationship })

export const people: Target = {
  labels: L.people,
  fields: personFields,
  lookups,
  needs: [['workEmail', 'personnelNumber']],
  needsToCreate: [['firstName'], ['lastName'], ['startDate']],
  key: (v) => (typeof v.workEmail === 'string' ? lower(v.workEmail) : null),
  allowed: async (ctx) => void (await importScope(readingOnce(ctx as Ctx))),
  async check(row, c) {
    const ctx = readingOnce(c as Ctx)
    const scope = await importScope(ctx)
    await checkSupervisors(ctx, row)
    const m = await matchPerson(ctx, row)
    checkedRows.set(row, { m })
    if (m && !m.employment && (await rehireOf(ctx, row, m))) {
      const input = asRehire(await hireInputOf(ctx, row), m.person.id)
      const plan = await planHire(ctx, input)
      await requireImportOf(ctx, row, scope, placeOfPlan(plan))
      await checkExtras(ctx, scope, row, placeOfPlan(plan), plan.legalEntity.currency ?? 'EUR')
      checkedRows.set(row, { m, input, plan })
      return 'create'
    }
    if (m) {
      if (m.employment) await requireImportOf(ctx, row, scope, placeOfRow(m.employment))
      else if (!scope.all) throw forbidden(await say(ctx, row, 'noRunningEmployment'))
      if (row.existing === 'skip') return 'skip'
      if (m.employment) await checkExtras(ctx, scope, row, placeOfRow(m.employment), (await ctx.db.collection('legalEntities').get(m.employment.legalEntity))?.currency ?? 'EUR')
      const { person, employment } = changesOf(row, m)
      if (person.workEmail) {
        const [other] = await ctx.db.collection('employees').list({ where: { workEmail: lower(String(person.workEmail)) }, limit: 1 })
        if (other && other.id !== m.person.id) throw conflict(await say(ctx, row, 'emailTaken', `${other.firstName} ${other.lastName}`))
      }
      if (employment.personnelNumber && m.employment && (await numberTaken(ctx, m.employment.legalEntity, String(employment.personnelNumber), m.person.id))) throw conflict(await say(ctx, row, 'numberTaken', String(employment.personnelNumber)))
      return 'update'
    }
    await needsForNew(ctx, row)
    const input = await hireInputOf(ctx, row)
    if (!input.legalEntity && !row.refs.legalEntity && row.values.personnelNumber && (await ctx.db.collection('legalEntities').count()) > 1) throw invalid(await say(ctx, row, 'nameEntity'))
    const plan = await planHire(ctx, input, { emailFree: true })
    const place = placeOfPlan(plan)
    await requireImportOf(ctx, row, scope, place)
    await checkExtras(ctx, scope, row, place, plan.legalEntity.currency ?? 'EUR')
    if (freeNumbers.get(row) !== plan.legalEntity.id && (await numberTaken(ctx, plan.legalEntity.id, input.personnelNumber))) throw conflict(await say(ctx, row, 'numberTaken', String(input.personnelNumber)))
    if (row.planned.some((k) => k === 'team' || k === 'location') && !scope.all) throw forbidden(await say(ctx, row, 'onlyHrCreates'))
    // The dry run plans with what other rows will create; only the run's own check is taken over by its write.
    if (!row.dryRun) checkedRows.set(row, { m: null, input, plan })
    return 'create'
  },
  async write(row, c): Promise<ImportWritten> {
    const ctx = readingOnce(c as Ctx)
    const scope = await importScope(ctx)
    const checked = checkedRows.get(row)
    checkedRows.delete(row)
    const m = checked ? checked.m : await matchPerson(ctx, row)
    if (m && !m.employment && (checked?.plan || (await rehireOf(ctx, row, m)))) {
      const input = checked?.input ?? asRehire(await hireInputOf(ctx, row), m.person.id)
      const plan = checked?.plan ?? (await planHire(ctx, input))
      await requireImportOf(ctx, row, scope, placeOfPlan(plan))
      const made = await hireOf(ctx, input, plan, () => planHire(ctx, input))
      const e = await ctx.db.collection('employments').get(made.id)
      if (e) await writeExtras(ctx, e, row, true, plan)
      const reports = await supervisorsOf(ctx, row, m.person)
      // The person stays: undo takes back the new employment only through HR Core's own end of it, so the row names the employment alone.
      return { status: 'created', records: e ? [{ collection: 'employments', id: e.id, version: e.version }] : [], message: [await say(ctx, row, 'rehired'), ...(reports ? [await say(ctx, row, 'supervisorOf', reports)] : [])].join(' · ') }
    }
    if (!m) {
      await needsForNew(ctx, row)
      const input = checked?.input ?? (await hireInputOf(ctx, row))
      let plan = checked?.plan ?? null
      // People who already sign in with their work email are linked; only workspace admins may match addresses, and nobody is invited (decided 7).
      if (input.workEmail && (await meOf(ctx)).isAdmin) {
        const [hit] = await ctx.people.byEmail([lower(input.workEmail)]).catch(() => [])
        if (hit && !(await ctx.db.collection('employees').count({ account: hit.person.id }))) {
          input.account = hit.person.id
          if (plan) plan = { ...plan, employment: { ...plan.employment, account: hit.person.id } }
        }
      }
      plan ??= await planHire(ctx, input, { emailFree: true })
      await requireImportOf(ctx, row, scope, placeOfPlan(plan))
      const made = await hireOf(ctx, input, plan, () => planHire(ctx, input, { emailFree: true }))
      const e = await ctx.db.collection('employments').get(made.id)
      if (e) await writeExtras(ctx, e, row, true, plan)
      const reports = await supervisorsOf(ctx, row, { id: made.employee, firstName: input.firstName ?? '', lastName: input.lastName ?? '', displayName: input.displayName ?? undefined, workEmail: input.workEmail?.toLowerCase() })
      // The person was inserted by this hire (version 1); what the app or this run changed since does not keep an undo from them.
      const records: WrittenRecord[] = [{ collection: 'employees', id: made.employee, version: 1 }, ...(e ? [{ collection: 'employments', id: e.id, version: e.version }] : [])]
      return { status: 'created', records, ...(reports ? { message: await say(ctx, row, 'supervisorOf', reports) } : {}) }
    }
    if (m.employment) await requireImportOf(ctx, row, scope, placeOfRow(m.employment))
    else if (!scope.all) throw forbidden(await say(ctx, row, 'noRunningEmployment'))
    // A matched row names its person too, so "Invite these people" after the run finds them; undo removes only created rows.
    const matched = { collection: 'employees', id: m.person.id, version: m.person.version }
    if (row.existing === 'skip') return { status: 'skipped', records: [matched] }
    for (const k of ['manager', 'dottedLineManager'] as const) {
      const now = row.refs[k] ? undefined : await supervisorNow(ctx, row, k)
      if (now) row.refs[k] = now
    }
    const { person, employment, org, before } = changesOf(row, m, m.employment ? await orgOn(ctx, m.employment) : undefined)
    // Someone who has not started yet has the org entry of the start day; an import does not plan a second one there.
    const notStarted = Boolean(m.employment && m.employment.startDate > (await dayOf(ctx, m.employment)))
    const orgLeft = notStarted && Object.keys(org).length > 0
    if (orgLeft) for (const k of Object.keys(org)) delete org[k]
    const extras = m.employment ? await writeExtras(ctx, m.employment, row, false) : { before: {}, changed: false }
    const reports = await supervisorsOf(ctx, row, m.person)
    if (!Object.keys(person).length && !Object.keys(employment).length && !Object.keys(org).length && !extras.changed) return { status: 'skipped', records: [matched], ...(reports ? { message: await say(ctx, row, 'supervisorOf', reports) } : {}) }
    Object.assign(before, extras.before)
    if (Object.keys(person).length) await updatePerson({ employee: m.person.id, ...person } as Parameters<typeof updatePerson>[0], ctx)
    if (m.employment && Object.keys(employment).length) await updateEmployment({ employment: m.employment.id, ...employment } as Parameters<typeof updateEmployment>[0], ctx)
    let message: string | undefined = orgLeft ? await say(ctx, row, 'notStarted') : undefined
    if (m.employment && Object.keys(org).length) {
      // The file says how things are now: the entry in effect today is corrected; history comes with dated rows of their own.
      const current = inEffect(await listAll(ctx, 'orgAssignments', { employment: m.employment.id }), await dayOf(ctx, m.employment))
      const result = (await assign({ employment: m.employment.id, validFrom: current?.validFrom ?? m.employment.startDate, ...org } as Parameters<typeof assign>[0], ctx)) as { proposal?: unknown }
      if (result && 'proposal' in result && result.proposal) message = await say(ctx, row, 'orgWaits')
    }
    return { status: 'updated', records: [matched], before, ...(message ? { message } : {}) }
  },
  reverse: (records, ctx) => removeImportedPerson(records, readingOnce(ctx as Ctx)),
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
  allowed: async (ctx) => void (await importScope(readingOnce(ctx as Ctx))),
  async check(row, c) {
    const ctx = readingOnce(c as Ctx)
    if (!(await isHr(ctx))) throw forbidden(await say(ctx, row, 'teamsOnlyHr'))
    const had = await matchTeam(ctx, row)
    if (had) return row.existing === 'skip' ? 'skip' : 'update'
    if (!str(row.values.name)) throw invalid(await say(ctx, row, 'teamName'))
    return 'create'
  },
  async write(row, c) {
    const ctx = readingOnce(c as Ctx)
    const had = await matchTeam(ctx, row)
    if (had && row.existing === 'skip') return { status: 'skipped' }
    const saved = (await saveTeam(teamInput(row, had), ctx)) as Rec<'teams'>
    return had ? { status: 'updated', before: { name: had.name, code: had.code ?? null, parent: had.parent ?? null } } : { status: 'created', records: [await record(ctx, 'teams', saved.id)] }
  },
  async reverse(records, c) {
    for (const r of records) await deleteTeam({ team: r.id }, readingOnce(c as Ctx))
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
  allowed: async (ctx) => void (await importScope(readingOnce(ctx as Ctx))),
  async check(row, c) {
    const ctx = readingOnce(c as Ctx)
    if (!(await isHr(ctx))) throw forbidden(await say(ctx, row, 'locationsOnlyHr'))
    const had = await matchLocation(ctx, row)
    if (had) return row.existing === 'skip' ? 'skip' : 'update'
    if (!str(row.values.name)) throw invalid(await say(ctx, row, 'locationName'))
    return 'create'
  },
  async write(row, c) {
    const ctx = readingOnce(c as Ctx)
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
    for (const r of records) await deleteLocation({ location: r.id }, readingOnce(c as Ctx))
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
  people.fields = async (ctx) => ({ ...personFields, ...(await customFields(readingOnce(ctx as Ctx))) })
  people.write = async (row, c) => {
    const ctx = readingOnce(c as Ctx)
    const done = await base(row, ctx)
    if (done.status === 'skipped' && row.existing === 'skip') return done
    // A row without a custom field's value needs no second look at its person.
    if (!Object.keys(row.values).some((k) => k.startsWith('$') || k.startsWith('employment.$'))) return done
    const m = await matchPerson(ctx, row)
    if (!m) return done
    const { patch, before } = customOf(row, m.person as unknown as Record<string, unknown>, (m.employment as unknown as Record<string, unknown>) ?? null)
    if (!Object.keys(patch.employees).length && !Object.keys(patch.employments).length) return done
    await writeCustom(ctx, patch, m.person.id, m.employment?.id ?? null)
    if (done.status === 'created') return { ...done, records: await Promise.all((done.records ?? []).map((r) => record(ctx, r.collection as 'employees' | 'employments', r.id))) }
    return { ...done, status: 'updated', before: { ...(done.before ?? {}), ...before } }
  }
}

/**
 * The columns that name whose entry a row is (Till, 2026-12-18): work email, personnel number, or first name, last name
 * and date of birth for people with neither; the legal entity narrows each, since a personnel number is unique only
 * within one.
 */
const whoFields = {
  workEmail: { ...personFields.workEmail, hints: L.personHint },
  personnelNumber: { ...personFields.personnelNumber, hints: L.personHint },
  legalEntity: { ...personFields.legalEntity, hints: L.whoEntityHint },
  firstName: { ...personFields.firstName, hints: L.whoNameHint },
  lastName: { ...personFields.lastName, hints: L.whoNameHint },
  dateOfBirth: { ...personFields.dateOfBirth, hints: L.whoNameHint },
} satisfies Record<string, ImportField>

/**
 * The person a dated row names: by work email, by personnel number (within the row's legal entity; without one it must
 * be the only one in the workspace), or by first name, last name and date of birth (in that legal entity). Refuses the
 * row with its reason otherwise, never takes the first of several.
 */
async function personOfRow(ctx: Ctx, row: ImportRow): Promise<Rec<'employees'>> {
  const email = str(row.values.workEmail)
  const number = trimmed(str(row.values.personnelNumber))
  const entity = row.refs.legalEntity
  if (email) {
    const [person] = await ctx.db.collection('employees').list({ where: { workEmail: lower(email) }, limit: 1 })
    if (!person) throw invalid(await say(ctx, row, 'unknownPerson'))
    return person
  }
  if (number) {
    const hits = await ctx.db.collection('employments').list({ where: { personnelNumber: number, ...(entity ? { legalEntity: entity } : {}) }, limit: 2 })
    if (hits.length > 1) throw invalid(await say(ctx, row, 'numberSeveral', number))
    const person = hits[0] ? await ctx.db.collection('employees').get(hits[0].employee) : null
    if (!person) throw invalid(await say(ctx, row, entity ? 'personNotInEntity' : 'unknownPerson'))
    return person
  }
  const first = trimmed(str(row.values.firstName))
  const last = trimmed(str(row.values.lastName))
  if (!first && !last) throw invalid(await say(ctx, row, 'personMissing'))
  if (!first || !last) throw invalid(await say(ctx, row, 'nameBoth'))
  if (!str(row.values.dateOfBirth)) throw invalid(await say(ctx, row, 'nameNeedsBirth'))
  if (!hasRight(await hrScope(ctx), 'personalDetails')) throw forbidden(await say(ctx, row, 'nameNoRight'))
  const person = await byNameAndBirth(ctx, row, entity)
  if (!person) throw invalid(await say(ctx, row, 'nameNobody'))
  return person
}

/**
 * The employment a dated row is about: of the person it names, in the row's legal entity, running on its date. A
 * person with several employments running that day is refused, never the first of them.
 */
async function employmentOfRow(ctx: Ctx, row: ImportRow): Promise<Rec<'employments'>> {
  const person = await personOfRow(ctx, row)
  const day = str(row.values.validFrom) ?? str(row.values.date)
  const entity = row.refs.legalEntity
  const all = (await listAll(ctx, 'employments', { employee: person.id })).filter((e) => !entity || e.legalEntity === entity)
  const fits = all.filter((e) => !day || (e.startDate <= day && (!e.exitDate || e.exitDate >= day)))
  if (fits.length > 1) throw invalid(await say(ctx, row, 'severalEmployments'))
  // None on the day: the only one, so the row says it lies outside it; with several the day names none of them.
  const e = fits[0] ?? (all.length === 1 ? all[0] : undefined)
  if (!e) throw invalid(await say(ctx, row, all.length ? 'severalEmployments' : 'noEmployment'))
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
  right?: { name: HrRight; refused: ImportMessage }
  keys: readonly string[]
  checkRow?: (row: ImportRow, e: Rec<'employments'>, ctx: Ctx) => Promise<void>
  write: (row: ImportRow, e: Rec<'employments'>, ctx: Ctx) => Promise<{ proposal?: unknown } | unknown>
}): Target {
  const prepare = async (row: ImportRow, ctx: Ctx) => {
    const scope = await importScope(ctx)
    const e = await employmentOfRow(ctx, row)
    await requireImportOf(ctx, row, scope, placeOfRow(e))
    if (opts.right && !hrOf(scope, e, opts.right.name)) throw forbidden(await say(ctx, row, opts.right.refused))
    const day = str(row.values.validFrom)!
    if (day < e.startDate || (e.exitDate && day > e.exitDate)) {
      const lang = await languageOfRun(ctx, row.run)
      const from = dateIn(lang, e.startDate)
      throw invalid(e.exitDate ? importMessage(lang, 'outsideEmployment', { from, to: dateIn(lang, e.exitDate) }) : importMessage(lang, 'outsideEmploymentOpen', { from }))
    }
    const [had] = (await ctx.db.collection(opts.collection).list({ where: { employment: e.id, validFrom: day }, limit: 1 })) as unknown as (Record<string, unknown> & { id: string })[]
    if (had && day > (await dayOf(ctx, e))) throw conflict(await say(ctx, row, 'changePlanned', dateIn(await languageOfRun(ctx, row.run), day)))
    return { e, had: had ?? null, day }
  }
  return {
    labels: opts.labels,
    fields: { ...whoFields, validFrom: { input: f.date({ required: true }), labels: L.validFrom, aliases: ['Valid from', 'Valid since', 'Gültig ab', 'Gültig seit', 'From', 'Ab'] }, ...opts.fields },
    lookups: { legalEntity: lookups.legalEntity, ...(opts.lookups ?? {}) },
    needs: [['workEmail', 'personnelNumber', 'lastName'], ['validFrom']],
    allowed: async (ctx) => void (await importScope(readingOnce(ctx as Ctx))),
    async check(row, c) {
      const ctx = readingOnce(c as Ctx)
      if (!row.values.validFrom) throw invalid(await say(ctx, row, 'needsValidFrom'))
      const { e, had } = await prepare(row, ctx)
      await opts.checkRow?.(row, e, ctx)
      if (row.planned.some((k) => k === 'team' || k === 'location') && !(await isHr(ctx))) throw forbidden(await say(ctx, row, 'onlyHrCreates'))
      return had ? (row.existing === 'skip' ? 'skip' : 'update') : 'create'
    },
    async write(row, c): Promise<ImportWritten> {
      const ctx = readingOnce(c as Ctx)
      if (!row.values.validFrom) throw invalid(await say(ctx, row, 'needsValidFrom'))
      const { e, had, day } = await prepare(row, ctx)
      if (had && row.existing === 'skip') return { status: 'skipped' }
      const result = await opts.write(row, e, ctx)
      if (result && typeof result === 'object' && 'proposal' in result && (result as { proposal?: unknown }).proposal) return { status: 'skipped', message: await say(ctx, row, 'waitsApproval') }
      if (had) return { status: 'updated', before: pick(had, opts.keys) }
      const [made] = (await ctx.db.collection(opts.collection).list({ where: { employment: e.id, validFrom: day }, limit: 1 })) as unknown as { id: string; version: number }[]
      return { status: 'created', records: made ? [{ collection: opts.collection, id: made.id, version: made.version }] : [] }
    },
    reverse: (records, c) => removeImportedEntries(records, readingOnce(c as Ctx)),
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
      if (!hrOf(scope, e, 'deletion') || !hrOf(scope, e, 'pay')) throw forbidden(importMessage(await languageOfUser(ctx), 'deletionPayRight'))
      await removePayComponent({ component: part.id }, ctx)
      continue
    }
    const collection = r.collection as Dated
    const entry = (await ctx.db.collection(collection).get(r.id)) as (Record<string, unknown> & { id: string; version: number; employment: string; validFrom: string; validTo?: string | null }) | null
    if (!entry) continue
    const e = await ctx.db.collection('employments').get(entry.employment)
    if (!e) throw conflict(importMessage(await languageOfUser(ctx), 'employmentGone'))
    if (!hrOf(scope, e, 'deletion') || (collection === 'payEntries' && !hrOf(scope, e, 'pay'))) throw forbidden(importMessage(await languageOfUser(ctx), 'deletionRightEntries'))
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
  // Dated rows name supervisors strictly: by work email, personnel number or a name only one person has.
  lookups: { team: lookups.team, location: lookups.location, person: lookups.person, supervisor: lookups.person, jobTitle: lookups.jobTitle, costCenter: lookups.costCenter },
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
  async checkRow(row, _e, ctx) {
    if (!row.refs.template && !WEEKDAYS.some((d) => row.values[d] !== undefined)) throw invalid(await say(ctx, row, 'hoursOrTemplate'))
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
  right: { name: 'pay', refused: 'payRowRight' },
  fields: {
    amount: { input: f.money({ required: true }), labels: L.pay_amount, aliases: ['Salary', 'Gehalt', 'Amount', 'Betrag'] },
    interval: { input: f.enum(PAY_INTERVALS), labels: L.payInterval, values: { month: L.pay_interval_month, year: L.pay_interval_year, hour: L.pay_interval_hour } },
    paymentsPerYear: { input: f.number({ min: MIN_PAYMENTS, max: MAX_PAYMENTS, integer: true }), labels: L.pay_paymentsPerYear },
    reason: { input: f.enum(PAY_REASONS), labels: L.pay_reason, values: Object.fromEntries(PAY_REASONS.map((r) => [r, L[`pay_reason_${r}`]])) },
    note: { input: f.text({ maxLength: 1000 }), labels: L.pay_note },
  },
  keys: ['amount', 'interval', 'paymentsPerYear', 'reason'],
  async checkRow(row, _e, ctx) {
    if (!row.values.amount) throw invalid(await say(ctx, row, 'payAmount'))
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
  needs: [['workEmail', 'personnelNumber', 'lastName'], ['kind'], ['validFrom'], ['amount', 'percent']],
  allowed: async (ctx) => void (await importScope(readingOnce(ctx as Ctx))),
  async check(row, c) {
    const ctx = readingOnce(c as Ctx)
    if (!row.values.validFrom) throw invalid(await say(ctx, row, 'componentDay'))
    const byAmount = Boolean(row.values.amount)
    const byPercent = row.values.percent !== undefined && row.values.percent !== null
    if (byAmount === byPercent) throw invalid(await say(ctx, row, 'amountOrPercent'))
    const scope = await importScope(ctx)
    const e = await employmentOfRow(ctx, row)
    await requireImportOf(ctx, row, scope, placeOfRow(e))
    if (!hrOf(scope, e, 'pay')) throw forbidden(await say(ctx, row, 'payRowRight'))
    const had = await componentOfRow(ctx, row, e)
    return had ? (row.existing === 'skip' ? 'skip' : 'update') : 'create'
  },
  async write(row, c): Promise<ImportWritten> {
    const ctx = readingOnce(c as Ctx)
    const scope = await importScope(ctx)
    const e = await employmentOfRow(ctx, row)
    await requireImportOf(ctx, row, scope, placeOfRow(e))
    if (!hrOf(scope, e, 'pay')) throw forbidden(await say(ctx, row, 'payRowRight'))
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
  reverse: (records, c) => removeImportedEntries(records, readingOnce(c as Ctx)),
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
  const all = await listAll(readingOnce(ctx as Ctx), 'documentCategories')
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
  needs: [['workEmail', 'personnelNumber', 'lastName'], ['file'], ['category']],
  attachments: { collection: 'personnelDocuments', field: 'file' },
  allowed: async (ctx) => void (await importScope(readingOnce(ctx as Ctx))),
  async check(row, c) {
    const ctx = readingOnce(c as Ctx)
    const scope = await importScope(ctx)
    const e = await employmentOfRow(ctx, row)
    await requireImportOf(ctx, row, scope, placeOfRow(e))
    if (!row.values.file) throw invalid(await say(ctx, row, 'fileNamed'))
    if (!row.refs.category) throw invalid(await say(ctx, row, 'categoryNamed'))
    const category = await ctx.db.collection('documentCategories').get(row.refs.category)
    if (category?.archived) throw conflict(await say(ctx, row, 'categoryArchived'))
    if (category?.health && !hrOf(scope, e, 'personalDetails')) throw forbidden(await say(ctx, row, 'healthRight'))
    return 'create'
  },
  async write(row, c) {
    const ctx = readingOnce(c as Ctx)
    const scope = await importScope(ctx)
    const e = await employmentOfRow(ctx, row)
    await requireImportOf(ctx, row, scope, placeOfRow(e))
    const file = row.values.file as { id: string; name: string }
    const title = str(row.values.title) ?? file.name.replace(/\.[a-z0-9]+$/i, '')
    const doc = (await addDocument({ employee: e.employee, category: row.refs.category!, title, date: str(row.values.date), comment: str(row.values.comment), validUntil: str(row.values.validUntil), file: file as never, notify: false, ...(row.values.part ? { part: row.values.part } : {}) } as Parameters<typeof addDocument>[0], ctx)) as { id: string }
    return { status: 'created', records: [await recordOf(ctx, 'personnelDocuments', doc.id)] }
  },
  reverse: (records, c) => removeImportedEntries(records, readingOnce(c as Ctx)),
}

async function recordOf(ctx: Ctx, collection: keyof Collections & string, id: string): Promise<WrittenRecord> {
  const r = (await ctx.db.collection(collection).get(id)) as { version: number } | null
  return { collection, id, version: r?.version ?? 1 }
}

export const hrImport = defineImport(app, { targets: { people, teams, locations, orgHistory, workingTime, pay, payComponents, documents } })
