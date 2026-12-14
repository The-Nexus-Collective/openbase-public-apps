import { defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { addDays, lastOfMonth } from '../rules/core'
import { quietly, text } from '../shared/hr'
import { today } from '../shared/day'
import { polishRetentionOf } from './facts'
import { dropWaits } from './import'
import { dropRecord, reader, stable, type Ctx, type Rec } from './model'
import { dueCheck, SWEPT, sweep } from './months'
import { recomputeOne } from './recalc'
import { restamp } from './scopes'
import { zonesOf } from './zones'

/** Records one erasure run looks at; the rest follow in further runs right after it. */
const BUDGET = 300
/** Pages of 100 employments the nightly run reads for ended ones. */
const MAX_PAGES = 50

type Leaver = Rec<'leavers'>

/**
 * Keeps what Time needs of an ended employment once HR Core has deleted it: whose it was, its legal entity and
 * dates, and HR Core's Polish retention answer (OPEN-263). Only what Time's own retention reads. The nightly run
 * takes every employment with an exit, years before HR Core may delete it.
 */
export async function keepLeaver(ctx: Ctx, employment: string): Promise<void> {
  const r = reader(ctx)
  const item = await quietly(() => r.get(employment), null)
  const employee = text(item?.employee)
  if (!item || !employee) return
  const rows = ctx.db.collection('leavers')
  const [had] = await rows.list({ where: { employment }, limit: 1 })
  // Never again whose it was, once HR Core reduced or erased the person (OPEN-263).
  if (had?.erasedOn) return
  if (!had && (await ctx.db.collection('erasures').list({ where: { employee }, limit: 1 })).length) return
  // HR Core clears the account when it reduces a person; the one Time saw before stays.
  const person = text((await quietly(() => r.get(employee), null))?.account) ?? had?.person ?? null
  const polish = await polishRetentionOf(ctx, employment)
  const data = {
    employment,
    employee,
    person,
    legalEntity: text(item.legalEntity),
    location: text(item.location),
    startDate: text(item.startDate),
    exitDate: text(item.exitDate),
    polishYears: polish?.years ?? null,
    deleteFrom: polish?.deleteFrom ?? null,
  }
  if (!had) {
    await rows.insert(data)
    return
  }
  const same = Object.entries(data).every(([k, v]) => stable((had as Record<string, unknown>)[k] ?? null) === stable(v))
  if (!same) await rows.update(had.id, data, { expectedVersion: had.version })
}

/** Every night: the ended employments HR Core still has, so people who left before Time kept them are covered too. */
export async function keepLeavers(ctx: Ctx): Promise<void> {
  let cursor: string | undefined
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await quietly(() => reader(ctx).list('employment@1', { limit: 100, ...(cursor ? { cursor } : {}) }), { items: [], next: null })
    for (const item of page.items) if (item.format === 'employment@1' && (item.state === 'left' || text(item.exitDate))) await keepLeaver(ctx, item.ref)
    if (!page.next) break
    cursor = page.next
  }
}

type Name = 'entries' | 'days' | 'weeks' | 'account' | 'months' | 'flags' | 'clocks' | 'assignments' | 'holds' | 'exports' | 'hrScopes'

/** One collection of one employment or person: which records, and the day Time's own retention counts from (null: no retention of its own). */
type Step = { name: Name; where: Record<string, string | null>; order: string; person: string; employment: string | null; legalEntity: string | null }

type Counts = Record<string, number>
type Job = { employee: string; event: 'reduced' | 'erased'; step: number; after?: string; removed: Counts; kept: Counts; keptUntil: string | null; retainedUntil: string | null }

/** Working-time records keep their own retention (T17, PQ8): these are deleted only once it has passed. */
const RECORDS: Partial<Record<Name, { rule: 'entry' | 'month'; day: (r: Record<string, unknown>) => string }>> = {
  entries: { rule: 'entry', day: (r) => r.workday as string },
  days: { rule: 'entry', day: (r) => r.date as string },
  weeks: { rule: 'entry', day: (r) => addDays(r.week as string, 6) },
  account: { rule: 'entry', day: (r) => r.date as string },
  months: { rule: 'month', day: (r) => lastOfMonth(`${r.month as string}-01`) },
}

function stepsOf(rows: readonly Leaver[], persons: readonly string[]): Step[] {
  const steps: Step[] = []
  for (const l of rows) {
    if (!l.person) continue
    for (const name of ['entries', 'days', 'weeks', 'account', 'months'] as const) {
      steps.push({ name, where: { employment: l.employment }, order: 'createdAt', person: l.person, employment: l.employment, legalEntity: l.legalEntity ?? null })
    }
  }
  for (const person of persons) {
    for (const name of ['entries', 'days', 'weeks'] as const) steps.push({ name, where: { person, employment: null }, order: 'createdAt', person, employment: null, legalEntity: rows.find((l) => l.person === person)?.legalEntity ?? null })
    for (const name of ['flags', 'clocks', 'assignments', 'holds', 'hrScopes'] as const) steps.push({ name, where: { person }, order: 'createdAt', person, employment: null, legalEntity: null })
    steps.push({ name: 'exports', where: { person, kind: 'timesheet' }, order: 'createdAt', person, employment: null, legalEntity: null })
  }
  return steps
}

