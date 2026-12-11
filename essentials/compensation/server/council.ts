import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { rowsFor, valuesFor } from '../rules/registry'
import { cents, effectiveYearly, type PayInterval } from '../shared/pay'
import { addMonths } from '../shared/requests'
import { statementOf } from '../shared/statement'
import type { Component } from '../shared/gap'
import { strings, type Key } from '../shared/strings'
import { companyDay, everyOf, inEffect, jobsOf, num, placesOf, quietly, text, type Item, type Place } from './hr'
import { conflict, forbidden, invalid, listAll, notFound, requireHr, type Ctx, type Rec } from './model'

const runsOn = (e: Item, day: string) => (text(e.startDate) ?? '9999') <= day && (!text(e.exitDate) || (text(e.exitDate) as string) >= day)

function everyLanguage(key: Key): { title: string; translations: Record<string, { title: string }> } {
  const all = Object.fromEntries(strings.languages.map((l) => [l, strings.for(l)(key)]))
  const { [strings.source]: title, ...rest } = all
  return { title: title ?? '', translations: Object.fromEntries(Object.entries(rest).map(([l, t]) => [l, { title: t }])) }
}

/**
 * The works council a person's requests go to (§ 14(1) EntgTranspG), as HR keeps it in HR Core: only where the legal
 * entity is bound by or applies a collective agreement, the council in office for the person's establishment, else the
 * one for the whole legal entity. Its members, or none.
 */
export async function councilFor(ctx: Ctx, places: { entities: readonly Place[]; locations: readonly Place[] }, employment: Item, day: string): Promise<string[]> {
  const entity = places.entities.find((e) => e.ref === text(employment.legalEntity))
  if (!entity || entity.collectiveBinding === 'none') return []
  const establishment = places.locations.find((l) => l.ref === text(employment.location))?.establishment ?? null
  const councils = (await everyOf(ctx, 'works-council@1', { legalEntity: entity.ref })).filter((c) => inEffect([c], day))
  const mine = councils.find((c) => establishment && text(c.establishment) === establishment) ?? councils.find((c) => !text(c.establishment))
  return Array.isArray(mine?.members) ? mine.members.filter((m): m is string => typeof m === 'string') : []
}

/** A request a person makes to the works council instead of HR. */
export async function askCouncil(
  ctx: Ctx,
  council: string[],
  ask: { kind: 'directive' | 'entgtranspg'; requester: string; employee: string; legalEntity: string; employment: Item; question: string | null; comparisonJob: string | null; components: string[]; day: string },
): Promise<Rec<'councilRequests'> | null> {
  if (!council.length) return null
  const made = await ctx.db.collection('councilRequests').insert({
    requester: ask.requester,
    employee: ask.employee,
    legalEntity: ask.legalEntity,
    council,
    question: ask.question,
    comparisonJob: ask.comparisonJob ?? text(ask.employment.job),
    components: ask.components,
    kind: ask.kind,
    receivedOn: ask.day,
    state: 'atCouncil',
  })
  const words = everyLanguage('notifyCouncilRequest')
  await quietly(() => ctx.notify({ to: council, title: words.title, translations: words.translations, path: '/transparency', key: `council:${made.id}`, record: { collection: 'councilRequests', id: made.id } }), null)
  return made
}

export const forwardCouncilRequest = defineAction(
  app,
  {
    title: 'Pass a request on to HR',
    description:
      'A works council member passes a pay information request on to HR without the person’s name (§ 14(1) EntgTranspG): only the comparison job and the sex of the person asking, so HR compares with the other sex. The due day is the German period from the day the works council received it.',
    effect: 'write',
    input: {
      councilRequest: f.ref('councilRequests', { required: true, label: 'Request' }),
      askerSex: f.enum(['female', 'male', 'diverse'] as const, { required: true, label: 'Sex of the person asking' }),
      comparisonJob: f.string({ maxLength: 300, label: 'Comparison job', description: 'A job@1 ref; empty: the one the person named or their own.' }),
    },
  },
  async (input, ctx) => {
    const c = await ctx.db.collection('councilRequests').get(input.councilRequest)
    if (!c) throw notFound('Request')
    if (!(c.council ?? []).includes(ctx.user.id)) throw forbidden('Only the works council passes a request on')
    if (c.state !== 'atCouncil') throw conflict('This request was passed on already')
    const job = input.comparisonJob || c.comparisonJob
    if (!job) throw invalid('Name the comparison job', ['comparisonJob'])
    if (input.comparisonJob && !(await jobsOf(ctx)).some((j) => j.ref === input.comparisonJob)) throw invalid('That is no job of HR Core’s catalog', ['comparisonJob'])
    const places = await placesOf(ctx)
    const country = places.entities.find((e) => e.ref === c.legalEntity)?.country ?? null
    const monthsKey = c.kind === 'entgtranspg' ? 'de.pay.request.answerMonths' : 'eu.pay.answer.months'
    const months = rowsFor(country).some((r) => r.key === monthsKey) ? valuesFor(country).get<number>(monthsKey, c.receivedOn) : 2
    const request = await ctx.db.collection('requests').insert({
      requester: ctx.user.id,
      legalEntity: c.legalEntity,
      askerSex: input.askerSex,
      kind: c.kind,
      channel: 'worksCouncil',
      comparisonJob: job,
      components: c.components ?? [],
      question: c.question,
      receivedOn: c.receivedOn,
      dueOn: addMonths(c.receivedOn, months),
      state: 'open',
    })
    await ctx.db.collection('councilRequests').update(c.id, { state: 'forwarded', request: request.id, comparisonJob: job })
    return request
  },
)

