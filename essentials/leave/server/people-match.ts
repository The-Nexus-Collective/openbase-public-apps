import { f } from '@openbase/app-sdk'
import { OpenBaseError, pageSize } from '@openbase/app-sdk/server'
import { coerceCell, formatFor, IMPORT_LIMITS, lineOf, readTable, type ImportField, type ImportLookup, type ImportRow, type Labels, type ValueFormat } from '@openbase/app-sdk/import'
import type { Collections, Ctx } from './model'

/*
 * How an import row names a person of HR Core (Till, 2026-12-18): by personnel number, by work email, or by first name,
 * last name and date of birth together, for people who have neither (warehouse staff). HR Core matches them in its
 * `identify` action of employment@1, a page of rows a call, and answers employments only: dates of birth never leave
 * HR Core and are never read here. A legal entity column narrows each of them: personnel numbers are unique only within
 * a legal entity (two companies of a group may both have a 00001). Several matches refuse the row, never the first of
 * them. The same file in Leave, Time and Payroll data.
 */

type Named = { key: string; personnelNumber?: string; workEmail?: string; firstName?: string; lastName?: string; name?: string; dateOfBirth?: string; legalEntity?: string }
type Identified = { key: string; found: 'one' | 'none' | 'several' | 'unknownEntity'; employment?: string }
type Answer = { items: Identified[]; birthDates: boolean }
type Identify = { call(format: 'employment@1', action: 'identify', input: { people: Named[] }): Promise<{ status: string; result?: Answer }> }

export type PersonMessage =
  | 'importPersonNotFound'
  | 'importPersonNotInEntity'
  | 'importPersonSeveral'
  | 'importNumberSeveral'
  | 'importEntityUnknown'
  | 'importPersonMissing'
  | 'importNameBoth'
  | 'importNameNeedsBirth'
  | 'importNameNobody'
  | 'importNameSeveral'
  | 'importNameNoRight'

/** The most people HR Core's identify takes a call. */
const MAX = 100

/** Column names other files give the name columns, in every language and as Personio exports them. */
export const NAME_ALIASES = {
  firstName: ['Vorname', 'Vorname (bürgerlich)', 'First name', 'Given name', 'Imię', 'Fornavn'],
  lastName: ['Nachname', 'Nachname (bürgerlich)', 'Familienname', 'Last name', 'Surname', 'Family name', 'Nazwisko', 'Etternavn'],
  birthDate: ['Geburtsdatum', 'Geburtstag', 'Date of birth', 'Birth date', 'Birthday', 'Data urodzenia', 'Fødselsdato'],
  // Personio's names of the legal entity column first (as HR Core's people import reads them), then every language's.
  legalEntity: ['Rechtliche Einheit', 'Juristische Person', 'Subunternehmen', 'Legal entity', 'Subcompany', 'Gesellschaft', 'Firma', 'Arbeitgeber', 'Company', 'Employer', 'Podmiot prawny', 'Spółka', 'Pracodawca', 'Juridisk enhet', 'Selskap', 'Arbeidsgiver'],
} as const

/** The columns after the person column: the legal entity, then first name, last name and date of birth for people named by name. */
export function nameFields(labels: { entity: Labels; entityHint: Labels; first: Labels; last: Labels; born: Labels; hint: Labels }): Record<'legalEntity' | 'firstName' | 'lastName' | 'birthDate', ImportField> {
  return {
    legalEntity: { input: f.string({ maxLength: 200 }), labels: labels.entity, hints: labels.entityHint, aliases: [...NAME_ALIASES.legalEntity] },
    firstName: { input: f.string({ maxLength: 100 }), labels: labels.first, hints: labels.hint, aliases: [...NAME_ALIASES.firstName] },
    lastName: { input: f.string({ maxLength: 100 }), labels: labels.last, hints: labels.hint, aliases: [...NAME_ALIASES.lastName] },
    birthDate: { input: f.date(), labels: labels.born, hints: labels.hint, aliases: [...NAME_ALIASES.birthDate] },
  }
}

/** What a person cell holds: a work email, a name (letters and no digit), else a personnel number. */
export const kindOf = (v: string): 'email' | 'name' | 'number' => (v.includes('@') ? 'email' : /\p{L}/u.test(v) && !/\d/.test(v) ? 'name' : 'number')

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/** A row's key part for the person: the cell, else the name with the date of birth, so two people of one name stay apart. */
export function personKey(values: Readonly<Record<string, unknown>>, texts: Readonly<Record<string, string>>): string {
  const who = texts.person ? texts.person.trim() : [str(values.firstName), str(values.lastName), str(values.birthDate)].join(' ').trim()
  return [who, str(values.legalEntity)].filter(Boolean).join(' @ ').toLowerCase()
}

