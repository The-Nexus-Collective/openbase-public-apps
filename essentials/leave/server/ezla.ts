import { defineAction, OpenBaseError } from '@openbase/app-sdk/server'
import { f, type FileRef } from '@openbase/app-sdk'
import app from '../openbase.app'
import { overlaps, type Day } from '../rules/core'
import { typeOfAbsence } from '../shared/catalog'
import { readEzla, type EzlaNote, type RowProblem } from '../shared/ezla'
import { prepareAbsence, queueSync, typesOf } from './absences'
import { ownSickness } from './account'
import { giveBackFor } from './hr-desk'
import { accountOf, countryOf, employmentsOfEmployee, getEmployment, peselIndex, type Employment } from './hr'
import { conflict, invalid, isUniqueConflict, listAll, notFound, requireHealth, requireHr, type Absence, type Ctx, type Rec } from './model'
import { dayOf } from './zones'

/** The most rows one file may have, and how many rows one call of `ezlaApply` writes. */
export const EZLA_LIMITS = { rows: 2000, bytes: 5 * 1024 * 1024, batch: 25 } as const

/** What the import does with a row. */
export const EZLA_OUTCOMES = ['create', 'update', 'cancel', 'unchanged', 'unmatched'] as const
export type Outcome = (typeof EZLA_OUTCOMES)[number]

/**
 * Why, besides the row's own problems (`RowProblem`): no person has the PESEL, or HR Core shares no PESEL with the
 * reader; the person has no employment then or no Openbase account; another absence or note covers the days; the
 * rules refuse it; the file lists the note twice; a cancelled note whose sick period someone else entered (it stays,
 * HR checks it); a cancelled note Leave never had or already took back; the note is in Leave already; the period of a
 * completed sick period stays because leave days were given back for it or company leave split it.
 */
export const EZLA_REASONS = ['no-pesel-match', 'no-pesel-access', 'no-employment', 'no-account', 'overlap', 'refused', 'duplicate', 'kept', 'not-imported', 'cancelled-before', 'known', 'period-kept'] as const
export type Reason = RowProblem | (typeof EZLA_REASONS)[number]

/** One row of the file as the preview shows it and the run applies it. Never a PESEL or a name. */
export type PlanRow = {
  line: number
  reference: string
  initials: string
  from: Day
  to: Day
  codes: string
  cancelled: boolean
  outcome: Outcome
  reason: Reason | null
  /** The rules' answer when they refuse a row (English, from the rule). */
  detail: string | null
  person: string | null
  employment: string | null
  /** The sick period the row completes or cancels. */
  absence: string | null
  /** The completed sick period's dates before, when the note moves them. */
  was: { from: Day; to: Day } | null
  /** Set once applied: done, or skipped because what Leave holds changed since the preview. */
  applied?: 'done' | 'changed'
}

type Planned = PlanRow & { data?: Awaited<ReturnType<typeof prepareAbsence>>['data'] }

type Counts = Record<Outcome, number>

const countsOf = (rows: readonly PlanRow[]): Counts => {
  const out: Counts = { create: 0, update: 0, cancel: 0, unchanged: 0, unmatched: 0 }
  for (const r of rows) out[r.outcome]++
  return out
}

/** Health data and booking for others: HR (leave) with the health role. */
async function allowed(ctx: Ctx): Promise<void> {
  await requireHr(ctx)
  await requireHealth(ctx)
}

async function readFile(ctx: Ctx, file: FileRef): Promise<EzlaNote[]> {
  if (file.size > EZLA_LIMITS.bytes) throw invalid('The file is larger than 5 MB', ['file: export a shorter period'])
  const { bytes } = await ctx.files.read(file.id)
  const read = readEzla(bytes)
  if (read.missing.length) throw invalid('This is not an e-ZLA export of PUE ZUS', read.missing.map((m) => `column: ${m}`))
  if (read.notes.length > EZLA_LIMITS.rows) throw invalid(`The file has ${read.notes.length} rows; the import takes at most ${EZLA_LIMITS.rows}`, ['file: export a shorter period'])
  return read.notes
}

/** What Leave holds of one employment, read once per run. */
type Held = { employment: Employment; person: string | null; absences: Absence[]; certificates: Rec<'certificates'>[]; sickTypes: (a: Absence) => boolean; planned: { from: Day; to: Day }[] }

/**
 * Plans every row against what Leave holds now, reading only: cancelled notes first, so that a corrected note the
 * doctor issued in place of a cancelled one is not taken for an overlap. The preview and each step of the run plan
 * the same way, so a row is written only as HR saw it.
 */
