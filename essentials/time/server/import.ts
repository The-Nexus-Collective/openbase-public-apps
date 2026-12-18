import { f } from '@openbase/app-sdk'
import { defineAction, defineTrigger, OpenBaseError, pageSize } from '@openbase/app-sdk/server'
import { defineImport, type ImportLookup, type ImportRow, type ImportTarget, type ImportWritten, type WrittenRecord } from '@openbase/app-sdk/import'
import app from '../openbase.app'
import { employmentOf, quietly, text, type Employment } from '../shared/hr'
import { parseHours } from '../shared/hours'
import { PERSONIO_COLUMNS } from '../shared/personio'
import { strings, type Key } from '../shared/strings'
import { today } from '../shared/day'
import { zoneOfEmployment } from './zones'
import { nameFields, namedIn, personKey, personLookup, personOf } from './people-match'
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

/** The language of a run the app books rows of: the app does not read the person's runs. */
const remember = (run: string, language: string) => {
  if (runLanguages.size > 100) runLanguages.clear()
  runLanguages.set(run, language)
}

/**
 * What `check` worked out for a row of a run, which the `write` right after it in the same step uses instead of reading
 * it all again (the run checks each row once more before it writes it). Only for a run, never a dry run.
 */
const worked = new Map<string, unknown>()
function keep<T>(row: ImportRow, what: string, value: T): T {
  if (row.dryRun) return value
  if (worked.size > 200) worked.clear()
  worked.set(`${row.run}:${row.line}:${what}`, value)
  return value
}
async function reuse<T>(row: ImportRow, what: string, work: () => Promise<T>): Promise<T> {
  const key = `${row.run}:${row.line}:${what}`
  if (!worked.has(key)) return work()
  const value = worked.get(key) as T
  worked.delete(key)
  return value
}

/** A row's message in the language of the run. */
const say = async (ctx: Ctx, row: ImportRow, key: Key, vars?: Record<string, string | number>) => strings.for(await languageOfRun(ctx, row.run))(key, vars)

/** A message in a language, for a waiting row the app books after the run. */
const sayIn = (language: string | null | undefined, key: Key, vars?: Record<string, string | number>) => strings.for(language ?? 'en')(key, vars)

/** A row as the import gives it, or as the app books a waiting one: then `waited` is set. */
type Row = ImportRow & { waited?: boolean }

/** The employment a person cell names, as Time found it before HR Core's identify: a work email (the running one, else the latest) or a personnel number. */
const findEmployment: Lookup['find'] = async (values, ctx) => {
  const r = reader(ctx as Ctx)
  const out = new Map<string, string>()
  for (const v of values) {
    const jobs: Employment[] = []
    if (v.includes('@')) {
      const people = (await quietly(() => r.list('employee@1', { where: { workEmail: lower(v) }, limit: 5 }), { items: [] })).items
      for (const p of people) jobs.push(...(await quietly(() => r.list('employment@1', { where: { employee: p.ref }, limit: 20 }), { items: [] })).items.map(employmentOf))
    } else {
      // A personnel number of several legal entities names nobody here: the row says so (personOf).
      const numbered = (await quietly(() => r.list('employment@1', { where: { personnelNumber: v.trim() }, limit: 2 }), { items: [] })).items.map(employmentOf)
      if (numbered.length === 1) jobs.push(...numbered)
    }
    const running = jobs.filter((j) => !j.exitDate)
    const only = running.length ? running : jobs
    if (only.length === 1) out.set(v, only[0]!.ref)
  }
  return out
}

/** Bookings that still count: not reversed and not reversing. */
function standing(rows: readonly Rec<'account'>[]): Rec<'account'>[] {
  const reversed = new Set(rows.map((r) => (r as Rec<'account'> & { reverses?: string | null }).reverses).filter((x): x is string => Boolean(x)))
  return rows.filter((r) => !reversed.has(r.id) && !(r as Rec<'account'> & { reverses?: string | null }).reverses)
}

/**
 * What a row would book: the person's account, the hours and day, and an opening balance the account already has.
 * `person` is null when HR Core knows the person but they have no Openbase account yet: then the row waits for it (F3).
 */