/** How the person of a row was named in the file, for a row kept to book later. */
export const namedIn = (row: ImportRow): string | null => (row.texts.person ?? (`${str(row.values.firstName)} ${str(row.values.lastName)}`.trim() || null))?.slice(0, 320) ?? null

/** HR Core's answer, or null where its identify is not there (an older HR Core) or refuses: then the app reads as before. */
async function ask(ctx: Ctx, people: Named[]): Promise<Answer | null> {
  const items: Identified[] = []
  let birthDates = true
  for (let i = 0; i < people.length; i += MAX) {
    const res = await (ctx.formats as unknown as Identify).call('employment@1', 'identify', { people: people.slice(i, i + MAX) }).catch((e: unknown) => {
      if (e instanceof OpenBaseError) return null
      throw e
    })
    if (res?.status !== 'ok' || !res.result) return null
    items.push(...res.result.items)
    birthDates &&= res.result.birthDates
  }
  return { items, birthDates }
}

/** Personnel numbers HR Core found more than once, per step (one context a step), for the row's message. */
const severalOf = new WeakMap<object, Set<string>>()

/**
 * The person lookup: personnel numbers and work emails, one question to HR Core a step. A cell HR Core does not
 * know is kept (`free`), so the row says why (`personOf`), and a name waits for the date of birth beside it.
 * `before` is how the app found people before HR Core answered identify, for an HR Core that does not yet.
 */
export function personLookup(labels: Labels, before: ImportLookup<Collections>['find']): ImportLookup<Collections> {
  return {
    labels,
    free: true,
    find: async (values, c) => {
      const ctx = c as Ctx
      const asked = values.filter((v) => kindOf(v) !== 'name')
      if (!asked.length) return new Map()
      const answer = await ask(ctx, asked.map((v) => (kindOf(v) === 'email' ? { key: v, workEmail: v } : { key: v, personnelNumber: v })))
      if (!answer) return before(asked, ctx)
      severalOf.set(ctx, new Set(answer.items.filter((i) => i.found === 'several').map((i) => i.key)))
      return new Map(answer.items.flatMap((i) => (i.found === 'one' && i.employment ? [[i.key, i.employment] as const] : [])))
    },
  }
}

type Run = { source?: { id: string } | null; headerRow?: number | null; mapping?: Record<string, number> | null; options?: { format?: Partial<ValueFormat> } | null; language?: string | null }
type FileNames = { lines: number[]; named: Map<number, Named> }

const BORN: ImportField = { input: f.date(), labels: { en: 'Date of birth' } }
const files = new WeakMap<object, Map<string, Promise<FileNames>>>()
const pages = new WeakMap<object, Map<string, Promise<Answer | null>>>()

const keyOf = (line: number) => `line:${line}`

/**
 * What a row of the file asks HR Core on its page: a name with its date of birth, or a personnel number or work email
 * with a legal entity (without one the person lookup asked already). Null for a row the page need not ask about.
 */
function tupleOf(line: number, cell: string, first: string, last: string, born: string | null, entity: string): Named | null {
  const key = keyOf(line)
  const at = entity ? { legalEntity: entity } : {}
  if (cell && kindOf(cell) !== 'name') return entity ? { key, ...(kindOf(cell) === 'email' ? { workEmail: cell } : { personnelNumber: cell }), ...at } : null
  if (!born) return null
  if (first && last) return { key, firstName: first, lastName: last, dateOfBirth: born, ...at }
  if (!first && !last && cell) return { key, name: cell, dateOfBirth: born, ...at }
  return null
}

