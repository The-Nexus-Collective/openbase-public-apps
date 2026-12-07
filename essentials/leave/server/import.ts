import { f } from '@openbase/app-sdk'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { defineImport, type ImportLookup, type ImportRow, type ImportTarget } from '@openbase/app-sdk/import'
import app from '../openbase.app'
import { round } from '../rules/core'
import { ANNUAL, PARTS, type Part } from '../shared/catalog'
import { strings, type Key } from '../shared/strings'
import { prepareAbsence, queueSync, typesOf } from './absences'
import { accountLines, stateOf } from './account'
import { accountOf, countryOf, formats, getEmployment } from './hr'
import { conflict, forbidden, invalid, isHr, listAll, notFound, type Collections, type Ctx } from './model'

type Target = ImportTarget<Collections>
type Lookup = ImportLookup<Collections>

/** A label in every language, from the strings. */
const L = (key: Key) => strings.byLanguage(key)

const lower = (v: string) => v.trim().toLowerCase()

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
async function rowAccount(ctx: Ctx, employment: string | undefined): Promise<{ ref: string; person: string }> {
  const e = employment ? await getEmployment(ctx, employment) : null
  if (!e) throw notFound('Employment')
  const account = await accountOf(ctx, e)
  if (!account) throw conflict('This person has no Openbase account yet: invite them in HR Core first')
  return { ref: e.ref, person: account }
}

/** A type cell: the type's key, or its name in any language, or a company type's own name. */
async function typeOfCell(ctx: Ctx, employment: string, cell: string): Promise<string> {
  const e = await getEmployment(ctx, employment)
  const types = await typesOf(ctx, e ? await countryOf(ctx, e.legalEntity) : null)
  const want = lower(cell)
  for (const t of types) {
    if (lower(t.key) === want || (t.name && lower(t.name) === want)) return t.key
    const names = strings.byLanguage(`type_${t.key.replace(/[^A-Za-z0-9-]/g, '-')}` as Key)
    if (Object.values(names).some((n) => lower(n) === want)) return t.key
  }
  throw invalid('Unknown absence type', [`type: ${cell}`])
}

const HALVES = ['none', 'start', 'end', 'both'] as const