type Page = { items: (Record<string, unknown> & { id: string })[]; after: string | null; hasAfter: boolean }
type Erasable = {
  window(query: { where: Record<string, string | null>; orderBy: { field: string; direction: 'asc' }; limit: number; after?: string }): Promise<Page>
  delete(id: string): Promise<unknown>
  purge(id: string): Promise<unknown>
}

const collection = (ctx: Ctx, name: Name | 'payrollMonths' | 'leavers') => ctx.db.collection(name) as unknown as Erasable

/**
 * The day the platform keeps a record it refused to delete or forget until: its retention floor (two years from
 * creation) names it in the refusal. Read from the refusal, so the erasure record says when it goes without a read per record.
 */
function retainedUntilOf(err: unknown): string | null {
  if (!(err instanceof OpenBaseError)) return null
  for (const issue of err.issues ?? []) {
    const m = /retained until (\d{4}-\d{2}-\d{2})/.exec(issue)
    if (m) return m[1]!
  }
  return null
}

const later = (a: string | null, b: string | null): string | null => (a && b ? (a > b ? a : b) : (a ?? b))

/** Deletes a record for good; else whether the collection's own floor still keeps it, and until when. */
async function drop(ctx: Ctx, name: Name | 'payrollMonths' | 'leavers', id: string): Promise<{ gone: boolean; retainedUntil: string | null }> {
  try {
    // A record the nightly retention or another page already took is gone too, not kept (OPEN-306).
    await dropRecord(collection(ctx, name), id)
    return { gone: true, retainedUntil: null }
  } catch (err) {
    return { gone: false, retainedUntil: retainedUntilOf(err) }
  }
}

/** The ended employments of a person in HR Core: those Time kept, else those HR Core still lists (after `reduced`). */
async function leaversOf(ctx: Ctx, employee: string): Promise<Leaver[]> {
  const kept = await ctx.db.collection('leavers').list({ where: { employee }, limit: 50 })
  if (kept.length) return kept
  const listed = await quietly(() => reader(ctx).list('employment@1', { where: { employee }, limit: 50 }), { items: [], next: null })
  for (const item of listed.items) await keepLeaver(ctx, item.ref)
  const rows = await ctx.db.collection('leavers').list({ where: { employee }, limit: 50 })
  // An account HR Core already cleared: the person is whoever Time's months of the employment name.
  for (const row of rows.filter((r) => !r.person)) {
    const [month] = await ctx.db.collection('months').list({ where: { employment: row.employment }, limit: 1 })
    if (month) await ctx.db.collection('leavers').update(row.id, { person: month.person }, { expectedVersion: row.version })
  }
  return ctx.db.collection('leavers').list({ where: { employee }, limit: 50 })
}

/**
 * Everything Time holds of a person HR Core reduced or erased (OPEN-263): the apps keep no second personnel file.
 * Working-time records stay until their own retention has passed (T17, PQ8) or while HR holds them, and the nightly
 * retention deletes them then; flags (health data among them), clocks, policies, holds that ended and the person's
 * own timesheets go now. Each erasure leaves a record of what went and what stays, without the person's name.
 * Runs in pages; while there is more, the next page runs right after as a run of its own.
 */
