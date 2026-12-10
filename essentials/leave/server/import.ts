import { f } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { defineImport, type ImportLookup, type ImportRow, type ImportTarget } from '@openbase/app-sdk/import'
import app from '../openbase.app'
import { round } from '../rules/core'
import { ANNUAL, PARTS, type Part } from '../shared/catalog'
import { PERSONIO_COLUMNS as P, PERSONIO_TYPES, folded, personioStatus } from '../shared/personio'
import { strings, type Key } from '../shared/strings'
import { prepareAbsence, queueSync, typesOf } from './absences'
import { accountLines, stateOf } from './account'
import { accountOf, countryOf, formats, getEmployment } from './hr'
import { conflict, forbidden, invalid, isHr, listAll, notFound, type Collections, type Ctx } from './model'
import { dayOf } from './zones'

type Target = ImportTarget<Collections>
type Lookup = ImportLookup<Collections>

/** A label in every language, from the strings. */
const L = (key: Key) => strings.byLanguage(key)

const lower = (v: string) => v.trim().toLowerCase()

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

/** A row's message in the language of the run. */
const say = async (ctx: Ctx, row: ImportRow, key: Key, vars?: Record<string, string | number>) => strings.for(await languageOfRun(ctx, row.run))(key, vars)

/** Only HR for leave imports (ADR 0014; L23). */
async function allowed(ctx: Ctx): Promise<void> {
  if (!(await isHr(ctx))) throw forbidden('Only HR for leave imports balances and absences')
}

/** The employment a person cell names: a work email (their running employment) or a personnel number. */
const findEmployment: Lookup['find'] = async (values, ctx) => {
  const out = new Map<string, string>()
  for (const v of values) {
    if (v.includes('@')) {
      const exact = (await formats(ctx).list('employee@1', { where: { workEmail: v.trim() }, limit: 5 })).items
      const people = exact.length ? exact : (await formats(ctx).list('employee@1', { where: { workEmail: lower(v) }, limit: 5 })).items
      for (const p of people) {
        const jobs = (await formats(ctx).list('employment@1', { where: { employee: p.ref }, limit: 20 })).items
        const running = jobs.find((j) => !j.exitDate) ?? jobs[jobs.length - 1]
        if (running) out.set(v, running.ref)
      }
    } else {
      const [job] = (await formats(ctx).list('employment@1', { where: { personnelNumber: v.trim() }, limit: 1 })).items
      if (job) out.set(v, job.ref)
    }
  }
  return out
}

const person: Lookup = { labels: L('person'), find: findEmployment }

/** The Openbase account of the row's employment, or the row is refused. */
async function rowAccount(ctx: Ctx, row: ImportRow): Promise<{ ref: string; person: string }> {
  const employment = row.refs.person
  const e = employment ? await getEmployment(ctx, employment) : null
  if (!e) throw notFound('Employment')
  const account = await accountOf(ctx, e)
  if (!account) throw conflict(await say(ctx, row, 'importNoAccount'))
  return { ref: e.ref, person: account }
}