async function plan(row: Row, ctx: Ctx) {
  const ref = row.refs.person
  const job = ref ? await quietly(() => reader(ctx).get(ref), null) : null
  if (!job || job.format !== 'employment@1') throw notFound('Employment')
  const employeeRef = text(job.employee)
  const employee = employeeRef ? await quietly(() => reader(ctx).get(employeeRef), null) : null
  const person = text(employee?.account)
  if (!person && (row.waited || !employeeRef)) throw conflict(await say(ctx, row, 'importNoAccount'))
  const hours = parseHours(String(row.values.hours ?? ''))
  if (hours === null) throw invalid(await say(ctx, row, 'importNotHours', { value: String(row.values.hours ?? '') }))
  if (Math.abs(hours) > 2000) throw invalid(await say(ctx, row, 'importHoursRange'))
  const e = employmentOf(job)
  // A report of the earlier tool gives the balance at its end, often without a day of its own: then it stands today.
  const date = typeof row.values.date === 'string' ? row.values.date : today(await zoneOfEmployment(ctx, ref, e.legalEntity))
  if (e.startDate && date < e.startDate) throw invalid(await say(ctx, row, 'importBeforeStart', { day: e.startDate }))
  const [had] = person ? standing(await ctx.db.collection('account').list({ where: { employment: ref!, kind: 'opening' }, limit: 5 })) : []
  const waiting = person ? null : await waitingOf(ctx, ref!)
  return { person, employee: employeeRef!, employment: ref!, legalEntity: e.legalEntity, hours, date, had: had ?? null, waiting }
}

/** A row waiting for the same account, from this or an earlier import: one opening balance per account, waiting or booked. */
async function waitingOf(ctx: Ctx, employment: string): Promise<Rec<'importWaits'> | null> {
  const [w] = await ctx.db.collection('importWaits').list({ where: { employment, state: 'waiting' }, limit: 1 })
  return w ?? null
}

/** Whether a waiting row books the same balance: the same hours on the same day. */
const sameAs = (w: Rec<'importWaits'>, p: { hours: number; date: string }) => {
  const v = (w.values ?? {}) as Record<string, unknown>
  return Math.abs((parseHours(String(v.hours ?? '')) ?? Number.NaN) - p.hours) < 0.005 && v.date === p.date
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
    person: { input: f.string({ maxLength: 320 }), labels: L('importPerson'), hints: L('importPersonHint'), aliases: ['Person', 'Osoba', 'Employee', 'Email', 'Work email', 'Personnel number', 'Mitarbeiter', 'E-Mail', 'Personalnummer', 'Pracownik', ...PERSONIO_COLUMNS.person], lookup: 'person' },
    ...nameFields({ entity: L('importLegalEntity'), entityHint: L('importLegalEntityHint'), first: L('importFirstName'), last: L('importLastName'), born: L('importBirthDate'), hint: L('importNameHint') }),
    hours: { input: f.string({ maxLength: 20 }), labels: L('importHours'), hints: L('importHoursHint'), aliases: ['Balance', 'Overtime balance', 'Saldo', 'Überstunden', 'Nadgodziny', ...PERSONIO_COLUMNS.hours] },
    date: { input: f.date(), labels: L('importDate'), aliases: ['As of', 'Date', 'Stichtag', 'Datum', 'Stand', 'Na dzień', ...PERSONIO_COLUMNS.date] },
    note: { input: f.text({ maxLength: 1000 }), labels: L('note'), aliases: ['Comment', 'Kommentar', 'Notiz', 'Uwagi'] },
  },
  lookups: { person: personLookup(L('importPerson'), findEmployment) },
  needs: [['person', 'lastName'], ['hours']],
  key: (v, texts) => personKey(v, texts) || null,
  allowed: async (ctx) => requirePayroll(ctx as Ctx),
  async check(row, ctx) {
    // A people list with the overtime account as a column leaves it empty for someone whose time is not tracked.
    if (row.values.hours === undefined) return 'skip'
    await personOf(ctx as Ctx, row, (key, vars) => say(ctx as Ctx, row, key, vars))
    const p = keep(row, 'plan', await plan(row, ctx as Ctx))
    if (!p.person) {
      // The dry run says the balance waits for the person's account, or waits already.
      if (!p.waiting) return { status: 'create', message: await say(ctx as Ctx, row, 'importWaitsForAccount') }
      if (sameAs(p.waiting, p)) return { status: 'skip', message: await say(ctx as Ctx, row, 'importAlreadyWaits') }
      throw conflict(await say(ctx as Ctx, row, 'importOpeningWaitsOther'))
    }
    if (!p.had) return 'create'
    if (Math.abs(p.had.hours - p.hours) < 0.005 && p.had.date === p.date) return 'skip'
    throw conflict(await say(ctx as Ctx, row, 'importOpeningExists'))
  },
  async write(row, c) {
    const ctx = c as Ctx
    if (row.values.hours === undefined) return { status: 'skipped', message: await say(ctx, row, 'importNoHours') }
    await personOf(ctx, row, (key, vars) => say(ctx, row, key, vars))
    const p = await reuse(row, 'plan', () => plan(row, ctx))
    if (!p.person) return wait(ctx, row, p)
    if (p.had) return { status: 'skipped', message: await say(ctx, row, 'importOpeningShown') }
    const note = (typeof row.values.note === 'string' && row.values.note.trim()) || (await say(ctx, row, 'importOpeningNote'))
    const [made] = await ctx.db.collection('account').post([{ person: p.person, employment: p.employment, kind: 'opening', hours: p.hours, date: p.date, factor: null, note, hrTeam: await hrTeamFor(ctx, p.legalEntity) }])
    return { status: 'created', records: [{ collection: 'account', id: made!.id, version: made!.version }] }
  },
  async reverse(records, c) {
    await undo(c as Ctx, records)
  },
}