async function plan(ctx: Ctx, notes: readonly EzlaNote[]): Promise<Planned[]> {
  const index = await peselIndex(ctx)
  const jobs = new Map<string, Employment[]>()
  const held = new Map<string, Held>()
  const seen = new Set<string>()
  const cancelling = new Set<string>()
  const claimed = new Set<string>()
  const order = [...notes].sort((a, b) => Number(b.cancelled && !b.problem) - Number(a.cancelled && !a.problem) || a.line - b.line)
  const out: Planned[] = []

  const holding = async (employment: Employment): Promise<Held> => {
    const known = held.get(employment.ref)
    if (known) return known
    const types = await typesOf(ctx, await countryOf(ctx, employment.legalEntity))
    const h: Held = {
      employment,
      person: await accountOf(ctx, employment),
      absences: await listAll(ctx, 'absences', { employment: employment.ref }),
      certificates: await listAll(ctx, 'certificates', { employment: employment.ref }),
      sickTypes: (a) => ownSickness(types, a),
      // Periods earlier rows of the file create or move to: a later row over them overlaps, as it will once they are written.
      planned: [],
    }
    held.set(employment.ref, h)
    return h
  }

  for (const note of order) {
    const row: Planned = {
      line: note.line,
      reference: note.reference,
      initials: note.initials,
      from: note.from,
      to: note.to,
      codes: note.codes,
      cancelled: note.cancelled,
      outcome: 'unmatched',
      reason: null,
      detail: null,
      person: null,
      employment: null,
      absence: null,
      was: null,
    }
    out.push(row)
    const set = (outcome: Outcome, reason: Reason | null = null) => {
      row.outcome = outcome
      row.reason = reason
    }
    if (note.problem) {
      set('unmatched', note.problem)
      continue
    }
    if (seen.has(note.reference)) {
      set('unchanged', 'duplicate')
      continue
    }
    seen.add(note.reference)
    const employee = index.byPesel.get(note.pesel)
    if (!employee) {
      set('unmatched', index.readable ? 'no-pesel-match' : 'no-pesel-access')
      continue
    }
    if (!jobs.has(employee)) jobs.set(employee, await employmentsOfEmployee(ctx, employee))
    const list = jobs.get(employee)!
    // The note's own employment where Leave already holds it, else the one that runs on its first day.
    let h: Held | null = null
    for (const e of list) {
      const candidate = await holding(e)
      if (candidate.certificates.some((c) => c.reference === note.reference)) h = candidate
    }
    const running = list.find((e) => e.start <= note.from && (!e.exit || note.from <= e.exit))
    if (!h && running) h = await holding(running)
    if (!h) {
      set('unmatched', 'no-employment')
      continue
    }
    row.employment = h.employment.ref
    row.person = h.person
    if (!h.person) {
      set('unmatched', 'no-account')
      continue
    }
    const known = h.certificates.find((c) => c.reference === note.reference)

    if (note.cancelled) {
      if (!known) set('unchanged', 'not-imported')
      else if (known.cancelled) set('unchanged', 'cancelled-before')
      else {
        set('cancel', known.imported === 'created' ? null : 'kept')
        row.absence = known.absence
        if (known.imported === 'created') cancelling.add(known.absence)
      }
      continue
    }

    if (known) {
      row.absence = known.absence
      const same = known.state === 'received' && !known.cancelled && (known.codes ?? '') === note.codes && known.kind === 'e-zla'
      set(same ? 'unchanged' : 'update', same ? 'known' : null)
      if (!same) claimed.add(known.absence)
      continue
    }

    const open = h.absences.filter((a) => (a.state === 'requested' || a.state === 'approved') && !cancelling.has(a.id) && overlaps({ from: a.startDate, to: a.endDate }, { from: note.from, to: note.to }))
    const sick = open.filter(h.sickTypes)
    if (sick.length > 1 || h.planned.some((p) => overlaps(p, { from: note.from, to: note.to }))) {
      set('unmatched', 'overlap')
      continue
    }
    if (sick.length === 1) {
      const s = sick[0]!
      const cert = h.certificates.find((c) => c.absence === s.id)
      if ((cert?.reference && !cert.cancelled) || claimed.has(s.id)) {
        set('unmatched', 'overlap')
        continue
      }
      row.absence = s.id
      claimed.add(s.id)
      set('update')
      if (s.startDate === note.from && s.endDate === note.to && !s.openEnd) continue
      row.was = { from: s.startDate, to: s.endDate }
      if ((Array.isArray(s.givenBack) && s.givenBack.length) || s.companyLeave || s.splitFrom) {
        row.reason = 'period-kept'
        continue
      }
      await prepared(ctx, row, { type: typeOfAbsence(s), person: h.person, employment: h.employment.ref, replaces: s.id, besides: [...cancelling] })
      if (row.outcome === 'unmatched') row.absence = null
      else h.planned.push({ from: note.from, to: note.to })
      continue
    }
    set('create')
    await prepared(ctx, row, { type: 'sick', person: h.person, employment: h.employment.ref, besides: [...cancelling] })
    if (row.outcome === 'create') h.planned.push({ from: note.from, to: note.to })
  }
  return out.sort((a, b) => a.line - b.line)
}

