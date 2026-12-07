import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { employmentByRef } from '../shared/hr'
import { localDay } from '../shared/day'
import { dayOfFigures, expired, type Kept, type PolishRetention } from '../shared/retention'
import { payrollPackFor } from '../rules/registry'
import { legalEntityByRef } from './master'
import { invalid, reader, requireAdmin, type Ctx } from './model'
import { factsOf } from './sources'
import { zonesOf } from './zones'

/**
 * Every night, records past their retention are deleted for good, per record
 * class and the employment's country (section 13): master data, statements
 * and payslips after the employment ended and its period ran out, a month's
 * figures and its HR notes after the payroll account's period, exports after
 * the tax vouchers' period. Without country rules nothing is deleted; nothing
 * of an employment under a hold is.
 */
export const purge = defineTrigger(
  app,
  { on: { schedule: 'daily', at: '03:30' }, as: 'app', description: 'Deletes payroll records past their retention per record class and country, unless a hold covers them (section 13)' },
  async (_event, ctx) => {
    await purgeOnce(ctx)
  },
)

export async function purgeOnce(ctx: Ctx): Promise<number> {
  const zones = await zonesOf(ctx)
  const holds = await ctx.db.collection('holds').list({ limit: 1000 })
  const employments = new Set<string>()
  for (const r of await ctx.db.collection('records').list({ limit: 5000 })) employments.add(r.employment)
  for (const r of await ctx.db.collection('figures').list({ limit: 5000 })) employments.add(r.employment)
  let deleted = 0
  for (const ref of employments) {
    const e = await employmentByRef(reader(ctx), ref)
    if (!e?.legalEntity) continue
    const entity = await legalEntityByRef(ctx, e.legalEntity)
    if (!entity) continue
    // Retention runs out on the legal entity's day; a hold lasts through its last day there too.
    const day = localDay(zones.ofLegalEntity(entity.ref))
    const held = holds.some((h) => h.employment === ref && (!h.until || h.until >= day))
    const pack = payrollPackFor(entity.country)
    const records = await ctx.db.collection('records').list({ where: { employment: ref }, limit: 1000 })
    const facts = await factsOf(ctx, e, entity, records)
    const figures = await ctx.db.collection('figures').list({ where: { employment: ref }, limit: 1000 })
    const payslips = await ctx.db.collection('payslips').list({ where: { employment: ref }, limit: 1000 })
    const proposals = await ctx.db.collection('proposals').list({ where: { employment: ref }, limit: 1000 })
    const rows: (Kept & { collection: 'records' | 'figures' | 'payslips' | 'proposals' })[] = [
      ...records.map((r) => ({ id: r.id, class: (r.area === 'tax' || r.area === 'insurance' ? 'statement' : 'master-data') as Kept['class'], date: r.validFrom, collection: 'records' as const })),
      ...proposals.map((r) => ({ id: r.id, class: 'statement' as const, date: r.validFrom, collection: 'proposals' as const })),
      ...payslips.map((r) => ({ id: r.id, class: 'master-data' as const, date: dayOfFigures(r.month), collection: 'payslips' as const })),
      ...figures.map((r) => ({ id: r.id, class: 'close' as const, date: dayOfFigures(r.forMonth), collection: 'figures' as const })),
    ]
    const hrCore = facts.exit ? await polishRetentionOf(ctx, ref) : null
    const gone = new Set(expired({ pack, facts, today: day, held, rows, hrCore }))
    for (const r of rows) {
      if (!gone.has(r.id)) continue
      await (ctx.db.collection(r.collection) as unknown as { delete(id: string): Promise<unknown> }).delete(r.id)
      deleted++
    }
  }
  // Exports are tax vouchers of their legal entity: kept by the date they were made.
  for (const x of await ctx.db.collection('exports').list({ limit: 5000 })) {
    const pack = payrollPackFor(x.country)
    const zone = zones.ofLegalEntity(x.legalEntity)
    if (expired({ pack, facts: { exit: null } as never, today: localDay(zone), held: false, rows: [{ id: x.id, class: 'export', date: localDay(zone, new Date(x.createdAt)) }] }).length) {
      await ctx.db.collection('exports').delete(x.id)
      deleted++
    }
  }
  return deleted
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
