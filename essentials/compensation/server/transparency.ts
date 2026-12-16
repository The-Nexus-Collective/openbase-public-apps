import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { PACKS, rowsFor, valuesFor } from '../rules/registry'
import { dutiesFor } from '../shared/duties'
import { positionIn } from '../shared/pay'
import { isShown, showingOf, shownBand } from './bands'
import { companyDay, everyOf, formats, inEffect, placesOf, quietly, text } from './hr'
import { establishmentsOf } from './establishments'
import { positionsOf } from './positions'
import { invalid, isHr, listAll, requireHr, trimmed, type Ctx } from './model'

export const transparencyData = defineAction(
  app,
  {
    description:
      'Pay transparency as the caller may see it: for every member the pay criteria each legal entity published; for HR (compensation) also every legal entity with its country, headcount of running employments and the duties that apply today from its country packs (C16) with their source and whether they are law or only the Directive, the criteria drafts and the apps that read pay ranges. Each duty carries `asOf`, the day its pack was last checked against its sources.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    const hr = await isHr(ctx)
    const [rawPolicies, answering] = await Promise.all([listAll(ctx, 'policies'), listAll(ctx, 'answering')])
    const employerAnswers = new Set(answering.filter((a) => a.employerAnswers).map((a) => a.legalEntity))
    const policies = rawPolicies.map((p) => ({ id: p.id, legalEntity: p.legalEntity, legalEntityName: p.legalEntityName ?? null, criteria: p.criteria ?? '', published: Boolean(p.published), publishedOn: p.publishedOn ?? null, showOwnBand: Boolean(p.showOwnBand), showRanges: Boolean(p.showRanges), employerAnswers: employerAnswers.has(p.legalEntity) }))
    const { mine, ranges } = await ownView(ctx)
    if (!hr) return { hr, today: null, entities: [], policies: policies.filter((p) => p.published), mine, ranges, rangeApps: [], apps: [] }
    const places = await placesOf(ctx)
    const day = companyDay(places.entities)
    const employments = await everyOf(ctx, 'employment@1')
    const [establishments, councils] = await Promise.all([establishmentsOf(ctx, places, day, employments), everyOf(ctx, 'works-council@1')])
    // A works council in office for an establishment, or for its whole legal entity (works-council@1 without one).
    const inOffice = (entity: string, establishment: string | null) =>
      councils.some((c) => text(c.legalEntity) === entity && inEffect([c], day) && (!text(c.establishment) || text(c.establishment) === establishment))
    const running = employments.filter((e) => (text(e.startDate) ?? '9999') <= day && (!text(e.exitDate) || (text(e.exitDate) as string) >= day))
    const [settings] = await ctx.db.collection('settings').list({ limit: 1 })
    return {
      hr,
      today: day,
      entities: places.entities.map((e) => {
        const headcount = running.filter((x) => text(x.legalEntity) === e.ref).length
        const groups = establishments.get(e.ref) ?? []
        // From HR Core: the establishments, the collective agreement binding and whether a works council is in office.
        const context = { largestEstablishment: Math.max(0, ...groups.map((g) => g.headcount)), tariff: e.collectiveBinding, worksCouncil: e.worksCouncil }
        return { ref: e.ref, name: e.name, country: e.country, headcount, collectiveBinding: e.collectiveBinding, worksCouncil: e.worksCouncil, establishments: groups.map((g) => ({ ...g, worksCouncil: inOffice(e.ref, g.id) })), locations: places.locations.filter((l) => l.legalEntity === e.ref).map((l) => ({ ref: l.ref, name: l.name })), duties: dutiesFor(e.country, headcount, day, valuesFor(e.country), rowsFor(e.country), context).map((x) => ({ ...x, asOf: PACKS[x.country]?.asOf ?? null })) }
      }),
      policies,
      // Where the employer answers requests itself (§ 14(2) EntgTranspG), for the settings.
      employerAnswers: [...employerAnswers],
      mine,
      ranges,
      rangeApps: [...(settings?.rangeApps ?? [])],
      apps: (await quietly(() => ctx.apps.list(), [])).map((a) => ({ id: a.id, name: a.name, asks: (a.asks ?? []).includes('pay-range@1') })),
    }
  },
)