/** The sick period the note gives, checked by every rule a request passes (ADR 0014); a refusal makes the row unmatched. */
async function prepared(ctx: Ctx, row: Planned, input: { type: string; person: string; employment: string; replaces?: string; besides: string[] }): Promise<void> {
  try {
    const { data } = await prepareAbsence({ ...input, startDate: row.from, endDate: row.to, half: 'none' }, ctx)
    row.data = data
  } catch (err) {
    if (!(err instanceof OpenBaseError)) throw err
    row.outcome = 'unmatched'
    row.reason = err.status === 409 && /absence covers/.test(err.message) ? 'overlap' : /outside the employment|No employment/.test(err.message) ? 'no-employment' : 'refused'
    row.detail = row.reason === 'refused' ? err.message.slice(0, 200) : null
  }
}

/** A row as stored and shown: without the prepared data. */
const shown = ({ data: _data, ...row }: Planned): PlanRow => row

/** Whether a fresh plan of a row still says what the preview said. */
const same = (a: PlanRow, b: PlanRow) => a.outcome === b.outcome && a.absence === b.absence && a.reason === b.reason && a.employment === b.employment

/** Writes one planned row; `changed` when another note was recorded for the sickness meanwhile. */
async function apply(ctx: Ctx, row: Planned, note: EzlaNote): Promise<'done' | 'changed'> {
  const absences = ctx.db.collection('absences')
  const certificates = ctx.db.collection('certificates')
  const employment = row.employment ? await getEmployment(ctx, row.employment) : null
  if (!employment || !row.person) throw notFound('Employment')
  const today = await dayOf(ctx, employment)
  const certificate = { reference: note.reference, codes: note.codes || null, issuedOn: note.issuedOn, kind: 'e-zla', state: 'received' as const, cancelled: null }

  if (row.outcome === 'create' && row.data) {
    const made = await absences.insert(row.data)
    // Recorded before the account sync looks for the sick note, which then finds it and opens no second one.
    const created = { person: row.person, employment: employment.ref, absence: made.id, dueFrom: note.from, receivedOn: today, imported: 'created' as const, ...certificate }
    try {
      await certificates.insert({ ...created, absenceKey: made.id })
    } catch (err) {
      if (!isUniqueConflict(err, 'absenceKey')) throw err
      const [now] = await certificates.list({ where: { absence: made.id }, limit: 1 })
      if (!now) throw err
      await certificates.update(now.id, created)
      // The account sync that opened it saw no received sick note yet, so it gave no leave days back.
      await queueSync(ctx, employment.ref)
    }
    return 'done'
  }

  const sick = row.absence ? await absences.get(row.absence) : null
  if (!sick) throw notFound('Sick period')
  const [cert] = await certificates.list({ where: { absence: sick.id }, limit: 1 })

  if (row.outcome === 'cancel') {
    if (!cert) throw notFound('Sick note')
    await certificates.update(cert.id, { cancelled: true, state: cert.imported === 'created' ? 'none' : cert.dueFrom ? 'expected' : 'none' })
    if (cert.imported !== 'created') return 'done'
    if (sick.state === 'approved') await absences.transition(sick.id, 'cancel', { data: { decidedBy: ctx.user.id, decidedAt: new Date().toISOString() } })
    else if (sick.state === 'requested') await absences.transition(sick.id, 'withdraw', { data: {} })
    return 'done'
  }

  if (row.outcome === 'update') {
    let current = sick
    if (row.data && row.was) {
      current = await absences.update(sick.id, { startDate: row.data.startDate, endDate: row.data.endDate, half: 'none', days: row.data.days, amount: row.data.amount, openEnd: null })
      if (current.state === 'approved') await queueSync(ctx, employment.ref)
    }
    const completed = (c?: Rec<'certificates'>) => ({ ...certificate, receivedOn: c?.state === 'received' && c.receivedOn ? c.receivedOn : today, imported: c?.imported ?? ('completed' as const) })
    if (cert) await certificates.update(cert.id, completed(cert))
    else {
      try {
        await certificates.insert({ person: current.person, employment: employment.ref, absence: current.id, absenceKey: current.id, dueFrom: note.from, ...completed() })
      } catch (err) {
        if (!isUniqueConflict(err, 'absenceKey')) throw err
        const [now] = await certificates.list({ where: { absence: current.id }, limit: 1 })
        if (!now) throw err
        if (now.reference && !now.cancelled && now.reference !== note.reference) return 'changed'
        await certificates.update(now.id, completed(now))
      }
    }
    // A received sick note gives back the leave days the sickness covers (L8, PL12), as when HR marks it by hand.
    if (current.state === 'approved') await giveBackFor(ctx, current, employment)
  }
  return 'done'
}

