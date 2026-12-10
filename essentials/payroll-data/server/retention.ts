import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { employmentByRef, quietly, type Employment } from '../shared/hr'
import { localDay } from '../shared/day'
import { lastOf } from '../shared/close'
import { expired, keptRows, SWEPT, type PolishRetention, type Swept } from '../shared/retention'
import { payrollPackFor } from '../rules/registry'
import { legalEntityByRef } from './master'
import { invalid, reader, requireAdmin, type Ctx, type Rec } from './model'
import { factsOf } from './sources'
import { zonesOf } from './zones'

/** Rows of one collection the nightly run reads at a time. */
const PAGE = 200
/** Rows of one employment and collection it reads; an employment with more keeps the rest for the next night. */
const PER_EMPLOYMENT = 2000

type Erasable = {
  window(query: { where?: Record<string, unknown>; orderBy: { field: string; direction: 'asc' }; limit: number; after?: string }): Promise<{ items: (Record<string, unknown> & { id: string })[]; after: string | null; hasAfter: boolean }>
  delete(id: string): Promise<boolean>
  purge(id: string): Promise<number>
  restore(id: string): Promise<unknown>
}
type Name = Swept | 'closes' | 'exports' | 'holds' | 'leavers'
const collection = (ctx: Ctx, name: Name) => ctx.db.collection(name) as unknown as Erasable

/** Every row of a collection matching `where`, page by page, at most `max`. */
async function rowsOf(ctx: Ctx, name: Name, where: Record<string, unknown> | undefined, max: number): Promise<(Record<string, unknown> & { id: string })[]> {
  const out: (Record<string, unknown> & { id: string })[] = []
  let after: string | undefined
  while (out.length < max) {
    const page = await collection(ctx, name).window({ ...(where ? { where } : {}), orderBy: { field: 'createdAt', direction: 'asc' }, limit: Math.min(PAGE, max - out.length), ...(after ? { after } : {}) })
    out.push(...page.items)
    if (!page.hasAfter || !page.after) break
    after = page.after
  }
  return out
}

/**
 * Deletes a record for good: with its history, files and search entries, so nothing of it can be restored. Where the
 * platform refuses (a record its own floor still keeps, or one still referenced), the record stays as it was and a
 * later night tries again.
 */
async function drop(ctx: Ctx, name: Name, id: string): Promise<boolean> {
  const c = collection(ctx, name)
  if (!(await quietly(() => c.delete(id), false))) return false
  try {
    await c.purge(id)
    return true
  } catch {
    await quietly(() => c.restore(id), null)
    return false
  }
}

/**
 * Every night, records past their retention are deleted for good, per record class and the employment's country
 * (section 13): master data, statements and payslips after the employment ended and its period ran out; a month's
 * figures, HR's notes on it and HR's answers to payroll's questions (health data among them) after the payroll
 * account's period; exports after the tax vouchers' period, and a month's close with them once none of its figures is
 * left; ended holds once nothing of their employment is left. Without country rules nothing is deleted; nothing of an
 * employment under a hold is. An employment HR Core no longer answers for is read from what this run kept of it.
 */
export const purge = defineTrigger(
  app,
  { on: { schedule: 'daily', at: '03:30' }, as: 'app', description: 'Deletes payroll records past their retention per record class and country for good, unless a hold covers them (section 13)' },
  async (_event, ctx) => {
    await purgeOnce(ctx)
  },
)

export async function purgeOnce(ctx: Ctx): Promise<number> {
  const employments = new Set<string>()
  for (const name of SWEPT) for (const r of await rowsOf(ctx, name, undefined, 100_000)) if (typeof r.employment === 'string') employments.add(r.employment)
  let deleted = 0
  for (const ref of employments) deleted += await purgeEmployment(ctx, ref)
  deleted += await purgeEntityRecords(ctx)
  return deleted
}

/** The employment as HR Core gives it, else as this app kept it when it ended (after HR Core erased it). */
async function employmentFor(ctx: Ctx, ref: string, kept: Rec<'leavers'> | null): Promise<Employment | null> {
  const e = await employmentByRef(reader(ctx), ref)
  if (e?.legalEntity) return e
  if (!kept) return null
  return { ref, employee: kept.employee ?? null, relationship: null, legalEntity: kept.legalEntity, location: null, manager: null, personnelNumber: null, costCenter: null, exitType: null, startDate: kept.startDate ?? null, exitDate: kept.exitDate }
}