export const savePolicy = defineAction(
  app,
  {
    title: 'Save the pay criteria',
    description:
      'Writes the pay criteria of a legal entity: how pay, pay levels and progression are set (Art. 6 Directive 2023/970), or Poland’s pay regulation. Published, every member reads them; unpublished they are a draft only HR reads. Also the two settings of C12, both off unless given: people see their own band (each person, only theirs) and people see all ranges of the legal entity. HR (compensation).',
    effect: 'write',
    api: true,
    input: {
      legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity', description: 'A legal-entity@1 ref.' }),
      criteria: f.text({ required: true, maxLength: 20000, label: 'Pay criteria' }),
      published: f.boolean({ required: true, label: 'Published' }),
      showOwnBand: f.boolean({ label: 'People see their own band', description: 'Off unless given (C12).' }),
      showRanges: f.boolean({ label: 'People see all ranges', description: 'Off unless given (C12).' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const entity = await quietly(() => formats(ctx).get(input.legalEntity), null)
    if (!entity || (entity.format && entity.format !== 'legal-entity@1')) throw invalid('That is no legal entity of HR Core', ['legalEntity: a legal-entity@1 ref'])
    const criteria = trimmed(input.criteria)
    if (input.published && !criteria) throw invalid('Write the criteria before publishing them', ['criteria: required to publish'])
    const places = await placesOf(ctx)
    const [have] = await ctx.db.collection('policies').list({ where: { legalEntity: input.legalEntity }, limit: 1 })
    const values = {
      legalEntity: input.legalEntity,
      legalEntityName: text(entity.name),
      criteria,
      published: input.published,
      showOwnBand: input.showOwnBand === true,
      showRanges: input.showRanges === true,
      ...(input.published && (!have?.published || have.criteria !== criteria) ? { publishedOn: companyDay(places.entities), publishedBy: ctx.user.id } : {}),
    }
    const saved = have ? await ctx.db.collection('policies').update(have.id, values) : await ctx.db.collection('policies').insert(values)
    await keepShown(ctx)
    return saved
  },
)

export const saveRangeApps = defineAction(
  app,
  {
    title: 'Let apps read pay ranges',
    description: 'Sets which other apps of the workspace read pay-range@1 as themselves, e.g. Recruiting showing the range on a job posting (up to 20). They read job, place, minimum, maximum and from-day of each band; nothing about people. HR (compensation); every change is in the history.',
    effect: 'write',
    input: { apps: f.apps({ label: 'Apps' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const apps = [...new Set(input.apps ?? [])]
    if (apps.length > 20) throw invalid('At most 20 apps', ['apps: up to 20'])
    const known = new Set((await ctx.apps.list()).map((a) => a.id))
    const unknown = apps.filter((id) => !known.has(id))
    if (unknown.length) throw invalid('Not an app of this workspace', [`apps: ${unknown.join(', ')}`])
    const [settings] = await ctx.db.collection('settings').list({ limit: 1 })
    const saved = settings ? await ctx.db.collection('settings').update(settings.id, { rangeApps: apps }) : await ctx.db.collection('settings').insert({ rangeApps: apps })
    for (const b of await listAll(ctx, 'bands')) if ([...(b.readerApps ?? [])].sort().join() !== [...apps].sort().join()) await ctx.db.collection('bands').update(b.id, { readerApps: apps })
    return { apps: [...(saved.rangeApps ?? [])] }
  },
)

/** Marks each band shown when its legal entity shows bands to employees (C12). */
export async function keepShown(ctx: Ctx): Promise<void> {
  const [{ showing, entityOf }, bands] = await Promise.all([showingOf(ctx), listAll(ctx, 'bands')])
  for (const b of bands) {
    const shown = isShown(b, showing, entityOf)
    if (Boolean(b.shown) !== shown) await ctx.db.collection('bands').update(b.id, { shown })
  }
}

/**
 * What the caller sees of bands (C12): their own band from their copy, which only they read, with where their pay
 * sits in it (HR Core lets a person read their own pay), and the ranges of their legal entity where it shows them all.
 */
async function ownView(ctx: Ctx) {
  const copies = await listAll(ctx, 'ownBands')
  const self = (await everyOf(ctx, 'employee@1')).find((p) => text(p.account) === ctx.user.id)
  if (!self) return { mine: [], ranges: [] }
  const [{ positions }, places, shown] = await Promise.all([positionsOf(ctx, { employee: self.ref }), placesOf(ctx), listAll(ctx, 'bands').then((all) => all.filter((b) => b.shown))])
  const nameOf = (ref: string | null | undefined) => places.entities.find((e) => e.ref === ref)?.name ?? ''
  const mine = copies
    .filter((c) => c.person === ctx.user.id)
    .map((c) => {
      const pay = positions.find((p) => p.employment === c.employment)?.pay ?? null
      const place = pay && pay.currency === c.min.currency ? positionIn(pay, c) : null
      return { legalEntity: c.legalEntity ?? '', legalEntityName: nameOf(c.legalEntity), jobName: c.jobName ?? null, band: { min: c.min, mid: c.mid, max: c.max }, validFrom: c.validFrom, position: place?.position ?? null, standing: place?.standing ?? 'noPay' }
    })
  const entityOf = new Map(places.locations.map((l) => [l.ref, l.legalEntity]))
  const own = [...new Set(positions.map((p) => p.legalEntity).filter((e): e is string => Boolean(e)))]
  const ranges = own
    .map((entity) => ({
      legalEntity: entity,
      legalEntityName: nameOf(entity),
      bands: shown
        .filter((b) => (b.legalEntity ?? (b.location ? entityOf.get(b.location) : null) ?? entity) === entity)
        .map((b) => ({ ...shownBand(b), locationName: b.location ? (places.locations.find((l) => l.ref === b.location)?.name ?? null) : null }))
        .sort((a, b) => (a.jobName ?? '').localeCompare(b.jobName ?? '') || b.validFrom.localeCompare(a.validFrom)),
    }))
    .filter((r) => r.bands.length)
  return { mine, ranges }
}

export const saveAnswering = defineAction(
  app,
  {
    title: 'Let the employer answer requests itself',
    description: 'Germany, § 14(2) EntgTranspG: for a legal entity bound by or applying a collective agreement, whether the employer takes answering pay information requests over from the works council. On, requests go to HR and the works council is told of each request and answer, without the name. HR (compensation).',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity', description: 'A legal-entity@1 ref.' }),
      employerAnswers: f.boolean({ required: true, label: 'The employer answers requests itself' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const places = await placesOf(ctx)
    const entity = places.entities.find((e) => e.ref === input.legalEntity)
    if (!entity) throw invalid('That is no legal entity of HR Core', ['legalEntity'])
    if (input.employerAnswers && (entity.country !== 'DE' || entity.collectiveBinding === 'none')) throw invalid('Only an employer in Germany bound by or applying a collective agreement takes answering over (§ 14(2) EntgTranspG)', ['legalEntity'])
    const [now] = await ctx.db.collection('answering').list({ where: { legalEntity: input.legalEntity }, limit: 1 })
    const day = companyDay(places.entities)
    if (!now) return ctx.db.collection('answering').insert({ legalEntity: input.legalEntity, employerAnswers: input.employerAnswers, changedOn: day })
    if (Boolean(now.employerAnswers) === input.employerAnswers) return now
    return ctx.db.collection('answering').update(now.id, { employerAnswers: input.employerAnswers, changedOn: day })
  },
)
