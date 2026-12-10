import { f } from '@openbase/app-sdk'
import { defineImport, type ImportLookup, type ImportRow, type ImportTarget } from '@openbase/app-sdk/import'
import app from '../openbase.app'
import { employmentOf, quietly, text, type Employment } from '../shared/hr'
import { parseHours } from '../shared/hours'
import { PERSONIO_COLUMNS } from '../shared/personio'
import { strings, type Key } from '../shared/strings'
import { today } from '../shared/day'
import { zoneOfEmployment } from './zones'
import { conflict, hrTeamFor, invalid, notFound, reader, requirePayroll, type Collections, type Ctx, type Rec } from './model'

type Target = ImportTarget<Collections>
type Lookup = ImportLookup<Collections>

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

/** The employment a person cell names: a work email (the running one, else the latest) or a personnel number. */
const findEmployment: Lookup['find'] = async (values, ctx) => {
  const r = reader(ctx as Ctx)
  const out = new Map<string, string>()
  for (const v of values) {
    const jobs: Employment[] = []
    if (v.includes('@')) {
      const people = (await quietly(() => r.list('employee@1', { where: { workEmail: lower(v) }, limit: 5 }), { items: [] })).items
      for (const p of people) jobs.push(...(await quietly(() => r.list('employment@1', { where: { employee: p.ref }, limit: 20 }), { items: [] })).items.map(employmentOf))
    } else jobs.push(...(await quietly(() => r.list('employment@1', { where: { personnelNumber: v.trim() }, limit: 5 }), { items: [] })).items.map(employmentOf))
    const running = jobs.find((j) => !j.exitDate) ?? [...jobs].sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''))[0]
    if (running) out.set(v, running.ref)
  }
  return out
}

/** Bookings that still count: not reversed and not reversing. */
function standing(rows: readonly Rec<'account'>[]): Rec<'account'>[] {
  const reversed = new Set(rows.map((r) => (r as Rec<'account'> & { reverses?: string | null }).reverses).filter((x): x is string => Boolean(x)))
  return rows.filter((r) => !reversed.has(r.id) && !(r as Rec<'account'> & { reverses?: string | null }).reverses)
}

/** What a row would book: the person's account, the hours and day, and an opening balance the account already has. */
async function plan(row: ImportRow, ctx: Ctx) {
  const ref = row.refs.person
  const job = ref ? await quietly(() => reader(ctx).get(ref), null) : null
  if (!job || job.format !== 'employment@1') throw notFound('Employment')
  const employee = text(job.employee) ? await quietly(() => reader(ctx).get(text(job.employee)!), null) : null
  const person = text(employee?.account)
  if (!person) throw conflict(await say(ctx, row, 'importNoAccount'))
  const hours = parseHours(String(row.values.hours ?? ''))
  if (hours === null) throw invalid(await say(ctx, row, 'importNotHours', { value: String(row.values.hours ?? '') }))
  if (Math.abs(hours) > 2000) throw invalid(await say(ctx, row, 'importHoursRange'))
  const e = employmentOf(job)
  // A report of the earlier tool gives the balance at its end, often without a day of its own: then it stands today.
  const date = typeof row.values.date === 'string' ? row.values.date : today(await zoneOfEmployment(ctx, ref, e.legalEntity))
  if (e.startDate && date < e.startDate) throw invalid(await say(ctx, row, 'importBeforeStart', { day: e.startDate }))
  const [had] = standing(await ctx.db.collection('account').list({ where: { employment: ref!, kind: 'opening' }, limit: 5 }))
  return { person, employment: ref!, legalEntity: e.legalEntity, hours, date, had: had ?? null }
}

/**
 * Opening overtime balances at go-live (T11, ADR 0014): what the earlier
 * tool shows per person on a day, booked as the account's opening balance
 * with its note, as HR books it by hand. An account has one opening balance;
 * a row with the same hours is skipped, another one is refused until HR
 * reverses the first. The time records themselves stay in the earlier tool
 * (T1).
 */
const balancesTarget: Target = {
  labels: L('importBalances'),
  fields: {
    person: { input: f.string({ maxLength: 320 }), labels: L('importPerson'), hints: L('importPersonHint'), aliases: ['Employee', 'Email', 'Work email', 'Personnel number', 'Mitarbeiter', 'E-Mail', 'Personalnummer', 'Pracownik', ...PERSONIO_COLUMNS.person], lookup: 'person' },
    hours: { input: f.string({ maxLength: 20 }), labels: L('importHours'), hints: L('importHoursHint'), aliases: ['Balance', 'Overtime balance', 'Saldo', 'Überstunden', 'Nadgodziny', ...PERSONIO_COLUMNS.hours] },
    date: { input: f.date(), labels: L('importDate'), aliases: ['As of', 'Date', 'Stichtag', 'Datum', 'Stand', 'Na dzień', ...PERSONIO_COLUMNS.date] },
    note: { input: f.text({ maxLength: 1000 }), labels: L('note'), aliases: ['Comment', 'Kommentar', 'Notiz', 'Uwagi'] },
  },
  lookups: { person: { labels: L('importPerson'), find: findEmployment } },
  needs: [['person'], ['hours']],
  key: (_v, texts) => (texts.person ? lower(texts.person) : null),
  allowed: async (ctx) => requirePayroll(ctx as Ctx),
  async check(row, ctx) {
    const p = await plan(row, ctx as Ctx)
    if (!p.had) return 'create'
    if (Math.abs(p.had.hours - p.hours) < 0.005 && p.had.date === p.date) return 'skip'
    throw conflict(await say(ctx as Ctx, row, 'importOpeningExists'))
  },
  async write(row, c) {
    const ctx = c as Ctx
    const p = await plan(row, ctx)
    if (p.had) return { status: 'skipped', message: await say(ctx, row, 'importOpeningShown') }
    const note = (typeof row.values.note === 'string' && row.values.note.trim()) || (await say(ctx, row, 'importOpeningNote'))
    const [made] = await ctx.db.collection('account').post([{ person: p.person, employment: p.employment, kind: 'opening', hours: p.hours, date: p.date, factor: null, note, hrTeam: await hrTeamFor(ctx, p.legalEntity) }])
    return { status: 'created', records: [{ collection: 'account', id: made!.id, version: made!.version }] }
  },
  async reverse(records, c) {
    for (const r of records) await (c as Ctx).db.collection('account').reverse(r.id, { note: 'Import undone' })
  },
}

export const timeImport = defineImport(app, { targets: { balances: balancesTarget } })