/** One employment's rows past their retention, deleted for good. */
export async function purgeEmployment(ctx: Ctx, ref: string): Promise<number> {
  const [kept] = await ctx.db.collection('leavers').list({ where: { employment: ref }, limit: 1 })
  const e = await employmentFor(ctx, ref, kept ?? null)
  if (!e?.legalEntity) return 0
  const entity = await legalEntityByRef(ctx, e.legalEntity)
  if (!entity) return 0
  const zones = await zonesOf(ctx)
  // Retention runs out on the legal entity's day; a hold lasts through its last day there too.
  const day = localDay(zones.ofLegalEntity(entity.ref))
  const holds = await ctx.db.collection('holds').list({ where: { employment: ref }, limit: 100 })
  const held = holds.some((h) => !h.until || h.until >= day)
  const pack = payrollPackFor(entity.country)
  const read = (name: Swept) => rowsOf(ctx, name, { employment: ref }, PER_EMPLOYMENT)
  const [records, proposals, payslips, figures, answers, reviews] = await Promise.all(SWEPT.map(read))
  const facts = await factsOf(ctx, e, entity, records as unknown as Rec<'records'>[])
  const rows = keptRows({ records, proposals, payslips, figures, answers, reviews } as unknown as Parameters<typeof keptRows>[0])
  const polish = facts.exit ? await keepEnded(ctx, e, kept ?? null) : null
  const gone = new Set(expired({ pack, facts, today: day, held, rows, hrCore: polish }))
  let deleted = 0
  for (const r of rows) if (gone.has(r.id) && (await drop(ctx, r.collection, r.id))) deleted++
  // Nothing of the employment left: neither is what this app kept for its retention.
  if (deleted === rows.length) for (const k of await ctx.db.collection('leavers').list({ where: { employment: ref }, limit: 1 })) await drop(ctx, 'leavers', k.id)
  return deleted
}

/**
 * HR Core's Polish retention answer (PL32, OP34) and, for an ended employment, what this app keeps of it for later
 * nights: HR Core deletes an employment ten years after its exit year, the same day Polish employee documentation
 * may go, so the night that deletes it may no longer read it from HR Core.
 */
async function keepEnded(ctx: Ctx, e: Employment, had: Rec<'leavers'> | null): Promise<PolishRetention | null> {
  const asked = await polishRetentionOf(ctx, e.ref)
  const answer = asked ?? (had ? { years: had.polishYears ?? null, deleteFrom: had.deleteFrom ?? null } : null)
  if (!e.exitDate || !e.legalEntity) return answer
  const data = { employment: e.ref, employee: had?.erasedOn ? null : e.employee, legalEntity: e.legalEntity, startDate: e.startDate, exitDate: e.exitDate, polishYears: answer?.years ?? null, deleteFrom: answer?.deleteFrom ?? null }
  if (!had) await quietly(() => ctx.db.collection('leavers').insert(data), null)
  else if (Object.entries(data).some(([k, v]) => ((had as Record<string, unknown>)[k] ?? null) !== v)) await quietly(() => ctx.db.collection('leavers').update(had.id, data, { expectedVersion: had.version }), null)
  return answer
}

/** HR Core's `employment@1` `polishRetention` (PL32, OP34); null where HR Core does not answer, so Payroll data keeps to its own ten years and HR's `records50Years`. */
async function polishRetentionOf(ctx: Ctx, employment: string): Promise<PolishRetention | null> {
  const formats = ctx.formats as unknown as { call(format: string, action: string, input: unknown): Promise<{ status: string; result?: unknown }> }
  try {
    const res = await formats.call('employment@1', 'polishRetention', { employment })
    if (res.status !== 'ok') return null
    const r = (res.result ?? {}) as { years?: unknown; deleteFrom?: unknown }
    return { years: typeof r.years === 'number' ? r.years : null, deleteFrom: typeof r.deleteFrom === 'string' ? r.deleteFrom : null }
  } catch {
    return null
  }
}

/**
 * The legal entity's own records: exports are tax vouchers, kept by the day they were made. A close is the legal
 * entity's month and goes like the exports made from it, never while any of its figures is left. A hold that ended
 * goes once nothing of its employment is left.
 */