/** Keeps a row whose person has no Openbase account yet (F3), with the values it books and the file's name for the person. */
async function wait(ctx: Ctx, row: Row, p: Awaited<ReturnType<typeof plan>>): Promise<ImportWritten> {
  const language = await languageOfRun(ctx, row.run)
  if (p.waiting) return { status: 'skipped', message: sayIn(language, 'importAlreadyWaits') }
  // The day is the one the import gave it (the file's, else the day HR imported), not the day of the sign-in.
  const values = { hours: row.values.hours, date: p.date, ...(row.values.note !== undefined ? { note: row.values.note } : {}) }
  const made = await ctx.db.collection('importWaits').insert({ run: row.run, startedBy: ctx.user.id, line: row.line, employee: p.employee, employment: p.employment, named: namedIn(row), values, language, state: 'waiting' })
  return { status: 'created', records: [{ collection: 'importWaits', id: made.id, version: made.version }], message: sayIn(language, 'importWaitsForAccount') }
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

/** Undoes what an imported row wrote: an opening balance, or a waiting row with the balance the app booked for it. */
async function undo(ctx: Ctx, records: readonly WrittenRecord[]): Promise<void> {
  for (const r of records) {
    if (r.collection === 'importWaits') {
      const w = await ctx.db.collection('importWaits').get(r.id)
      if (!w) continue
      const known = await bookedFor(ctx, [w.id])
      await undo(ctx, (known.get(w.id) ?? []).map(written))
      await dropWaits(ctx, [w], known)
    } else if (r.collection === 'account') await ctx.db.collection('account').reverse(r.id, { note: 'Import undone' })
  }
}

/**
 * Books the opening balances that waited for a person's Openbase account, as the app, with the import's rules as they
 * stand now; one that fails keeps its reason on the row (F3). A person has one or a few: one per employment.
 */
async function bookWaiting(ctx: Ctx, employee: string): Promise<void> {
  const rows = await ctx.db.collection('importWaits').list({ where: { employee, state: 'waiting' }, limit: pageSize(ctx, 20) })
  if (!rows.length) return
  const person = await quietly(() => reader(ctx).get(employee), null)
  if (!text(person?.account)) return
  for (const w of [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.line - b.line)) {
    if (w.language) remember(w.run, w.language)
    const row: Row = { line: w.line, values: { ...((w.values ?? {}) as Record<string, unknown>) }, refs: { person: w.employment }, planned: [], texts: w.named ? { person: w.named } : {}, dryRun: false, existing: 'update', run: w.run, waited: true }
    try {
      // `write` runs every rule `check` does but the refusal of another opening balance, which it skips: the booking checks both.
      await balancesTarget.check!(row, ctx)
      const done = await balancesTarget.write(row, ctx)
      await settleWaiting(ctx, w, { state: done.status === 'skipped' ? 'skipped' : 'booked', reason: done.message ?? null }, done.records)
    } catch (e) {
      const reason = e instanceof OpenBaseError ? [e.message, ...(e.issues ?? [])].join(' · ') : sayIn(w.language, 'importBookFailed')
      await settleWaiting(ctx, w, { state: 'failed', reason: reason.slice(0, 2000) })
    }
  }
}

/** HR Core linked an account to a person (first sign-in, or an account without mail HR made): opening balances waiting for it are booked. */
export const onEmployeeChanged = defineTrigger(app, { on: { contract: 'employee@1', event: 'changed' }, as: 'app', description: 'Books the imported opening balances that waited for the person’s Openbase account' }, async (event, ctx) => {
  if (event.kind === 'contract' && event.ref) await bookWaiting(ctx, event.ref)
})

/** The rows of the caller's imports that wait for people's accounts, or that the app could not book: of one run, or of every run. */
export const waitingRows = defineAction(
  app,
  {
    title: 'Imported balances waiting for sign-in',
    description: 'The opening balances of the caller’s imports that wait for the person’s Openbase account, or were booked or refused when it came: of one import (run), else every one still waiting or refused. Each with its row in the file, the person as the file named them, its values, state and reason.',
    effect: 'read',
    input: { run: f.string({ maxLength: 60, label: 'Import' }) },
  },
  async (input, ctx) => {
    await requirePayroll(ctx)
    const where = input.run ? { run: input.run } : { state: { in: ['waiting', 'failed'] } }
    const rows = await ctx.db.collection('importWaits').list({ where: where as never, limit: 500 })
    return {
      rows: [...rows].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.line - b.line).map((w) => ({ id: w.id, run: w.run, line: w.line, named: w.named ?? null, values: w.values ?? {}, state: w.state, reason: w.reason ?? null })),
    }
  },
)

export const timeImport = defineImport(app, { targets: { balances: balancesTarget } })