const OUTPUT = {
  id: f.string({ required: true }),
  state: f.string({ required: true }),
  counts: f.json({ required: true }),
  rows: f.json({ required: true }),
  remaining: f.number({ required: true }),
  peselReadable: f.boolean(),
}

export const ezlaCheck = defineAction(
  app,
  {
    title: 'Check e-ZLA export',
    description:
      'Reads the e-ZLA export of PUE ZUS (CSV, uploaded first for ezlaImports.source) and shows, without writing anything, what the import would do with each sick note: create a sick period, complete one that is there (period, e-ZLA series and number, code letters), take back what a cancelled note made, leave it as it is, or not import it, with the reason (no PESEL match, overlap, invalid row). People are found by their PESEL at HR Core, read as the person who imports. HR (leave) with the health role (PL63).',
    effect: 'write',
    input: { file: f.file({ required: true, label: 'File', accept: ['text/csv', 'text/plain', 'application/vnd.ms-excel'], maxSizeMb: 5 }) },
    output: OUTPUT,
  },
  async (input, ctx) => {
    await allowed(ctx)
    const notes = await readFile(ctx, input.file)
    const rows = (await plan(ctx, notes)).map(shown)
    const pending = rows.filter((r) => r.outcome === 'create' || r.outcome === 'update' || r.outcome === 'cancel').length
    const counts = countsOf(rows)
    const made = await ctx.db.collection('ezlaImports').insert({
      startedBy: ctx.user.id,
      source: input.file,
      fileName: input.file.name.slice(0, 300),
      state: pending ? 'checked' : 'applied',
      rows,
      counts,
      checkedAt: new Date().toISOString(),
      appliedAt: pending ? null : new Date().toISOString(),
    })
    return { id: made.id, state: made.state, counts, rows, remaining: pending, peselReadable: rows.every((r) => r.reason !== 'no-pesel-access') }
  },
)

export const ezlaApply = defineAction(
  app,
  {
    title: 'Import e-ZLA',
    description: `Writes what ezlaCheck showed, at most ${EZLA_LIMITS.batch} rows a call: call again while \`remaining\` is above 0. Each row is checked again first; one whose answer changed since the preview is left out (applied: changed) and HR checks the file again. Importing the same file again changes nothing. HR (leave) with the health role (PL63).`,
    effect: 'write',
    input: { import: f.ref('ezlaImports', { required: true, label: 'Import' }) },
    output: OUTPUT,
  },
  async (input, ctx) => {
    await allowed(ctx)
    const imports = ctx.db.collection('ezlaImports')
    const run = await imports.get(input.import)
    if (!run) throw notFound('Import')
    const stored = (Array.isArray(run.rows) ? run.rows : []) as PlanRow[]
    const writes = (r: PlanRow) => !r.applied && (r.outcome === 'create' || r.outcome === 'update' || r.outcome === 'cancel')
    if (run.state === 'applied' || !stored.some(writes)) {
      return { id: run.id, state: 'applied', counts: countsOf(stored), rows: stored, remaining: 0 }
    }
    if (run.startedBy !== ctx.user.id) throw conflict('Only the person who checked the file imports it', ['import: check the file yourself first'])
    const notes = await readFile(ctx, run.source)
    const byLine = new Map(notes.map((n) => [n.line, n]))
    const fresh = new Map((await plan(ctx, notes)).map((r) => [r.line, r]))
    const rows = stored.map((r) => ({ ...r }))
    let done = 0
    for (const row of rows) {
      if (!writes(row)) continue
      if (done >= EZLA_LIMITS.batch) break
      done++
      const now = fresh.get(row.line)
      const note = byLine.get(row.line)
      if (!now || !note || !same(now, row)) {
        row.applied = 'changed'
        continue
      }
      row.applied = await apply(ctx, now, note)
    }
    const remaining = rows.filter(writes).length
    const saved = await imports.update(run.id, { rows, state: remaining ? 'applying' : 'applied', appliedAt: remaining ? null : new Date().toISOString() })
    return { id: saved.id, state: saved.state, counts: countsOf(rows), rows, remaining }
  },
)
