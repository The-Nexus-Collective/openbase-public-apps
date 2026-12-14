import { defineAction } from '@openbase/app-sdk/server'
import { f, type Money } from '@openbase/app-sdk'
import app from '../openbase.app'
import { bandIssues, cents, fromCents, midOf } from '../shared/pay'
import { companyDay, everyOf, formats, jobsOf, placesOf, quietly, text } from './hr'
import { conflict, invalid, listAll, notFound, requireHr, trimmed, type Ctx, type Rec } from './model'

/** Whether a band is shown to employees (C12): by its legal entity, a location's by the location's legal entity, a band for everywhere once any legal entity shows bands. */
export function isShown(band: { legalEntity?: string | null; location?: string | null }, showing: ReadonlySet<string>, entityOf: ReadonlyMap<string, string | null>): boolean {
  const entity = band.legalEntity ?? (band.location ? (entityOf.get(band.location) ?? null) : null)
  return entity ? showing.has(entity) : band.location ? false : showing.size > 0
}

/** The legal entities showing bands, and the legal entity of each location. */
export async function showingOf(ctx: Ctx): Promise<{ showing: Set<string>; entityOf: Map<string, string | null> }> {
  const [policies, places] = await Promise.all([listAll(ctx, 'policies'), placesOf(ctx)])
  return { showing: new Set(policies.filter((p) => p.showRanges).map((p) => p.legalEntity)), entityOf: new Map(places.locations.map((l) => [l.ref, l.legalEntity])) }
}

/** A band as the pages show it: the stored values with the midpoint filled in. */
export function shownBand(b: Rec<'bands'>) {
  return {
    id: b.id,
    job: b.job,
    jobName: b.jobName ?? null,
    legalEntity: b.legalEntity ?? null,
    location: b.location ?? null,
    min: b.min,
    mid: b.mid ?? { amount: fromCents(midOf(b)), currency: b.min.currency },
    midGiven: Boolean(b.mid),
    max: b.max,
    validFrom: b.validFrom,
    note: b.note ?? null,
  }
}

export const bandData = defineAction(
  app,
  {
    description:
      'Everything the band pages need: HR Core’s job catalog (job@1, with family, track, level and grade), the legal entities, locations and teams, every band (job, place, minimum, midpoint, maximum, from), today in the company’s time zone and the legal entities of the caller’s own running employments. HR (compensation).',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    await requireHr(ctx)
    const [jobs, places, bands, teams, me] = await Promise.all([jobsOf(ctx), placesOf(ctx), listAll(ctx, 'bands'), quietly(() => everyOf(ctx, 'team@1'), []), everyOf(ctx, 'employee@1', { account: ctx.user.id })])
    const today = companyDay(places.entities)
    const mine = me[0] ? await everyOf(ctx, 'employment@1', { employee: me[0].ref }) : []
    return {
      today,
      own: [...new Set(mine.filter((e) => (text(e.startDate) ?? '9999') <= today && (!text(e.exitDate) || (text(e.exitDate) as string) >= today)).map((e) => text(e.legalEntity)).filter((x): x is string => Boolean(x)))],
      jobs,
      legalEntities: places.entities.map((e) => ({ ref: e.ref, name: e.name, currency: e.currency, country: e.country, isDefault: e.isDefault })),
      locations: places.locations.map((l) => ({ ref: l.ref, name: l.name, legalEntity: l.legalEntity, currency: l.currency })),
      teams: teams.map((x) => ({ ref: x.ref, name: text(x.name) ?? '' })).sort((a, b) => a.name.localeCompare(b.name)),
      bands: bands.map(shownBand).sort((a, b) => (a.jobName ?? '').localeCompare(b.jobName ?? '') || b.validFrom.localeCompare(a.validFrom)),
    }
  },
)