const absencesTarget: Target = {
  labels: L('importAbsences'),
  fields: {
    person: { input: f.string({ maxLength: 320 }), labels: L('person'), aliases: ['Employee', 'Email', 'Personnel number', 'Mitarbeiter', 'Personalnummer', 'Pracownik'], lookup: 'person' },
    type: { input: f.string({ maxLength: 100 }), labels: L('type'), aliases: ['Absence type', 'Abwesenheitsart', 'Time-off type'] },
    startDate: { input: f.date(), labels: L('from'), aliases: ['Start', 'Start date', 'Beginn'] },
    endDate: { input: f.date(), labels: L('until'), aliases: ['End', 'End date', 'Ende'] },
    half: { input: f.enum(HALVES), labels: L('half') },
    comment: { input: f.text({ maxLength: 1000 }), labels: L('comment') },
  },
  lookups: { person },
  needs: [['person'], ['type'], ['startDate']],
  key: (v, texts) => `${texts.person ?? ''}|${String(v.type ?? '')}|${String(v.startDate ?? '')}|${String(v.endDate ?? v.startDate ?? '')}`,
  allowed,
  check: async (row, ctx) => {
    const p = await plan(row, ctx)
    return p.existing ? 'skip' : 'create'
  },
  write: async (row, ctx) => {
    const p = await plan(row, ctx)
    if (p.existing) return { status: 'skipped', message: 'Already in HR Leave' }
    const made = await ctx.db.collection('absences').insert(p.data)
    return { status: 'created', records: [{ collection: 'absences', id: made.id, version: made.version }] }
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

/** An imported absence, booked by HR: checked by the same rules as a request, approved at once by the app. */
async function plan(row: ImportRow, ctx: Ctx) {
  const { ref, person: account } = await rowAccount(ctx, row.refs.person)
  const startDate = String(row.values.startDate ?? '')
  const endDate = String(row.values.endDate ?? startDate)
  const type = await typeOfCell(ctx, ref, String(row.values.type ?? ''))
  const same = (await listAll(ctx, 'absences', { person: account, startDate })).find((a) => a.endDate === endDate && (a.healthType || a.type) === type && a.state !== 'withdrawn' && a.state !== 'rejected')
  if (same) return { existing: true as const, data: null as never }
  const { data } = await prepareAbsence(
    { type, startDate, endDate, half: (row.values.half as (typeof HALVES)[number] | undefined) ?? 'none', comment: (row.values.comment as string | undefined) ?? null, person: account, employment: ref },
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
    person: { input: f.string({ maxLength: 320 }), labels: L('person'), aliases: ['Employee', 'Email', 'Personnel number', 'Mitarbeiter', 'Personalnummer', 'Pracownik'], lookup: 'person' },
    year: { input: f.number({ integer: true, min: 2000, max: 2200 }), labels: L('year'), aliases: ['Leave year', 'Urlaubsjahr', 'Rok'] },
    part: { input: f.enum(PARTS), labels: L('part') },
    left: { input: f.number({ min: -366 * 24, max: 366 * 24 }), labels: L('left'), aliases: ['Balance', 'Remaining', 'Resturlaub', 'Saldo', 'Pozostało'] },
    note: { input: f.text({ maxLength: 500 }), labels: L('note') },
  },
  lookups: { person },
  needs: [['person'], ['year'], ['left']],
  key: (v, texts) => `${texts.person ?? ''}|${String(v.year ?? '')}|${String(v.part ?? 'statutory')}`,
  allowed,
  check: async (row, ctx) => {
    const b = await balance(row, ctx)
    return Math.abs(b.diff) < 1e-6 ? 'skip' : b.opened ? 'update' : 'create'
  },
  write: async (row, ctx) => {
    const b = await balance(row, ctx)
    if (Math.abs(b.diff) < 1e-6) return { status: 'skipped', message: 'The account already shows this balance' }
    const [made] = await ctx.db.collection('ledger').post([
      {
        person: b.person,
        employment: b.ref,
        account: ANNUAL,
        year: b.year,
        part: b.part,
        kind: 'adjustment',
        amount: b.diff,
        unit: b.unit,
        label: 'opening',
        rule: 'core.L23.opening',
        keys: null,
        absence: null,
        on: null,
        note: (row.values.note as string | undefined)?.trim() || 'Balance at go-live, imported',
      },
    ])
    return { status: b.opened ? 'updated' : 'created', records: [{ collection: 'ledger', id: made!.id, version: made!.version }] }
  },
  reverse: async (records, ctx) => {
    for (const r of records) await ctx.db.collection('ledger').reverse(r.id, { note: 'Import undone' })
  },
}

async function balance(row: ImportRow, ctx: Ctx) {
  const { ref, person: account } = await rowAccount(ctx, row.refs.person)
  const e = await getEmployment(ctx, ref)
  if (!e) throw notFound('Employment')
  const state = await stateOf(ctx, e)
  const year = Number(row.values.year)
  const part = (row.values.part as Part | undefined) ?? 'statutory'
  const left = Number(row.values.left)
  const { lines } = accountLines(state)
  const now = lines.find((l) => l.year === year && l.part === part)?.left ?? 0
  const opened = state.posted.some((x) => x.year === year && x.part === part && x.kind === 'adjustment' && x.rule === 'core.L23.opening')
  if (!Number.isFinite(left)) throw new OpenBaseError(400, 'invalid', 'Not a number', ['left'])
  return { ref, person: account, year, part, unit: state.unit.unit, diff: round(left - now, 4), opened }
}

export const leaveImport = defineImport(app, { targets: { absences: absencesTarget, balances: balancesTarget } })