async function purgeEntityRecords(ctx: Ctx): Promise<number> {
  const zones = await zonesOf(ctx)
  const noFacts = { exit: null } as never
  let deleted = 0
  for (const x of await rowsOf(ctx, 'exports', undefined, 100_000)) {
    const zone = zones.ofLegalEntity(x.legalEntity as string)
    if (expired({ pack: payrollPackFor(x.country as string | null), facts: noFacts, today: localDay(zone), held: false, rows: [{ id: x.id, class: 'export', date: localDay(zone, new Date(x.createdAt as string)) }] }).length && (await drop(ctx, 'exports', x.id))) deleted++
  }
  for (const c of await rowsOf(ctx, 'closes', undefined, 100_000)) {
    const zone = zones.ofLegalEntity(c.legalEntity as string)
    if (!expired({ pack: payrollPackFor(c.country as string | null), facts: noFacts, today: localDay(zone), held: false, rows: [{ id: c.id, class: 'export', date: lastOf(c.month as string) }] }).length) continue
    if ((await rowsOf(ctx, 'figures', { close: c.id }, 1)).length) continue
    if (await drop(ctx, 'closes', c.id)) deleted++
  }
  const today = localDay(zones.company)
  for (const h of await rowsOf(ctx, 'holds', undefined, 100_000)) {
    if (!h.until || (h.until as string) >= today) continue
    let left = false
    for (const name of SWEPT) if (!left && (await rowsOf(ctx, name, { employment: h.employment }, 1)).length) left = true
    if (!left && (await drop(ctx, 'holds', h.id))) deleted++
  }
  return deleted
}

/**
 * HR Core reduced or erased a person (`employee@1`): Payroll data keeps no second personnel file, but payroll records
 * have their own legal periods (§ 41 EStG, § 147 AO, art. 94 KP), which HR Core's do not end. What of the person's
 * employments is past them goes now; the rest stays until then, no longer naming the person in what this app kept
 * for its retention. Proposals that were never applied are no payroll record and go with the person.
 */
export async function forgetPerson(ctx: Ctx, employee: string): Promise<void> {
  const kept = await ctx.db.collection('leavers').list({ where: { employee }, limit: 50 })
  const refs = new Set(kept.map((k) => k.employment))
  for (const p of await rowsOf(ctx, 'proposals', { employee }, PER_EMPLOYMENT)) {
    refs.add(p.employment as string)
    if (p.state !== 'applied') await drop(ctx, 'proposals', p.id)
  }
  for (const name of ['records', 'figures'] as const) for (const r of await rowsOf(ctx, name, { employee }, PER_EMPLOYMENT)) refs.add(r.employment as string)
  for (const ref of refs) await purgeEmployment(ctx, ref)
  const day = localDay((await zonesOf(ctx)).company)
  for (const k of await ctx.db.collection('leavers').list({ where: { employee }, limit: 50 })) await quietly(() => ctx.db.collection('leavers').update(k.id, { employee: null, erasedOn: day }, { expectedVersion: k.version }), null)
}

export const employeeReduced = defineTrigger(app, { on: { contract: 'employee@1', event: 'reduced' }, as: 'app', description: 'Deletes what Payroll data holds of a person HR Core reduced, except payroll records still under their own retention (section 13).' }, async (event, ctx) => {
  if (event.kind === 'contract' && event.ref) await forgetPerson(ctx, event.ref)
})

export const employeeErased = defineTrigger(app, { on: { contract: 'employee@1', event: 'erased' }, as: 'app', description: 'Deletes what Payroll data holds of a person HR Core erased, except payroll records still under their own retention (section 13).' }, async (event, ctx) => {
  if (event.kind === 'contract' && event.ref) await forgetPerson(ctx, event.ref)
})

export const holdRecords = defineAction(
  app,
  {
    title: 'Hold payroll records',
    description: 'Puts a hold on an employment’s payroll records (a dispute, an audit): nothing of it is deleted while the hold lasts, whatever the retention says (section 13). Payroll admins only.',
    effect: 'write',
    input: { employment: f.string({ required: true, maxLength: 200, label: 'Employment' }), note: f.text({ required: true, maxLength: 1000, label: 'Why' }), until: f.date({ label: 'Until' }) },
    output: { id: f.string({ required: true }) },
  },
  async (input, ctx) => {
    await requireAdmin(ctx)
    if (!input.note.trim()) throw invalid('note: why the records are held')
    const made = await ctx.db.collection('holds').insert({ employment: input.employment, note: input.note.trim(), until: input.until ?? null })
    return { id: made.id }
  },
)