/** Checks that a ref names a record of the contract the caller may read. */
async function known(ctx: Ctx, ref: string, format: string, field: string): Promise<Record<string, unknown>> {
  const item = await quietly(() => formats(ctx).get(ref), null)
  if (!item || (item.format && item.format !== format)) throw invalid(`That is no ${format.replace('@1', '')} of HR Core`, [`${field}: a ${format} ref`])
  return item
}

export const saveBand = defineAction(
  app,
  {
    title: 'Save a salary band',
    description:
      'Sets a salary band for a job of HR Core’s catalog from a day: minimum, maximum and optionally a midpoint (empty: halfway), as a year’s base pay at full time, gross, in one currency; for one location, one legal entity or everywhere (neither). A band of the same job and place from the same day is replaced; from a later day it takes over then, and the earlier one stays as history. With `band`, that band is changed. HR (compensation).',
    effect: 'write',
    api: true,
    input: {
      band: f.ref('bands', { label: 'Band', description: 'The band to change; empty adds one.' }),
      job: f.string({ required: true, maxLength: 300, label: 'Job', description: 'A job@1 ref from HR Core’s catalog.' }),
      legalEntity: f.string({ maxLength: 300, label: 'Legal entity', description: 'A legal-entity@1 ref; empty with a location or for everywhere.' }),
      location: f.string({ maxLength: 300, label: 'Location', description: 'A location@1 ref; empty for a legal entity or everywhere.' }),
      min: f.money({ required: true, label: 'Minimum', description: 'e.g. { "amount": "52000.00", "currency": "EUR" }.' }),
      mid: f.money({ label: 'Midpoint' }),
      max: f.money({ required: true, label: 'Maximum' }),
      validFrom: f.date({ required: true, label: 'From' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (input.legalEntity && input.location) throw invalid('A band is for a location or a legal entity, not both', ['legalEntity: leave it out with a location'])
    const band = { min: input.min as Money, mid: (input.mid as Money | null | undefined) ?? null, max: input.max as Money }
    const issues = bandIssues(band)
    if (issues.length) throw invalid('The band does not add up', issues)
    const job = await known(ctx, input.job, 'job@1', 'job')
    if (input.legalEntity) await known(ctx, input.legalEntity, 'legal-entity@1', 'legalEntity')
    if (input.location) await known(ctx, input.location, 'location@1', 'location')
    const two = (m: Money) => ({ amount: fromCents(cents(m.amount)), currency: m.currency })
    const values = {
      job: input.job,
      jobName: text(job.name),
      legalEntity: input.legalEntity || null,
      location: input.location || null,
      min: two(band.min),
      mid: band.mid ? two(band.mid) : null,
      max: two(band.max),
      validFrom: input.validFrom,
      note: trimmed(input.note),
      readerApps: [...((await ctx.db.collection('settings').list({ limit: 1 }))[0]?.rangeApps ?? [])],
    }
    const { showing, entityOf } = await showingOf(ctx)
    Object.assign(values, { shown: isShown(values, showing, entityOf) })
    const [same] = await ctx.db.collection('bands').list({ where: { job: values.job, legalEntity: values.legalEntity, location: values.location, validFrom: values.validFrom }, limit: 1 })
    if (input.band) {
      const have = await ctx.db.collection('bands').get(input.band)
      if (!have) throw notFound('Band')
      if (same && same.id !== have.id) throw conflict('Another band of this job and place starts on that day: change that one instead')
      return shownBand(await ctx.db.collection('bands').update(have.id, values))
    }
    return shownBand(same ? await ctx.db.collection('bands').update(same.id, values) : await ctx.db.collection('bands').insert(values))
  },
)

export const deleteBand = defineAction(
  app,
  {
    title: 'Delete a salary band',
    description: 'Removes a band entered by mistake; its history keeps it. To change a band from a day, save a new one from that day instead. HR (compensation).',
    effect: 'write',
    api: true,
    input: { band: f.ref('bands', { required: true, label: 'Band' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const have = await ctx.db.collection('bands').get(input.band)
    if (!have) throw notFound('Band')
    await ctx.db.collection('bands').delete(have.id)
    return { removed: have.id }
  },
)