/** The rows of the run's file the page asks about, read once a step: names, dates of birth and legal entities only, in memory, never kept. */
function fileOf(ctx: Ctx, run: string): Promise<FileNames> {
  let known = files.get(ctx)
  if (!known) files.set(ctx, (known = new Map()))
  let read = known.get(run)
  if (!read) {
    read = (async () => {
      const r = (await ctx.db.collection('importRuns').get(run)) as Run | null
      if (!r?.source?.id) return { lines: [], named: new Map() }
      const { bytes } = await ctx.files.read(r.source.id)
      const sheet = readTable(bytes, { headerRow: r.headerRow ?? undefined })
      const mapping = r.mapping ?? {}
      const format = { ...formatFor(r.language ?? 'en'), ...(r.options?.format ?? {}) }
      const cell = (cells: readonly string[], k: string) => (mapping[k] !== undefined && mapping[k]! >= 0 ? (cells[mapping[k]!] ?? '').trim() : '')
      const lines = sheet.rows.map((_, i) => lineOf(sheet, i))
      const named = new Map<number, Named>()
      sheet.rows.forEach((cells, i) => {
        const born = coerceCell(cell(cells, 'birthDate'), BORN, format)
        const n = tupleOf(lines[i]!, cell(cells, 'person'), cell(cells, 'firstName'), cell(cells, 'lastName'), born && 'value' in born ? String(born.value) : null, cell(cells, 'legalEntity'))
        if (n) named.set(lines[i]!, n)
      })
      return { lines, named }
    })()
    known.set(run, read)
  }
  return read
}

/**
 * HR Core's answer for the page of the file a row is on: every row of it named by name or with a legal entity, in one call. A
 * page is as long as an import step, so a step asks once or twice, never once a row.
 */
async function pageOf(ctx: Ctx, row: ImportRow, own: Named): Promise<Answer | null> {
  const file = await fileOf(ctx, row.run)
  const size = pageSize(ctx, IMPORT_LIMITS.stepRows)
  const page = Math.floor(Math.max(file.lines.indexOf(row.line), 0) / size)
  let known = pages.get(ctx)
  if (!known) pages.set(ctx, (known = new Map()))
  const id = `${row.run}:${page}`
  let answer = known.get(id)
  if (!answer) {
    const people = file.lines.slice(page * size, (page + 1) * size).flatMap((l) => (l === row.line ? [own] : (file.named.get(l) ?? [])))
    answer = ask(ctx, people.some((p) => p.key === own.key) ? people : [...people, own])
    known.set(id, answer)
  }
  const got = await answer
  // A row the page did not ask about (its line moved with another header row) is asked on its own.
  return got && !got.items.some((i) => i.key === own.key) ? ask(ctx, [own]) : got
}

/**
 * The employment a row names: what the person column found, within the row's legal entity when it names one, else the
 * one person HR Core has with the row's first name, last name and date of birth (in that legal entity). Refuses the row
 * in the run's language otherwise: a number or email nobody has, a number of several legal entities, a person with
 * several employments, a legal entity nobody has, a name without a date of birth, nobody or several people.
 */
export async function personOf(ctx: Ctx, row: ImportRow, say: (key: PersonMessage, vars?: Record<string, string>) => Promise<string>): Promise<string> {
  const entity = str(row.values.legalEntity)
  if (row.refs.person && !entity) return row.refs.person
  const refuse = async (key: PersonMessage, vars?: Record<string, string>) => new OpenBaseError(400, 'invalid', await say(key, vars))
  const cell = str(row.texts.person)
  const kind = cell ? kindOf(cell) : null
  const first = str(row.values.firstName)
  const last = str(row.values.lastName)
  const born = str(row.values.birthDate)
  const byName = !cell || kind === 'name'
  if (!byName && !entity) throw await refuse(!severalOf.get(ctx)?.has(cell) ? 'importPersonNotFound' : kind === 'number' ? 'importNumberSeveral' : 'importPersonSeveral', { value: cell })
  if (byName) {
    if (!cell && !first && !last) throw await refuse('importPersonMissing')
    if ((first || last) && !(first && last)) throw await refuse('importNameBoth')
    if (!born) throw await refuse('importNameNeedsBirth')
  }
  const own = tupleOf(row.line, byName && (first || last) ? '' : cell, first, last, born, entity)!
  const answer = await pageOf(ctx, row, own)
  // An HR Core without identify: the person column's answer stands, as before.
  if (!answer && row.refs.person) return row.refs.person
  if (byName && answer && !answer.birthDates) throw await refuse('importNameNoRight')
  const hit = answer?.items.find((i) => i.key === own.key)
  if (hit?.found === 'unknownEntity') throw await refuse('importEntityUnknown', { value: entity })
  if (hit?.found === 'several') throw await refuse(byName ? 'importNameSeveral' : kind === 'number' ? 'importNumberSeveral' : 'importPersonSeveral', { value: cell })
  if (hit?.found !== 'one' || !hit.employment) throw await refuse(byName ? 'importNameNobody' : 'importPersonNotInEntity', { value: entity })
  row.refs.person = hit.employment
  return hit.employment
}