async function erase(ctx: Ctx, job: Job): Promise<void> {
  if (job.step === 0 && !job.after) {
    // Balances an import kept until the person's account came (F3) hold what the file said of them: they go now.
    const gone = await dropWaits(ctx, await ctx.db.collection('importWaits').list({ where: { employee: job.employee }, limit: 500 }))
    if (gone) job.removed.importWaits = gone
  }
  const rows = await leaversOf(ctx, job.employee)
  const persons = [...new Set(rows.map((r) => r.person).filter((p): p is string => Boolean(p)))]
  const steps = stepsOf(rows, persons)
  const due = dueCheck(ctx, await ctx.db.collection('holds').list({ limit: 500 }))
  const now = today((await zonesOf(ctx)).company)
  let budget = BUDGET
  let { step, after } = job
  const count = (into: Counts, name: string) => {
    into[name] = (into[name] ?? 0) + 1
  }
  const keep = (d: { gone: boolean; retainedUntil: string | null }) => {
    job.retainedUntil = later(job.retainedUntil, d.retainedUntil)
    return d.gone
  }
  while (step < steps.length) {
    const s = steps[step]!
    if (s.name === 'account') {
      // A journal: the employment's bookings go together or not at all.
      if (s.employment && !after) {
        const r = await forgetAccount(ctx, s.employment, s.legalEntity, job.event === 'erased' ? 'erased' : 'retention', due)
        if (r.removed) job.removed.account = (job.removed.account ?? 0) + r.removed
        if (r.kept) job.kept.account = (job.kept.account ?? 0) + r.kept
        if (r.keptUntil && (!job.keptUntil || r.keptUntil > job.keptUntil)) job.keptUntil = r.keptUntil
        job.retainedUntil = later(job.retainedUntil, r.retainedUntil ?? null)
        budget -= r.removed + r.kept
      }
      step += 1
      after = undefined
      if (budget <= 0 && step < steps.length) {
        await ctx.timers.set({ trigger: 'continueRun', key: `erase:${job.employee.split(':').pop() ?? job.employee}`, at: new Date(), data: { run: 'erase', ...job, step } })
        return
      }
      continue
    }
    const page = await collection(ctx, s.name).window({ where: s.where, orderBy: { field: s.order, direction: 'asc' }, limit: Math.min(budget, 100), ...(after ? { after } : {}) })
    for (const r of page.items) {
      const record = RECORDS[s.name]
      let gone = false
      if (record) {
        const day = record.day(r)
        if (await due(s.person, s.employment ?? text(r.employment), s.legalEntity ?? text(r.legalEntity), record.rule, day)) {
          if (s.name === 'months') for (const p of await ctx.db.collection('payrollMonths').list({ where: { key: r.key as string }, limit: 2 })) job.retainedUntil = later(job.retainedUntil, (await drop(ctx, 'payrollMonths', p.id)).retainedUntil)
          gone = keep(await drop(ctx, s.name, r.id))
        } else if (!job.keptUntil || day > job.keptUntil) job.keptUntil = day
      } else if (s.name === 'holds' && (!r.until || (r.until as string) >= now)) {
        gone = false
      } else {
        gone = keep(await drop(ctx, s.name, r.id))
      }
      count(gone ? job.removed : job.kept, s.name)
    }
    budget -= page.items.length
    if (page.hasAfter && page.after) after = page.after
    else {
      step += 1
      after = undefined
    }
    if (budget <= 0 && step < steps.length) {
      await ctx.timers.set({ trigger: 'continueRun', key: `erase:${job.employee.split(':').pop() ?? job.employee}`, at: new Date(), data: { run: 'erase', ...job, step, ...(after ? { after } : {}) } })
      return
    }
  }
  // What stays is kept under its own retention: the nightly run reads the kept employment, without whose it was, to
  // delete it in time, the account's bookings included (they go as a whole, ADR 0093).
  const stays = Object.values(job.kept).some((n) => n > 0)
  for (const r of rows) {
    if (stays) await ctx.db.collection('leavers').update(r.id, { person: null, employee: null, erasedOn: now }, { expectedVersion: r.version })
    else await drop(ctx, 'leavers', r.id)
  }
  await ctx.db.collection('erasures').insert({ employee: job.employee, event: job.event, on: now, removed: job.removed, kept: job.kept, keptUntil: stays ? job.keptUntil : null, retainedUntil: stays ? job.retainedUntil : null })
}

type Due = ReturnType<typeof dueCheck>
type Kept = { removed: number; kept: number; keptUntil: string | null; retainedUntil?: string | null }

/** Pages of 100 bookings one account check reads; an account with more waits for a later night. */
const ACCOUNT_PAGES = 20

/**
 * The overtime account of an ended employment goes as a whole (OPEN-263, OPEN-236): once every booking is past Time's
 * own retention (T17, PQ8) and HR holds none of the person's records, the journal forgets the employment (ADR 0093),
 * because HR Core erased it with the person (`erased`) or the platform's two years have passed for every booking
 * (`retention`). Never some bookings and not others, so the balance is never changed. Where the platform refuses (a
 * booking it still retains), all stay for a later night.
 */
export async function forgetAccount(ctx: Ctx, employment: string, legalEntity: string | null, because: 'erased' | 'retention', due: Due): Promise<Kept> {
  const bookings: Rec<'account'>[] = []
  let after: string | undefined
  for (let i = 0; ; i++) {
    const page = await ctx.db.collection('account').window({ where: { employment }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 100, ...(after ? { after } : {}) })
    bookings.push(...page.items)
    if (!page.hasAfter || !page.after) break
    if (i + 1 >= ACCOUNT_PAGES) return { removed: 0, kept: bookings.length, keptUntil: null }
    after = page.after
  }
  if (!bookings.length) return { removed: 0, kept: 0, keptUntil: null }
  let keptUntil: string | null = null
  for (const b of bookings) if (!(await due(b.person, employment, legalEntity, 'entry', b.date)) && (!keptUntil || b.date > keptUntil)) keptUntil = b.date
  if (keptUntil) return { removed: 0, kept: bookings.length, keptUntil }
  let removed = 0
  try {
    for (let more = true; more; ) {
      const r = await ctx.db.collection('account').forget({ field: 'employment', value: employment, because })
      removed += r.forgotten
      more = r.more
    }
  } catch (err) {
    if (!(err instanceof OpenBaseError)) throw err
    return { removed, kept: bookings.length - removed, keptUntil: null, retainedUntil: retainedUntilOf(err) }
  }
  return { removed, kept: 0, keptUntil: null }
}

