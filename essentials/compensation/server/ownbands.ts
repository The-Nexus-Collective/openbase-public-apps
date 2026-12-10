import { defineTrigger } from '@openbase/app-sdk/server'
import type { Money } from '@openbase/app-sdk'
import app from '../openbase.app'
import { bandFor, fromCents, midOf } from '../shared/pay'
import { companyDay, everyOf, placesOf, text, type Item } from './hr'
import { listAll, type Ctx } from './model'

const runsOn = (e: Item, day: string) => (text(e.startDate) ?? '9999') <= day && (!text(e.exitDate) || (text(e.exitDate) as string) >= day)

type Copy = { person: string; employee: string; employment: string; legalEntity: string | null; band: string; jobName: string | null; min: Money; mid: Money; max: Money; validFrom: string }

const same = (a: Copy, b: Record<string, unknown>) => (Object.keys(a) as (keyof Copy)[]).every((k) => JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null))

/**
 * The copies there should be today (C12): one per running employment with an account in a legal entity that lets
 * people see their own band, holding the band of its job and place. Read as the app, so HR must let Compensation read
 * people in HR Core; without that there is nothing to copy.
 */
async function desired(ctx: Ctx, only?: { employment?: string; employee?: string }): Promise<Copy[]> {
  const showing = new Set((await listAll(ctx, 'policies')).filter((p) => p.showOwnBand).map((p) => p.legalEntity))
  if (!showing.size) return []
  const places = await placesOf(ctx)
  const day = companyDay(places.entities)
  const where = only?.employee ? { employee: only.employee } : undefined
  const employments = (await everyOf(ctx, 'employment@1', where)).filter((e) => (!only?.employment || e.ref === only.employment) && runsOn(e, day) && showing.has(text(e.legalEntity) ?? ''))
  if (!employments.length) return []
  const [people, bands] = await Promise.all([everyOf(ctx, 'employee@1'), listAll(ctx, 'bands')])
  const account = new Map(people.map((p) => [p.ref, text(p.account)]))
  const out: Copy[] = []
  for (const e of employments) {
    const person = account.get(text(e.employee) ?? '')
    const job = text(e.job)
    if (!person || !job) continue
    const b = bandFor(bands, job, { legalEntity: text(e.legalEntity), location: text(e.location) }, day)
    if (!b) continue
    out.push({
      person,
      employee: text(e.employee) as string,
      employment: e.ref,
      legalEntity: text(e.legalEntity),
      band: b.id,
      jobName: b.jobName ?? null,
      min: b.min,
      mid: b.mid ?? { amount: fromCents(midOf(b)), currency: b.min.currency },
      max: b.max,
      validFrom: b.validFrom,
    })
  }
  return out
}

/** Brings the copies in line with what there should be: all of them, or those of one employment or person. Returns what changed. */
export async function reconcileOwnBands(ctx: Ctx, only?: { employment?: string; employee?: string }): Promise<{ written: number; removed: number }> {
  const want = await desired(ctx, only)
  const have = (await listAll(ctx, 'ownBands')).filter((c) => (!only?.employment || c.employment === only.employment) && (!only?.employee || c.employee === only.employee))
  const byEmployment = new Map(have.map((c) => [c.employment, c]))
  let written = 0
  let removed = 0
  for (const w of want) {
    const c = byEmployment.get(w.employment)
    byEmployment.delete(w.employment)
    if (c && same(w, c)) continue
    if (c) await ctx.db.collection('ownBands').update(c.id, w)
    else await ctx.db.collection('ownBands').insert(w)
    written++
  }
  for (const c of byEmployment.values()) {
    await ctx.db.collection('ownBands').delete(c.id)
    removed++
  }
  return { written, removed }
}

/** Drops every copy of a person who left, was reduced or erased in HR Core. */
async function dropPerson(ctx: Ctx, employee: string) {
  for (const c of await listAll(ctx, 'ownBands', { employee })) await ctx.db.collection('ownBands').delete(c.id)
}

export const ownBandsOnSetting = defineTrigger(app, { on: { collection: 'policies', event: 'updated' }, as: 'app', description: 'Keeps the own-band copies when a legal entity lets people see their own band, or stops' }, async (_event, ctx) => {
  await reconcileOwnBands(ctx)
})

export const ownBandsOnNewSetting = defineTrigger(app, { on: { collection: 'policies', event: 'created' }, as: 'app', description: 'Makes the own-band copies when a legal entity first lets people see their own band' }, async (_event, ctx) => {
  await reconcileOwnBands(ctx)
})

export const ownBandsOnBandSaved = defineTrigger(app, { on: { collection: 'bands', event: 'updated' }, as: 'app', description: 'Updates the own-band copies a changed band affects' }, async (_event, ctx) => {
  await reconcileOwnBands(ctx)
})

export const ownBandsOnBandAdded = defineTrigger(app, { on: { collection: 'bands', event: 'created' }, as: 'app', description: 'Updates the own-band copies a new dated band affects' }, async (_event, ctx) => {
  await reconcileOwnBands(ctx)
})

export const ownBandsOnBandDeleted = defineTrigger(app, { on: { collection: 'bands', event: 'deleted' }, as: 'app', description: 'Updates the own-band copies when a band is deleted' }, async (_event, ctx) => {
  await reconcileOwnBands(ctx)
})

export const ownBandsOnEmployment = defineTrigger(app, { on: { contract: 'employment@1', event: 'changed' }, as: 'app', description: 'Updates a person’s own-band copy when their job, legal entity or location changes in HR Core' }, async (event, ctx) => {
  if (event.kind === 'contract') await reconcileOwnBands(ctx, { employment: event.ref })
})

export const ownBandsOnStart = defineTrigger(app, { on: { contract: 'employment@1', event: 'started' }, as: 'app', description: 'Makes the own-band copy of a person who starts' }, async (event, ctx) => {
  if (event.kind === 'contract') await reconcileOwnBands(ctx, { employment: event.ref })
})

export const ownBandsOnEnd = defineTrigger(app, { on: { contract: 'employment@1', event: 'left' }, as: 'app', description: 'Drops the own-band copy of an employment that ended' }, async (event, ctx) => {
  if (event.kind === 'contract') await reconcileOwnBands(ctx, { employment: event.ref })
})

export const ownBandsOnErased = defineTrigger(app, { on: { contract: 'employee@1', event: 'erased' }, as: 'app', description: 'Drops the own-band copies of a person HR Core erases' }, async (event, ctx) => {
  if (event.kind === 'contract') await dropPerson(ctx, event.ref)
})

export const ownBandsOnReduced = defineTrigger(app, { on: { contract: 'employee@1', event: 'reduced' }, as: 'app', description: 'Drops the own-band copies of a person HR Core reduces to the small record' }, async (event, ctx) => {
  if (event.kind === 'contract') await dropPerson(ctx, event.ref)
})

export const ownBandsOnLeft = defineTrigger(app, { on: { contract: 'employee@1', event: 'left' }, as: 'app', description: 'Drops the own-band copies of a person who left' }, async (event, ctx) => {
  if (event.kind === 'contract') await dropPerson(ctx, event.ref)
})

// Self-healing: a missed event, a band starting today or a job change taking effect overnight is fixed by morning.
export const ownBandsNightly = defineTrigger(app, { on: { schedule: 'daily', at: '01:30' }, as: 'app', description: 'Rebuilds every own-band copy that drifted from HR Core, the bands and the settings' }, async (_event, ctx) => {
  await reconcileOwnBands(ctx)
})