export const passOnCouncilAnswer = defineAction(
  app,
  {
    title: 'Pass the answer on',
    description: 'A works council member passes HR’s answer on to the person who asked; they read it in Compensation and are told.',
    effect: 'write',
    input: {
      councilRequest: f.ref('councilRequests', { required: true, label: 'Request' }),
    },
  },
  async (input, ctx) => {
    const c = await ctx.db.collection('councilRequests').get(input.councilRequest)
    if (!c) throw notFound('Request')
    if (!(c.council ?? []).includes(ctx.user.id)) throw forbidden('Only the works council passes an answer on')
    if (c.state !== 'forwarded' || !c.request) throw conflict('HR has not answered yet')
    const r = await ctx.db.collection('requests').get(c.request)
    if (!r || r.state !== 'answered' || !r.answerText) throw conflict('HR has not answered yet')
    const places = await placesOf(ctx)
    const done = await ctx.db.collection('councilRequests').update(c.id, { state: 'answered', answerText: r.answerText, answeredOn: companyDay(places.entities) })
    const words = everyLanguage('notifyAnswer')
    await quietly(() => ctx.notify({ to: [c.requester], title: words.title, translations: words.translations, path: '/transparency', key: `councilAnswer:${c.id}`, record: { collection: 'councilRequests', id: c.id } }), null)
    return done
  },
)

export type PayListRow = { job: string; sex: string | null; base: number; components: Record<string, number>; oneTime: number; total: number }

export const payList = defineAction(
  app,
  {
    title: 'Pay list for the works council',
    description:
      'The list of gross pay of a legal entity for the works council’s committee (§ 13(2), (3) EntgTranspG): one row per running employment without names, by job and sex, with base pay of the year as paid, each recurring component by kind and one-time payments of the year, in the legal entity’s currency. Read as the HR person, kept nowhere; HR hands it over. HR (compensation) with HR Core’s pay and personal-details rights.',
    effect: 'read',
    input: { legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity' }) },
    output: {
      currency: f.string({ label: 'Currency' }),
      kinds: f.json<string[]>({ label: 'Component kinds' }),
      rows: f.json<PayListRow[]>({ label: 'Rows' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const places = await placesOf(ctx)
    const entity = places.entities.find((e) => e.ref === input.legalEntity)
    if (!entity) throw invalid('That is no legal entity of HR Core', ['legalEntity'])
    const day = companyDay(places.entities)
    const currency = entity.currency ?? 'EUR'
    const [employments, pay, time, components, details, jobs] = await Promise.all([
      everyOf(ctx, 'employment@1', { legalEntity: input.legalEntity }),
      everyOf(ctx, 'compensation@1'),
      everyOf(ctx, 'working-time@1'),
      everyOf(ctx, 'pay-component@1'),
      everyOf(ctx, 'personal-details@1'),
      jobsOf(ctx),
    ])
    const sexOf = new Map(details.map((d) => [text(d.employee) ?? '', text(d.gender)]))
    const of = (items: Item[], employment: string) => items.filter((i) => text(i.employment) === employment)
    const rows: PayListRow[] = []
    for (const e of employments.filter((x) => runsOn(x, day))) {
      const base = inEffect(of(pay, e.ref), day)
      const hours = inEffect(of(time, e.ref), day)
      const amount = base?.amount as { amount: string; currency: string } | undefined
      const yearly = amount && text(base?.interval) ? effectiveYearly({ amount, interval: text(base?.interval) as PayInterval, paymentsPerYear: num(base?.paymentsPerYear) }, { weeklyHours: num(hours?.weeklyHours), fullTimeHours: num(hours?.fullTimeHours) }) : null
      const s = statementOf({ base: yearly && yearly.currency === currency ? cents(yearly.amount) : null, components: of(components, e.ref) as unknown as Component[], year: Number(day.slice(0, 4)), day, currency, contributions: [] })
      const byKind: Record<string, number> = {}
      for (const l of s.lines) if (l.key === 'component' && l.label) byKind[l.label] = (byKind[l.label] ?? 0) + l.cents
      rows.push({
        job: jobs.find((j) => j.ref === text(e.job))?.name ?? text(e.jobTitle) ?? '',
        sex: sexOf.get(text(e.employee) ?? '') ?? null,
        base: s.lines.find((l) => l.key === 'base')?.cents ?? 0,
        components: byKind,
        oneTime: s.lines.filter((l) => l.key === 'oneTime').reduce((a, l) => a + l.cents, 0),
        total: s.pay,
      })
    }
    rows.sort((a, b) => a.job.localeCompare(b.job) || (a.sex ?? '').localeCompare(b.sex ?? '') || a.total - b.total)
    return { currency, kinds: [...new Set(rows.flatMap((r) => Object.keys(r.components)))].sort(), rows }
  },
)