/** Every night: the accounts of employments that ended, once all their bookings are past Time's retention (OPEN-236). */
export async function forgetAccounts(ctx: Ctx): Promise<void> {
  const due = dueCheck(ctx, await ctx.db.collection('holds').list({ limit: 500 }))
  const now = today((await zonesOf(ctx)).company)
  let after: string | undefined
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await ctx.db.collection('leavers').window({ orderBy: { field: 'createdAt', direction: 'asc' }, limit: 100, ...(after ? { after } : {}) })
    for (const row of page.items) if (row.exitDate && row.exitDate < now) await forgetAccount(ctx, row.employment, row.legalEntity ?? null, 'retention', due)
    if (!page.hasAfter || !page.after) break
    after = page.after
  }
}

const fresh = (employee: string, event: 'reduced' | 'erased'): Job => ({ employee, event, step: 0, removed: {}, kept: {}, keptUntil: null, retainedUntil: null })

/**
 * Every night: what Time kept of an erased person's employment goes for good once the retention deleted the
 * employment's last working-time record and its account (OPEN-263).
 */
export async function forgetLeavers(ctx: Ctx): Promise<void> {
  let after: string | undefined
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await ctx.db.collection('leavers').window({ where: { erasedOn: { lte: '9999-12-31' } }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 100, ...(after ? { after } : {}) })
    for (const row of page.items) {
      let left = false
      for (const name of ['entries', 'days', 'weeks', 'months', 'account'] as const) {
        if ((await collection(ctx, name).window({ where: { employment: row.employment }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 1 })).items.length) left = true
        if (left) break
      }
      if (!left) await drop(ctx, 'leavers', row.id)
    }
    if (!page.hasAfter || !page.after) break
    after = page.after
  }
}

/** HR Core reduced a former person to the small record after its retention period. */
export const employeeReduced = defineTrigger(app, { on: { contract: 'employee@1', event: 'reduced' }, as: 'app', description: 'Removes what Time holds of a person HR Core reduced, except working-time records still under their retention (OPEN-263).' }, async (event, ctx) => {
  if (event.kind === 'contract' && event.ref) await erase(ctx, fresh(event.ref, 'reduced'))
})

/** HR Core deleted the person for good. */
export const employeeErased = defineTrigger(app, { on: { contract: 'employee@1', event: 'erased' }, as: 'app', description: 'Removes what Time holds of a person HR Core erased, except working-time records still under their retention (OPEN-263).' }, async (event, ctx) => {
  if (event.kind === 'contract' && event.ref) await erase(ctx, fresh(event.ref, 'erased'))
})

/** A long run goes on from where its last page stopped, as a run of its own: the nightly retention (OPEN-236), an erasure (OPEN-263), or one employment's days of the nightly recount (T14). */
export const continueRun = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Goes on with the night’s retention or an erasure from where the last page stopped (T17, PQ8, OPEN-263), stamps the records again after an HR scope changed (§17), and computes one employment’s open days again (T14).' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const d = (event.data ?? {}) as Record<string, unknown>
  if (d.run === 'restamp') {
    await restamp(ctx)
    return
  }
  if (d.run === 'recompute') {
    await recomputeOne(ctx, d)
    return
  }
  if (d.run === 'sweep') {
    const collection = SWEPT.find((c) => c === d.collection)
    if (!collection || typeof d.cutoff !== 'string' || typeof d.after !== 'string') return
    await sweep(ctx, { collection, cutoff: d.cutoff, after: d.after })
    return
  }
  if (d.run !== 'erase' || typeof d.employee !== 'string' || (d.event !== 'reduced' && d.event !== 'erased') || typeof d.step !== 'number') return
  const counts = (v: unknown): Counts => (v && typeof v === 'object' ? (v as Counts) : {})
  await erase(ctx, { employee: d.employee, event: d.event, step: d.step, ...(typeof d.after === 'string' ? { after: d.after } : {}), removed: counts(d.removed), kept: counts(d.kept), keptUntil: typeof d.keptUntil === 'string' ? d.keptUntil : null, retainedUntil: typeof d.retainedUntil === 'string' ? d.retainedUntil : null })
})
