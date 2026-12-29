import { APP_ACTOR_ID, f } from '@openbase/app-sdk'
import { defineAction, defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import { defineImport, type ImportLookup, type ImportCheck, type ImportRow, type ImportTarget, type ImportWritten, type WrittenRecord } from '@openbase/app-sdk/import'
import app from '../openbase.app'
import { round, type Day, type Facts, type PlannedDay } from '../rules/core'
import { leavePackFor } from '../rules/registry'
import { ANNUAL, PARTS, typesFor, type Part, type TypeDef } from '../shared/catalog'
import { PERSONIO_COLUMNS as P, PERSONIO_TYPES, folded, personioStatus } from '../shared/personio'
import { inDate, strings, type Key } from '../shared/strings'
import { prepareAbsence, queueSync, type AbsenceReads } from './absences'
import { accountLines, stateOf } from './account'
import { accountOf, countryOf, employmentsOf, factsOf, formats, getEmployment, plannedDays, type Employment } from './hr'
import { conflict, forbidden, invalid, isHr, isPerson, listAll, notFound, type Collections, type Ctx, type Rec } from './model'
import { dayOf } from './zones'
import { nameFields, namedIn, personKey, personLookup, personOf } from './people-match'

type Target = ImportTarget<Collections>
type Lookup = ImportLookup<Collections>

/** A label in every language, from the strings. */
const L = (key: Key) => strings.byLanguage(key)

const lower = (v: string) => v.trim().toLowerCase()

type Me = Awaited<ReturnType<Ctx['access']['me']>>

/**
 * Facts read once for a single import step (at most 50 rows / 60 s) and passed explicitly down to every helper,
 * keeping the real `ctx` untouched so `people-match.ts` and `zones.ts` (keyed by `ctx`) stay aligned.
 * Absences, the ledger, waiting rows, notices, certificates, reductions and overtime are never kept here and are
 * always read fresh on every row. The caller's roles and the person's account are read once per row: a role may be
 * withdrawn and a person may sign in for the first time while a step runs.
 */
type StepReads = AbsenceReads & {
  /** Forgets what holds for one row only, when the next row begins. */
  begin: (row: ImportRow) => void
  employment: (ref: string) => Promise<Employment | null>
  account: (employment: Employment) => Promise<string | null>
  countryOf: (legalEntity: string) => Promise<string | null>
  typeRows: () => Promise<Rec<'types'>[]>
  types: (country: string | null) => Promise<TypeDef[]>
  policies: () => Promise<Rec<'policies'>[]>
  settingsOf: (legalEntity: string) => Promise<Rec<'settings'>[]>
  employmentsOf: (person: string) => Promise<Employment[]>
  factsOf: (employment: Employment) => Promise<Facts>
  plannedDays: (employment: string, from: Day, to: Day) => Promise<PlannedDay[]>
  worked: Map<string, unknown>
}

const once = <K, V>(map: Map<K, Promise<V>>, key: K, read: () => Promise<V>): Promise<V> => {
  let held = map.get(key)
  if (!held) {
    held = read()
    map.set(key, held)
    held.catch(() => map.delete(key))
  }
  return held
}

function createStepReads(ctx: Ctx): StepReads {
  let mePromise: Promise<Me> | null = null
  let current = ''
  const employments = new Map<string, Promise<Employment | null>>()
  const accounts = new Map<string, Promise<string | null>>()
  const countries = new Map<string, Promise<string | null>>()
  const settings = new Map<string, Promise<Rec<'settings'>[]>>()
  const personEmployments = new Map<string, Promise<Employment[]>>()
  const facts = new Map<string, Promise<Facts>>()
  const planned = new Map<string, Promise<PlannedDay[]>>()
  const singleton = new Map<string, Promise<unknown>>()

  const getMe = () => {
    if (!mePromise) {
      mePromise = ctx.access.me()
      mePromise.catch(() => {
        mePromise = null
      })
    }
    return mePromise
  }

  const reads: StepReads = {
    begin: (row) => {
      const key = `${row.run}:${row.line}`
      if (key === current) return
      current = key
      mePromise = null
      accounts.clear()
    },
    isHr: async () => (!isPerson(ctx) ? !ctx.user.app : (await getMe()).isAdmin || (await getMe()).roles.includes('leaveAdmin')),
    isHealth: async () => (!isPerson(ctx) ? !ctx.user.app : (await getMe()).roles.includes('leaveHealth')),
    employment: (ref) => once(employments, ref, () => getEmployment(ctx, ref)),
    account: (e) => (e.employee ? once(accounts, e.employee, () => accountOf(ctx, e)) : Promise.resolve(null)),
    countryOf: (legalEntity) => (legalEntity ? once(countries, legalEntity, () => countryOf(ctx, legalEntity)) : Promise.resolve(null)),
    typeRows: () => once(singleton, 'types', () => listAll(ctx, 'types', {})) as Promise<Rec<'types'>[]>,
    types: async (country) => typesFor(leavePackFor(country).types, await reads.typeRows()),
    policies: () => once(singleton, 'policies', () => listAll(ctx, 'policies', {})) as Promise<Rec<'policies'>[]>,
    settingsOf: (legalEntity) => once(settings, legalEntity, () => listAll(ctx, 'settings', { legalEntity })),
    employmentsOf: (person) => once(personEmployments, person, () => employmentsOf(ctx, person)),
    factsOf: (e) => once(facts, e.ref, () => factsOf(ctx, e, { countryOf: reads.countryOf, settingsOf: reads.settingsOf })),
    plannedDays: (employment, from, to) => once(planned, `${employment}|${from}|${to}`, () => plannedDays(ctx, employment, from, to)),
    worked: new Map(),
  }
  return reads
}

// One StepReads per defineImport trigger/action invocation; WeakMap lets GC drop it as soon as the step ends.
const steps = new WeakMap<object, StepReads>()
function stepOf(ctx: Ctx, row: ImportRow): StepReads {
  let step = steps.get(ctx)
  if (!step) steps.set(ctx, (step = createStepReads(ctx)))
  step.begin(row)
  return step
}

const runLanguages = new Map<string, string>()

/** The language of the person who runs an import: the dry run and the report speak it. */
async function languageOfRun(ctx: Ctx, run: string): Promise<string> {
  let lang = runLanguages.get(run)
  if (!lang) {
    const r = await ctx.db.collection('importRuns').get(run).catch(() => null)
    lang = (r?.language as string | null | undefined) ?? 'en'
    if (runLanguages.size > 100) runLanguages.clear()
    runLanguages.set(run, lang)
  }
  return lang
}

/** The language of a run the app books rows of: the app does not read the person's runs. */
const remember = (run: string, language: string) => {
  if (runLanguages.size > 100) runLanguages.clear()
  runLanguages.set(run, language)
}

/**
 * What `check` worked out for a row of a run, which the `write` right after it in the same step uses instead of reading
 * it all again (the run checks each row once more before it writes it). Only for a run, never a dry run, and scoped
 * to this step so a crashed and retried step never reuses stale state.
 */
function keep<T>(step: StepReads, row: ImportRow, what: string, value: T): T {
  if (row.dryRun) return value
  step.worked.set(`${row.run}:${row.line}:${what}`, value)
  return value
}
async function reuse<T>(step: StepReads, row: ImportRow, what: string, work: () => Promise<T>): Promise<T> {
  const key = `${row.run}:${row.line}:${what}`
  if (!step.worked.has(key)) return work()
  const value = step.worked.get(key) as T
  step.worked.delete(key)
  return value
}

/** A row's message in the language of the run. */
const say = async (ctx: Ctx, row: ImportRow, key: Key, vars?: Record<string, string | number>) => strings.for(await languageOfRun(ctx, row.run))(key, vars)

/** Only HR for leave imports (ADR 0014; L23). */
async function allowed(ctx: Ctx): Promise<void> {
  if (!(await isHr(ctx))) throw forbidden('Only HR for leave imports balances and absences')
}

/** The employment a person cell names, as Leave found it before HR Core's identify: a work email (their running employment) or a personnel number. */
const findEmployment: Lookup['find'] = async (values, ctx) => {
  const out = new Map<string, string>()
  for (const v of values) {
    if (v.includes('@')) {
      const exact = (await formats(ctx).list('employee@1', { where: { workEmail: v.trim() }, limit: 5 })).items
      const people = exact.length ? exact : (await formats(ctx).list('employee@1', { where: { workEmail: lower(v) }, limit: 5 })).items
      if (people.length !== 1) continue
      const jobs = (await formats(ctx).list('employment@1', { where: { employee: people[0]!.ref }, limit: 20 })).items
      const running = jobs.filter((j) => !j.exitDate)
      const only = running.length ? running : jobs
      if (only.length === 1) out.set(v, only[0]!.ref)
    } else {
      // A personnel number of several legal entities names nobody here: the row says so (personOf).
      const jobs = (await formats(ctx).list('employment@1', { where: { personnelNumber: v.trim() }, limit: 2 })).items
      if (jobs.length === 1) out.set(v, jobs[0]!.ref)
    }
  }
  return out
}

const person: Lookup = personLookup(L('importPerson'), findEmployment)

/** The person columns of both targets: personnel number or work email, else first name, last name and date of birth. */
const PERSON_FIELDS = {
  person: { input: f.string({ maxLength: 320 }), labels: L('importPerson'), hints: L('importPersonHint'), aliases: ['Person', 'Osoba', 'Employee', 'Email', 'Personnel number', 'Mitarbeiter', 'Personalnummer', 'Pracownik', ...P.person], lookup: 'person' },
  ...nameFields({ entity: L('importLegalEntity'), entityHint: L('importLegalEntityHint'), first: L('importFirstName'), last: L('importLastName'), born: L('importBirthDate'), hint: L('importNameHint') }),
}

/** Finds the row's person in HR Core (`personOf`), so `refs.person` holds their employment, or refuses the row. */
const named = (ctx: Ctx, row: ImportRow) => personOf(ctx, row, (key, vars) => say(ctx, row, key, vars))

/** A row as the import gives it, or as the app books a waiting one: then `bookedBy` is the HR person who imported it. */
type Row = ImportRow & { bookedBy?: string }

/** The row's employment and its person at HR Core, with their Openbase account once they have one. */
async function rowPerson(row: Row, step: StepReads): Promise<{ employment: Employment; account: string | null }> {
  const ref = row.refs.person
  const e = ref ? await step.employment(ref) : null
  if (!e) throw notFound('Employment')
  return { employment: e, account: await step.account(e) }
}

/** The Openbase account of the row's employment, or the row is refused. */
async function rowAccount(ctx: Ctx, row: Row, step: StepReads): Promise<{ employment: Employment; ref: string; person: string }> {
  const { employment, account } = await rowPerson(row, step)
  if (!account) throw conflict(await say(ctx, row, 'importNoAccount'))
  return { employment, ref: employment.ref, person: account }
}

/** A type cell: the type's key, or its name in any language, or a company type's own name. */
async function typeOfCell(ctx: Ctx, employment: Employment | null, cell: string, step: StepReads, row?: ImportRow): Promise<string> {
  const types = await step.types(employment ? await step.countryOf(employment.legalEntity) : null)
  const want = lower(cell)
  for (const t of types) {
    if (lower(t.key) === want || (t.name && lower(t.name) === want)) return t.key
    const names = strings.byLanguage(`type_${t.key.replace(/[^A-Za-z0-9-]/g, '-')}` as Key)
    if (Object.values(names).some((n) => lower(n) === want)) return t.key
  }
  // Another tool's name for a type (Personio's "Krankheit", "Paid vacation"): the first of its types the person's country has.
  const known = new Set(types.map((t) => t.key))
  const fromTool = (PERSONIO_TYPES[folded(cell)] ?? []).find((k) => known.has(k))
  if (fromTool) return fromTool
  if (row) throw invalid(await say(ctx, row, 'importUnknownType', { type: cell }))
  throw invalid('Unknown absence type', [`type: ${cell}`])
}

const HALVES = ['none', 'start', 'end', 'both'] as const

export const absencesTarget: Target = {
  labels: L('importAbsences'),
  fields: {
    ...PERSON_FIELDS,
    type: { input: f.string({ maxLength: 100 }), labels: L('type'), aliases: ['Absence type', 'Abwesenheitsart', 'Time-off type', ...P.type] },
    startDate: { input: f.date(), labels: L('from'), aliases: ['Start', 'Start date', 'Beginn', ...P.startDate] },
    endDate: { input: f.date(), labels: L('until'), aliases: ['End', 'End date', 'Ende', ...P.endDate] },
    half: { input: f.enum(HALVES), labels: L('half') },
    halfStart: { input: f.boolean(), labels: L('importHalfStart'), aliases: [...P.halfStart] },
    halfEnd: { input: f.boolean(), labels: L('importHalfEnd'), aliases: [...P.halfEnd] },
    status: { input: f.string({ maxLength: 60 }), labels: L('importStatus'), hints: L('importStatusHint'), aliases: [...P.status] },
    days: { input: f.number({ min: 0, max: 3660 }), labels: L('importDays'), hints: L('importDaysHint'), aliases: [...P.days] },
    comment: { input: f.text({ maxLength: 1000 }), labels: L('comment'), aliases: [...P.comment] },
  },
  lookups: { person },
  needs: [['person', 'lastName'], ['type'], ['startDate']],
  key: (v, texts) => `${personKey(v, texts)}|${String(v.type ?? '')}|${String(v.startDate ?? '')}|${String(v.endDate ?? v.startDate ?? '')}`,
  allowed,
  check: async (row, ctx) => {
    const step = stepOf(ctx as Ctx, row)
    if (await notApproved(row, ctx as Ctx)) return 'skip'
    await named(ctx as Ctx, row)
    const w = keep(step, row, 'waits', await waitsFor(ctx as Ctx, row, 'absences', step))
    if (w) return waiting(ctx as Ctx, row, w)
    const p = keep(step, row, 'plan', await plan(row, ctx as Ctx, step))
    return p.existing ? 'skip' : 'create'
  },
  write: async (row, ctx) => {
    const step = stepOf(ctx as Ctx, row)
    const status = await notApproved(row, ctx as Ctx)
    if (status) return { status: 'skipped', message: await say(ctx as Ctx, row, 'importNotApproved', { status }) }
    await named(ctx as Ctx, row)
    const w = await reuse(step, row, 'waits', () => waitsFor(ctx as Ctx, row, 'absences', step))
    if (w) return wait(ctx as Ctx, row, 'absences', w)
    const p = await reuse(step, row, 'plan', () => plan(row, ctx as Ctx, step))
    if (p.existing) return { status: 'skipped', message: await say(ctx as Ctx, row, 'importAlreadyThere') }
    const made = await ctx.db.collection('absences').insert(p.data)
    const given = typeof row.values.days === 'number' ? row.values.days : null
    const counted = typeof (made as { amount?: unknown }).amount === 'number' ? (made as { amount: number }).amount : null
    // The earlier tool's own count is not taken over: HR Leave counts by its rules, and says where the two differ.
    const message = given !== null && counted !== null && Math.abs(given - counted) > 1e-6 ? await say(ctx as Ctx, row, 'importCountsDiffer', { counted, given }) : undefined
    return { status: 'created', records: [{ collection: 'absences', id: made.id, version: made.version }], ...(message ? { message } : {}) }
  },
  reverse: async (records, ctx) => undo(ctx as Ctx, records),
}

/** The status a row the earlier tool did not approve has in the file (pending, rejected, cancelled); null for an approved row or one without a status. */
async function notApproved(row: ImportRow, ctx: Ctx): Promise<string | null> {
  const cell = typeof row.values.status === 'string' ? row.values.status.trim() : ''
  if (!cell) return null
  const status = personioStatus(cell)
  if (status === 'approved') return null
  if (!status) throw invalid(await say(ctx, row, 'importStatusUnknown', { status: cell }))
  return cell
}

/** Half days as one column (none, start, end, both) or two yes/no columns for the first and the last day. */
function halfOf(row: ImportRow): (typeof HALVES)[number] {
  if (row.values.half) return row.values.half as (typeof HALVES)[number]
  const start = row.values.halfStart === true
  const end = row.values.halfEnd === true
  const single = String(row.values.endDate ?? row.values.startDate ?? '') === String(row.values.startDate ?? '')
  // A one-day absence that is half on its first or last day is the same half day.
  return start && end && !single ? 'both' : start || (end && single) ? 'start' : end ? 'end' : 'none'
}

/** An imported absence, booked by HR: checked by the same rules as a request, approved at once by the app. */
async function plan(row: Row, ctx: Ctx, step: StepReads) {
  const { employment, ref, person: account } = await rowAccount(ctx, row, step)
  const startDate = String(row.values.startDate ?? '')
  const endDate = String(row.values.endDate ?? startDate)
  const type = await typeOfCell(ctx, employment, String(row.values.type ?? ''), step, row)
  const same = (await listAll(ctx, 'absences', { person: account, startDate })).find((a) => a.endDate === endDate && (a.healthType || a.type) === type && a.state !== 'withdrawn' && a.state !== 'rejected')
  if (same) return { existing: true as const, data: null as never }
  const { data } = await prepareAbsence(
    { type, startDate, endDate, half: halfOf(row), comment: (row.values.comment as string | undefined) ?? null, person: account, employment: ref },
    ctx,
    step,
  )
  // A waiting row the app books later is booked for the HR person who imported it, as if they ran the import then.
  return { existing: false as const, data: row.bookedBy && !isPerson(ctx) ? { ...data, bookedBy: row.bookedBy } : data }
}

/**
 * Opening balances at go-live (L23, ADR 0014): what the earlier tool says is left per leave year and part. Leave
 * posts the difference to what its own rules and the imported absences give, as an adjustment with a reason, so
 * the account starts where the old one ended. Import the absences first.
 */
export const balancesTarget: Target = {
  labels: L('importBalances'),
  fields: {
    ...PERSON_FIELDS,
    year: { input: f.number({ integer: true, min: 2000, max: 2200 }), labels: L('year'), hints: L('importYearHint'), aliases: ['Leave year', 'Urlaubsjahr', 'Rok', ...P.year] },
    asOf: { input: f.date(), labels: L('importAsOf'), aliases: [...P.asOf] },
    type: { input: f.string({ maxLength: 100 }), labels: L('type'), hints: L('importBalanceTypeHint'), aliases: [...P.type] },
    part: { input: f.enum(PARTS), labels: L('part') },
    left: { input: f.number({ min: -366 * 24, max: 366 * 24 }), labels: L('left'), aliases: ['Balance', 'Remaining', 'Resturlaub', 'Saldo', 'Pozostało', ...P.left] },
    beforePlanned: { input: f.number({ min: -366 * 24, max: 366 * 24 }), labels: L('importBeforePlanned'), hints: L('importBeforePlannedHint'), aliases: [...P.beforePlanned] },
    planned: { input: f.number({ min: 0, max: 366 * 24 }), labels: L('importPlanned'), aliases: [...P.planned] },
    note: { input: f.text({ maxLength: 500 }), labels: L('note') },
  },
  lookups: { person },
  needs: [['person', 'lastName'], ['left', 'beforePlanned']],
  key: (v, texts) => `${personKey(v, texts)}|${String(v.year ?? v.asOf ?? '')}|${String(v.type ?? '')}|${String(v.part ?? 'statutory')}`,
  allowed,
  check: async (row, ctx) => {
    const step = stepOf(ctx as Ctx, row)
    // An export with one column per type (Personio's people list) leaves the cells empty for someone without the type.
    if (!leftOf(row)) return 'skip'
    await named(ctx as Ctx, row)
    if (await otherType(row, ctx as Ctx, step)) return 'skip'
    const w = keep(step, row, 'waits', await waitsFor(ctx as Ctx, row, 'balances', step))
    if (w) return waiting(ctx as Ctx, row, w)
    const b = keep(step, row, 'balance', await balance(row, ctx as Ctx, step))
    return Math.abs(b.diff) < 1e-6 ? 'skip' : b.opened ? 'update' : 'create'
  },
  write: async (row, ctx) => {
    const step = stepOf(ctx as Ctx, row)
    if (!leftOf(row)) return { status: 'skipped', message: await say(ctx as Ctx, row, 'importNoBalance') }
    await named(ctx as Ctx, row)
    const other = await otherType(row, ctx as Ctx, step)
    if (other) return { status: 'skipped', message: await say(ctx as Ctx, row, 'importOtherBalance', { type: other }) }
    const w = await reuse(step, row, 'waits', () => waitsFor(ctx as Ctx, row, 'balances', step))
    if (w) return wait(ctx as Ctx, row, 'balances', w)
    const b = await reuse(step, row, 'balance', () => balance(row, ctx as Ctx, step))
    if (Math.abs(b.diff) < 1e-6) return { status: 'skipped', message: await say(ctx as Ctx, row, 'importBalanceShown') }
    const note = (row.values.note as string | undefined)?.trim() || 'Balance at go-live, imported'
    const made = await ctx.db.collection('ledger').post(
      b.posts.map((p) => ({ person: b.person, employment: b.ref, account: ANNUAL, year: b.year, part: p.part, kind: 'adjustment' as const, amount: p.amount, unit: b.unit, label: 'opening', rule: 'core.L23.opening', keys: null, absence: null, on: null, note })),
    )
    return { status: b.opened ? 'updated' : 'created', records: made.map((m) => ({ collection: 'ledger', id: m.id, version: m.version })) }
  },
  reverse: async (records, ctx) => undo(ctx as Ctx, records),
}

/**
 * Whether a balance row says what is left, filling it in from the balance before planned days less the planned days
 * where the remaining one is empty: Personio's people list leaves it empty when it is 0.
 */
function leftOf(row: ImportRow): boolean {
  const v = row.values
  if (v.left === undefined && typeof v.beforePlanned === 'number') v.left = round(v.beforePlanned - (typeof v.planned === 'number' ? v.planned : 0), 4)
  return v.left !== undefined
}

/** A balance row of another type than vacation (an export of every account lists them all): its type, else null. */
async function otherType(row: ImportRow, ctx: Ctx, step: StepReads): Promise<string | null> {
  const cell = typeof row.values.type === 'string' ? row.values.type.trim() : ''
  if (!cell || !row.refs.person) return null
  const key = await step
    .employment(row.refs.person)
    .then((e) => typeOfCell(ctx, e, cell, step))
    .catch(() => null)
  return key === 'vacation' ? null : cell
}

/**
 * What a balance row posts. With a part, the difference on that part. Without one (Personio and most tools show one
 * total per year), the difference to the year's total: less is taken from the statutory part first, as leave is
 * used, then the contractual and the company part; more goes to the statutory part.
 */
async function balance(row: Row, ctx: Ctx, step: StepReads) {
  const { employment: e, ref, person: account } = await rowAccount(ctx, row, step)
  const state = await stateOf(ctx, e, await step.factsOf(e), step)
  const asOf = typeof row.values.asOf === 'string' ? row.values.asOf : null
  const year = row.values.year !== undefined ? Number(row.values.year) : Number((asOf ?? (await dayOf(ctx, e))).slice(0, 4))
  const given = row.values.part as Part | undefined
  const left = Number(row.values.left)
  if (!Number.isFinite(left)) throw new OpenBaseError(400, 'invalid', 'Not a number', ['left'])
  const { lines } = accountLines(state)
  const leftOf = (part: Part) => lines.find((l) => l.year === year && l.part === part)?.left ?? 0
  const opened = state.posted.some((x) => x.year === year && (!given || x.part === given) && x.kind === 'adjustment' && x.rule === 'core.L23.opening')
  const base = { ref, person: account, year, unit: state.unit.unit, opened }
  if (given) {
    const diff = round(left - leftOf(given), 4)
    return { ...base, diff, posts: [{ part: given, amount: diff }] }
  }
  const diff = round(left - PARTS.reduce((sum, p) => sum + leftOf(p), 0), 4)
  const posts: { part: Part; amount: number }[] = []
  if (diff > 0) posts.push({ part: 'statutory', amount: diff })
  else {
    let rest = -diff
    for (const p of PARTS) {
      const take = round(Math.min(rest, Math.max(leftOf(p), 0)), 4)
      if (take > 0) posts.push({ part: p, amount: -take })
      rest = round(rest - take, 4)
    }
    if (rest > 0) posts.push({ part: 'statutory', amount: -rest })
  }
  return { ...base, diff, posts }
}

type WaitTarget = 'absences' | 'balances'
type Waiting = Rec<'importWaits'>
type Waits = { employment: Employment; already: Waiting | null; values: Record<string, unknown> }

/** The values a waiting row keeps (F3): those its target books, nothing else of the file. */
const BOOKS: Record<WaitTarget, readonly string[]> = {
  absences: ['type', 'startDate', 'endDate', 'half', 'halfStart', 'halfEnd', 'days', 'comment'],
  balances: ['year', 'asOf', 'type', 'part', 'left', 'note'],
}
const kept = (target: WaitTarget, values: Record<string, unknown>) => Object.fromEntries(BOOKS[target].filter((k) => values[k] !== undefined).map((k) => [k, values[k]]))

/** Whether two rows book the same: an absence of the same type and days, or a balance of the same year, type and part. */
function sameRow(target: WaitTarget, a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const s = (v: unknown) => (v === undefined || v === null ? '' : String(v))
  if (target === 'absences') return s(a.type) === s(b.type) && s(a.startDate) === s(b.startDate) && s(a.endDate ?? a.startDate) === s(b.endDate ?? b.startDate)
  // Every balance that waits is a vacation balance (others are skipped), whatever the file called its type.
  return s(a.year ?? s(a.asOf).slice(0, 4)) === s(b.year ?? s(b.asOf).slice(0, 4)) && s(a.part) === s(b.part)
}

/** A message in a language, for a waiting row the app books after the run. */
const sayIn = (language: string | null | undefined, key: Key, vars?: Record<string, string | number>) => strings.for(language ?? 'en')(key, vars)

/**
 * Whether a row waits for the person's Openbase account (F3): HR Core knows them, but they have not signed in yet.
 * Checked as far as it goes without the account (the employment, the type, the days), so what fails now fails in the
 * dry run; the rest of the rules run when the app books it. Null when the person has an account: the row is booked
 * now. `already`: a row waiting from this or an earlier import books the same.
 */
async function waitsFor(ctx: Ctx, row: Row, target: WaitTarget, step: StepReads): Promise<Waits | null> {
  if (row.bookedBy) return null
  const { employment, account } = await rowPerson(row, step)
  if (account) return null
  const lang = await languageOfRun(ctx, row.run)
  const values = kept(target, row.values)
  if (target === 'absences') {
    // The type as HR Leave's key, so the same absence in another language's export is found as the same.
    values.type = await typeOfCell(ctx, employment, String(row.values.type ?? ''), step, row)
    const start = String(row.values.startDate ?? '')
    const end = String(row.values.endDate ?? start)
    if (end < start) throw invalid(sayIn(lang, 'importEndBeforeStart'))
    if (start < employment.start || (employment.exit && end > employment.exit)) {
      throw invalid(employment.exit ? sayIn(lang, 'importOutsideEnded', { start: inDate(employment.start)(lang), exit: inDate(employment.exit)(lang) }) : sayIn(lang, 'importOutsideEmployment', { start: inDate(employment.start)(lang) }))
    }
  }
  const waiting = await ctx.db.collection('importWaits').list({ where: { employment: employment.ref, target, state: 'waiting' }, limit: 500 })
  const already = waiting.find((w) => sameRow(target, (w.values ?? {}) as Record<string, unknown>, values)) ?? null
  if (target === 'balances' && already && Number((already.values as Record<string, unknown> | null)?.left) !== Number(values.left)) throw conflict(sayIn(lang, 'importBalanceWaitsOther'))
  return { employment, already, values }
}

/** What the dry run says of a row that waits for the person's account: it will wait, or it waits already. */
async function waiting(ctx: Ctx, row: Row, w: Waits): Promise<ImportCheck> {
  const language = await languageOfRun(ctx, row.run)
  return w.already ? { status: 'skip', message: sayIn(language, 'importAlreadyWaits') } : { status: 'create', message: sayIn(language, 'importWaitsForAccount') }
}

/** Keeps a row that waits for the person's account, with what it books and the file's name for the person. */
async function wait(ctx: Ctx, row: Row, target: WaitTarget, w: Waits): Promise<ImportWritten> {
  const language = await languageOfRun(ctx, row.run)
  if (w.already) return { status: 'skipped', message: sayIn(language, 'importAlreadyWaits') }
  const made = await ctx.db.collection('importWaits').insert({
    run: row.run,
    startedBy: ctx.user.id,
    target,
    line: row.line,
    employee: w.employment.employee,
    employment: w.employment.ref,
    named: namedIn(row),
    values: w.values,
    language,
    state: 'waiting',
  })
  return { status: 'created', records: [{ collection: 'importWaits', id: made.id, version: made.version }], message: sayIn(language, 'importWaitsForAccount') }
}

/** Whether someone changed a record the app booked for a waiting row since: then the undo keeps it. */
async function changedSince(ctx: Ctx, booked: readonly WrittenRecord[]): Promise<boolean> {
  for (const r of booked) {
    if (r.collection !== 'absences') continue
    const now = await ctx.db.collection('absences').get(r.id)
    if (!now) return true
    if (now.version === r.version) continue
    const history = (await ctx.db.collection('absences').history(r.id, { limit: 200 })) as { version: number; actor: string | null }[]
    if (history.some((h) => h.version > r.version && h.actor !== APP_ACTOR_ID)) return true
  }
  return false
}

/** What the app booked for waiting rows once the accounts came, by row, as the records the undo reverses. */
async function bookedFor(ctx: Ctx, waits: readonly string[]): Promise<Map<string, Rec<'importBooked'>[]>> {
  const out = new Map<string, Rec<'importBooked'>[]>()
  if (!waits.length) return out
  for (const b of await ctx.db.collection('importBooked').list({ where: { wait: { in: [...waits] } }, limit: 500 })) out.set(b.wait, [...(out.get(b.wait) ?? []), b])
  return out
}
const written = (b: Rec<'importBooked'>): WrittenRecord => ({ collection: b.collection, id: b.record, version: b.recordVersion })

/**
 * Removes waiting rows for good, with what the app noted it booked for them: a row holds what a person's file said,
 * so nothing of it stays in the trash. Answers how many rows went.
 */
export async function dropWaits(ctx: Ctx, waits: readonly Rec<'importWaits'>[], known?: Map<string, Rec<'importBooked'>[]>): Promise<number> {
  if (!waits.length) return 0
  const booked = [...(known ?? (await bookedFor(ctx, waits.map((w) => w.id)))).values()].flat()
  const ops = [...booked.map((b) => ({ op: 'delete' as const, collection: 'importBooked' as const, id: b.id, expectedVersion: b.version })), ...waits.map((w) => ({ op: 'delete' as const, collection: 'importWaits' as const, id: w.id, expectedVersion: w.version }))]
  for (let i = 0; i < ops.length; i += 100) await ctx.db.atomic({ operations: ops.slice(i, i + 100) })
  for (const w of waits) await ctx.db.collection('importWaits').purge(w.id)
  return waits.length
}

/** A waiting row's new state, with the records the app booked for it, in one transaction. */
async function settleWaiting(ctx: Ctx, w: Rec<'importWaits'>, patch: { state: 'booked' | 'skipped' | 'failed'; reason: string | null }, records: readonly WrittenRecord[] = []): Promise<void> {
  await ctx.db.atomic({
    operations: [
      { op: 'update', collection: 'importWaits', id: w.id, expectedVersion: w.version, patch },
      ...records.map((r) => ({ op: 'insert' as const, collection: 'importBooked' as const, data: { wait: w.id, startedBy: w.startedBy, collection: r.collection, record: r.id, recordVersion: r.version } })),
    ],
  })
}

/** Undoes what an imported row wrote: an absence, a balance's adjustments, or a waiting row with what the app booked for it. */
async function undo(ctx: Ctx, records: readonly WrittenRecord[]): Promise<void> {
  for (const r of records) {
    if (r.collection === 'importWaits') {
      const w = await ctx.db.collection('importWaits').get(r.id)
      if (!w) continue
      const known = await bookedFor(ctx, [w.id])
      const booked = (known.get(w.id) ?? []).map(written)
      if (booked.length) {
        if (await changedSince(ctx, booked)) throw conflict(sayIn(w.language, 'importChangedSinceBooked'))
        await undo(ctx, booked)
      }
      await dropWaits(ctx, [w], known)
    } else if (r.collection === 'absences') {
      const a = await ctx.db.collection('absences').get(r.id)
      if (!a) continue
      await ctx.db.collection('absences').delete(a.id)
      await queueSync(ctx, a.employment)
    } else if (r.collection === 'ledger') await ctx.db.collection('ledger').reverse(r.id, { note: 'Import undone' })
  }
}

/** Absences before balances, as HR imports them (a balance counts the absences), then in the order they were imported. */
const bookingOrder = (a: Waiting, b: Waiting) => (a.target === b.target ? 0 : a.target === 'absences' ? -1 : 1) || a.createdAt.localeCompare(b.createdAt) || a.line - b.line

/**
 * Books one row that waited for the person's account, as the app for the HR person who imported it, with the
 * import's rules as they stand now; what fails keeps its reason on the row (F3).
 */
async function book(ctx: Ctx, w: Waiting): Promise<void> {
  if (w.language) remember(w.run, w.language)
  const row: Row = { line: w.line, values: { ...((w.values ?? {}) as Record<string, unknown>) }, refs: { person: w.employment }, planned: [], texts: w.named ? { person: w.named } : {}, dryRun: false, existing: 'update', run: w.run, bookedBy: w.startedBy }
  const target = w.target === 'absences' ? absencesTarget : balancesTarget
  try {
    // `write` runs every rule `check` does, so the booking checks once.
    const done = await target.write(row, ctx)
    await settleWaiting(ctx, w, { state: done.status === 'skipped' ? 'skipped' : 'booked', reason: done.message ?? null }, done.records)
  } catch (e) {
    const reason = e instanceof OpenBaseError ? [e.message, ...(e.issues ?? [])].join(' · ') : sayIn(w.language, 'importBookFailed')
    await settleWaiting(ctx, w, { state: 'failed', reason: reason.slice(0, 2000) })
  }
}

/** The next waiting row of a person HR Core gave an account, then a timer for the one after: one row a run, as each costs a request's calls. */
async function bookNext(ctx: Ctx, employee: string): Promise<void> {
  const rows = await ctx.db.collection('importWaits').list({ where: { employee, state: 'waiting' }, limit: 500 })
  if (!rows.length) return
  const person = await formats(ctx).get(employee)
  if (typeof person?.account !== 'string' || !person.account) return
  const [next] = [...rows].sort(bookingOrder)
  await book(ctx, next!)
  if (rows.length > 1) await later(ctx, employee)
}

const later = (ctx: Ctx, employee: string) => ctx.timers.set({ trigger: 'bookWaiting', key: `book:${employee.split(':').pop() ?? employee}`.slice(0, 160), at: new Date(), data: { employee } })

/** HR Core linked an account to a person (first sign-in, or an account without mail HR made): rows waiting for it are booked. */
export const onEmployeeChanged = defineTrigger(app, { on: { contract: 'employee@1', event: 'changed' }, as: 'app', description: 'Books the imported absences and balances that waited for the person’s Openbase account' }, async (event, ctx) => {
  if (event.kind !== 'contract' || !event.ref) return
  // Most changes are not the account: one read, and the booking runs as a timer of its own.
  const [any] = await ctx.db.collection('importWaits').list({ where: { employee: event.ref, state: 'waiting' }, limit: 1 })
  if (any) await later(ctx, event.ref)
})

export const bookWaiting = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Books the next imported row that waited for the person’s Openbase account' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const employee = (event.data as { employee?: unknown } | null)?.employee
  if (typeof employee === 'string') await bookNext(ctx, employee)
})

/** The rows of the caller's imports that wait for people's accounts, or that the app could not book: of one run, or of every run. */
export const waitingRows = defineAction(
  app,
  {
    title: 'Imported rows waiting for sign-in',
    description: 'The absences and balances of the caller’s imports that wait for the person’s Openbase account, or were booked or refused when it came: of one import (run), else every one still waiting or refused. Each with its row in the file, the person as the file named them, its values, state and reason.',
    effect: 'read',
    input: { run: f.string({ maxLength: 60, label: 'Import' }) },
  },
  async (input, ctx) => {
    await allowed(ctx)
    const where = input.run ? { run: input.run } : { state: { in: ['waiting', 'failed'] } }
    const rows = await ctx.db.collection('importWaits').list({ where: where as never, limit: 500 })
    return {
      rows: [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.line - b.line).map((w) => ({ id: w.id, run: w.run, line: w.line, target: w.target, named: w.named ?? null, values: w.values ?? {}, state: w.state, reason: w.reason ?? null })),
    }
  },
)

export const leaveImport = defineImport(app, { targets: { absences: absencesTarget, balances: balancesTarget } })