/** A type cell: the type's key, or its name in any language, or a company type's own name. */
async function typeOfCell(ctx: Ctx, employment: string, cell: string, row?: ImportRow): Promise<string> {
  const e = await getEmployment(ctx, employment)
  const types = await typesOf(ctx, e ? await countryOf(ctx, e.legalEntity) : null)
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

const absencesTarget: Target = {
  labels: L('importAbsences'),
  fields: {
    person: { input: f.string({ maxLength: 320 }), labels: L('person'), aliases: ['Employee', 'Email', 'Personnel number', 'Mitarbeiter', 'Personalnummer', 'Pracownik', ...P.person], lookup: 'person' },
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
  needs: [['person'], ['type'], ['startDate']],
  key: (v, texts) => `${texts.person ?? ''}|${String(v.type ?? '')}|${String(v.startDate ?? '')}|${String(v.endDate ?? v.startDate ?? '')}`,
  allowed,
  check: async (row, ctx) => {
    if (await notApproved(row, ctx as Ctx)) return 'skip'
    const p = await plan(row, ctx)
    return p.existing ? 'skip' : 'create'
  },
  write: async (row, ctx) => {
    const status = await notApproved(row, ctx as Ctx)
    if (status) return { status: 'skipped', message: await say(ctx as Ctx, row, 'importNotApproved', { status }) }
    const p = await plan(row, ctx)
    if (p.existing) return { status: 'skipped', message: await say(ctx as Ctx, row, 'importAlreadyThere') }
    const made = await ctx.db.collection('absences').insert(p.data)
    const given = typeof row.values.days === 'number' ? row.values.days : null
    const counted = typeof (made as { amount?: unknown }).amount === 'number' ? (made as { amount: number }).amount : null
    // The earlier tool's own count is not taken over: HR Leave counts by its rules, and says where the two differ.
    const message = given !== null && counted !== null && Math.abs(given - counted) > 1e-6 ? await say(ctx as Ctx, row, 'importCountsDiffer', { counted, given }) : undefined
    return { status: 'created', records: [{ collection: 'absences', id: made.id, version: made.version }], ...(message ? { message } : {}) }
  },
  reverse: async (records, ctx) => {
    for (const r of records) {
      const a = await ctx.db.collection('absences').get(r.id)
      if (!a) continue
      await ctx.db.collection('absences').delete(a.id)
      await queueSync(ctx, a.employment)
    }
  },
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
async function plan(row: ImportRow, ctx: Ctx) {
  const { ref, person: account } = await rowAccount(ctx, row)
  const startDate = String(row.values.startDate ?? '')
  const endDate = String(row.values.endDate ?? startDate)
  const type = await typeOfCell(ctx, ref, String(row.values.type ?? ''), row)
  const same = (await listAll(ctx, 'absences', { person: account, startDate })).find((a) => a.endDate === endDate && (a.healthType || a.type) === type && a.state !== 'withdrawn' && a.state !== 'rejected')
  if (same) return { existing: true as const, data: null as never }
  const { data } = await prepareAbsence(
    { type, startDate, endDate, half: halfOf(row), comment: (row.values.comment as string | undefined) ?? null, person: account, employment: ref },
    ctx,
  )
  return { existing: false as const, data }
}

/**
 * Opening balances at go-live (L23, ADR 0014): what the earlier tool says is left per leave year and part. Leave
 * posts the difference to what its own rules and the imported absences give, as an adjustment with a reason, so
 * the account starts where the old one ended. Import the absences first.
 */
const balancesTarget: Target = {
  labels: L('importBalances'),
  fields: {
    person: { input: f.string({ maxLength: 320 }), labels: L('person'), aliases: ['Employee', 'Email', 'Personnel number', 'Mitarbeiter', 'Personalnummer', 'Pracownik', ...P.person], lookup: 'person' },
    year: { input: f.number({ integer: true, min: 2000, max: 2200 }), labels: L('year'), hints: L('importYearHint'), aliases: ['Leave year', 'Urlaubsjahr', 'Rok', ...P.year] },
    asOf: { input: f.date(), labels: L('importAsOf'), aliases: [...P.asOf] },
    type: { input: f.string({ maxLength: 100 }), labels: L('type'), hints: L('importBalanceTypeHint'), aliases: [...P.type] },
    part: { input: f.enum(PARTS), labels: L('part') },
    left: { input: f.number({ min: -366 * 24, max: 366 * 24 }), labels: L('left'), aliases: ['Balance', 'Remaining', 'Resturlaub', 'Saldo', 'Pozostało', ...P.left] },
    note: { input: f.text({ maxLength: 500 }), labels: L('note') },
  },
  lookups: { person },
  needs: [['person'], ['left']],
  key: (v, texts) => `${texts.person ?? ''}|${String(v.year ?? v.asOf ?? '')}|${String(v.type ?? '')}|${String(v.part ?? 'statutory')}`,
  allowed,
  check: async (row, ctx) => {
    if (await otherType(row, ctx)) return 'skip'
    const b = await balance(row, ctx)
    return Math.abs(b.diff) < 1e-6 ? 'skip' : b.opened ? 'update' : 'create'
  },
  write: async (row, ctx) => {
    const other = await otherType(row, ctx)
    if (other) return { status: 'skipped', message: await say(ctx as Ctx, row, 'importOtherBalance', { type: other }) }
    const b = await balance(row, ctx)
    if (Math.abs(b.diff) < 1e-6) return { status: 'skipped', message: await say(ctx as Ctx, row, 'importBalanceShown') }
    const note = (row.values.note as string | undefined)?.trim() || 'Balance at go-live, imported'
    const made = await ctx.db.collection('ledger').post(
      b.posts.map((p) => ({ person: b.person, employment: b.ref, account: ANNUAL, year: b.year, part: p.part, kind: 'adjustment' as const, amount: p.amount, unit: b.unit, label: 'opening', rule: 'core.L23.opening', keys: null, absence: null, on: null, note })),
    )
    return { status: b.opened ? 'updated' : 'created', records: made.map((m) => ({ collection: 'ledger', id: m.id, version: m.version })) }
  },
  reverse: async (records, ctx) => {
    for (const r of records) await ctx.db.collection('ledger').reverse(r.id, { note: 'Import undone' })
  },
}

/** A balance row of another type than vacation (an export of every account lists them all): its type, else null. */
async function otherType(row: ImportRow, ctx: Ctx): Promise<string | null> {
  const cell = typeof row.values.type === 'string' ? row.values.type.trim() : ''
  if (!cell || !row.refs.person) return null
  const key = await typeOfCell(ctx, row.refs.person, cell).catch(() => null)
  return key === 'vacation' ? null : cell
}

/**
 * What a balance row posts. With a part, the difference on that part. Without one (Personio and most tools show one
 * total per year), the difference to the year's total: less is taken from the statutory part first, as leave is
 * used, then the contractual and the company part; more goes to the statutory part.
 */
async function balance(row: ImportRow, ctx: Ctx) {
  const { ref, person: account } = await rowAccount(ctx, row)
  const e = await getEmployment(ctx, ref)
  if (!e) throw notFound('Employment')
  const state = await stateOf(ctx, e)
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

export const leaveImport = defineImport(app, { targets: { absences: absencesTarget, balances: balancesTarget } })
