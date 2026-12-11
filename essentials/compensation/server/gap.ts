import { defineAction } from '@openbase/app-sdk/server'
import { f, type Money } from '@openbase/app-sdk'
import app from '../openbase.app'
import { rowsFor, valuesFor } from '../rules/registry'
import { dutiesFor } from '../shared/duties'
import { categoriesOf, extraOfYear, flagged, indicatorsOf, type Component, type GapMember } from '../shared/gap'
import { cents, fullTimeYearly, type PayInterval } from '../shared/pay'
import { addMonths } from '../shared/requests'
import { strings, type Key } from '../shared/strings'
import { companyDay, everyOf, inEffect, jobsOf, num, placesOf, quietly, text, type Item } from './hr'
import { conflict, hrPeople, invalid, isHr, listAll, notFound, requireHr, trimmed, type Ctx, type Rec } from './model'

/** A pack value on a day, or null when no row covers it. */
function packValue<T>(country: string | null, key: string, day: string): T | null {
  return rowsFor(country).some((r) => r.key === key && r.validFrom <= day && (r.validUntil === null || day <= r.validUntil)) ? valuesFor(country).get<T & (number | boolean | string[])>(key, day) : null
}

/** Every language's text of a string, for a notification in each reader's language. */
function everyLanguage(key: Key): { title: string; translations: Record<string, { title: string }> } {
  const all = Object.fromEntries(strings.languages.map((l) => [l, strings.for(l)(key)]))
  const { [strings.source]: title, ...rest } = all
  return { title: title ?? '', translations: Object.fromEntries(Object.entries(rest).map(([l, tr]) => [l, { title: tr }])) }
}

const runsOn = (e: Item, day: string) => (text(e.startDate) ?? '9999') <= day && (!text(e.exitDate) || (text(e.exitDate) as string) >= day)

/**
 * The category of each job for indicator (g): its confirmed pay category, else its grade, else the job itself; as a
 * key the page words in the reader's language (`category:`, `grade:`, `job:`).
 */
async function categoryOfJobs(ctx: Ctx): Promise<Map<string, string>> {
  const [jobs, evaluations, categories] = await Promise.all([jobsOf(ctx), listAll(ctx, 'evaluations'), listAll(ctx, 'categories')])
  const confirmed = new Map(categories.filter((c) => c.confirmedOn).map((c) => [c.id, c.name]))
  const out = new Map<string, string>()
  for (const j of jobs) {
    const cat = evaluations.find((e) => e.job === j.ref)?.category
    const name = cat ? confirmed.get(cat) : undefined
    out.set(j.ref, name ? `category:${name}` : j.grade ? `grade:${j.grade}` : `job:${j.name}`)
  }
  return out
}

export const gapData = defineAction(
  app,
  {
    description:
      'The gender pay gap reports the caller may read and the questions on them (the caller’s own; for HR all): for every member the reports HR shared; for HR (compensation) also every legal entity with its headcount and whether and when it must report (country packs), every report and the gaps to justify or remedy with their joint assessment.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    const hr = await isHr(ctx)
    const reports = (await listAll(ctx, 'gapReports')).sort((a, b) => b.year - a.year)
    // The caller's own questions, or every question for HR; the collection's access decides.
    const questions = (await listAll(ctx, 'gapQuestions')).sort((a, b) => b.askedOn.localeCompare(a.askedOn))
    if (!hr) return { hr, today: null, entities: [], reports: reports.filter((r) => r.shared), findings: [], questions }
    const places = await placesOf(ctx)
    const day = companyDay(places.entities)
    const running = (await everyOf(ctx, 'employment@1')).filter((e) => runsOn(e, day))
    return {
      hr,
      today: day,
      entities: places.entities.map((e) => {
        const headcount = running.filter((x) => text(x.legalEntity) === e.ref).length
        const duty = dutiesFor(e.country, headcount, day, valuesFor(e.country), rowsFor(e.country)).find((d) => d.key === 'report') ?? null
        return { ref: e.ref, name: e.name, country: e.country, headcount, duty }
      }),
      reports,
      findings: await listAll(ctx, 'gapFindings'),
      questions,
    }
  },
)

export const runGapReport = defineAction(
  app,
  {
    title: 'Compute a gender pay gap report',
    description:
      'Computes the indicators (a)–(g) of Art. 9 Directive 2023/970 for a legal entity and a year as the HR person: everyone employed on the last day of the year (or today while it runs) whose pay they read in HR Core, base pay a year at full time and other pay of the year (recurring components in force for a year, one-time payments paid in it; no target bonus), in the legal entity’s currency. Gender is read from HR Core’s personal details and never kept (C4); a group with fewer than the pack’s minimum of either sex shows no figure. Computing again replaces a draft; a confirmed report stays. HR (compensation) with HR Core’s pay and personal-details rights.',
    effect: 'write',
    input: {
      legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity', description: 'A legal-entity@1 ref.' }),
      year: f.number({ required: true, integer: true, min: 2020, max: 2100, label: 'Year' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const places = await placesOf(ctx)
    const entity = places.entities.find((e) => e.ref === input.legalEntity)
    if (!entity) throw invalid('That is no legal entity of HR Core', ['legalEntity'])
    const today = companyDay(places.entities)
    if (`${input.year}-01-01` > today) throw invalid('That year has not begun', ['year'])
    const day = `${input.year}-12-31` < today ? `${input.year}-12-31` : today
    const [have] = await ctx.db.collection('gapReports').list({ where: { legalEntity: input.legalEntity, year: input.year }, limit: 1 })
    if (have?.state === 'confirmed') throw conflict('This report is confirmed; it stays as it was confirmed')
    const min = packValue<number>(entity.country, entity.country === 'DE' ? 'de.pay.request.minOtherSex' : 'eu.pay.request.minGroup', day) ?? 5
    const threshold = packValue<number>(entity.country, 'eu.pay.assessment.gapPercent', day) ?? 5
    const currency = entity.currency ?? 'EUR'
    const employments = (await everyOf(ctx, 'employment@1', { legalEntity: input.legalEntity })).filter((e) => runsOn(e, day))
    const [pay, time, components, details, categoryOf] = await Promise.all([
      everyOf(ctx, 'compensation@1'),
      everyOf(ctx, 'working-time@1'),
      everyOf(ctx, 'pay-component@1'),
      everyOf(ctx, 'personal-details@1'),
      categoryOfJobs(ctx),
    ])
    const of = (items: Item[], employment: string) => items.filter((i) => text(i.employment) === employment)
    const sexOf = new Map(details.map((d) => [text(d.employee) ?? '', (text(d.gender) as GapMember['sex']) ?? null]))
    const members: GapMember[] = []
    let left = 0
    for (const e of employments) {
      const base = inEffect(of(pay, e.ref), day)
      const hours = inEffect(of(time, e.ref), day)
      const amount = base?.amount as Money | undefined
      const yearly = amount && text(base?.interval) ? fullTimeYearly({ amount, interval: text(base?.interval) as PayInterval, paymentsPerYear: num(base?.paymentsPerYear) }, { weeklyHours: num(hours?.weeklyHours), fullTimeHours: num(hours?.fullTimeHours) }) : null
      const sex = sexOf.get(text(e.employee) ?? '') ?? null
      if (!yearly || yearly.currency !== currency || (sex !== 'female' && sex !== 'male')) {
        left++
        continue
      }
      // Other pay counts at full time too, as base pay does, so part-time people compare by what a full-time job pays.
      const weekly = num(hours?.weeklyHours)
      const full = num(hours?.fullTimeHours)
      const factor = weekly && full && weekly > 0 ? full / weekly : 1
      const extra = Math.round(extraOfYear(of(components, e.ref) as unknown as Component[], input.year, day, currency) * factor)
      // The hourly pay level divides by the hours of a full-time year where the person works (CE2).
      const fullWeek = full ?? places.locations.find((l) => l.ref === text(e.location))?.fullTimeHours ?? entity.fullTimeHours ?? 40
      members.push({ sex, base: cents(yearly.amount), extra, hours: fullWeek * 52, category: categoryOf.get(text(e.job) ?? '') ?? (text(e.jobTitle) ? `job:${text(e.jobTitle)}` : null) })
    }
    const values = {
      legalEntity: input.legalEntity,
      legalEntityName: entity.name,
      year: input.year,
      day,
      currency,
      min,
      threshold,
      indicators: indicatorsOf(members, min) as unknown as Record<string, unknown>,
      categories: categoriesOf(members, min) as unknown as Record<string, unknown>[],
      people: members.length,
      left,
      state: 'draft' as const,
      computedOn: today,
      computedBy: ctx.user.id,
    }
    return have ? ctx.db.collection('gapReports').update(have.id, values) : ctx.db.collection('gapReports').insert(values)
  },
)

async function reportOf(ctx: Ctx, id: string): Promise<Rec<'gapReports'>> {
  const r = await ctx.db.collection('gapReports').get(id)
  if (!r) throw notFound('Report')
  return r
}

export const confirmGapReport = defineAction(
  app,
  {
    title: 'Confirm a gender pay gap report',
    description:
      'Confirms a computed report after consulting the workers’ representatives (Art. 9(6)), naming them; it no longer changes. Every category whose gap reaches the threshold becomes a gap to justify by objective, gender-neutral criteria or to remedy. HR (compensation).',
    effect: 'write',
    input: { report: f.ref('gapReports', { required: true, label: 'Report' }), consultedWith: f.string({ maxLength: 300, label: 'Representatives consulted' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await reportOf(ctx, input.report)
    if (r.state !== 'draft') throw conflict('This report is confirmed already')
    const places = await placesOf(ctx)
    const saved = await ctx.db.collection('gapReports').update(r.id, { state: 'confirmed', confirmedOn: companyDay(places.entities), confirmedBy: ctx.user.id, consultedWith: trimmed(input.consultedWith) })
    for (const c of flagged((r.categories ?? []) as never, r.threshold ?? 5)) {
      await ctx.db.collection('gapFindings').insert({ report: r.id, category: c.category, gapBase: c.gapBase, gapExtra: c.gapExtra, state: 'open' })
    }
    return saved
  },
)

export const saveGapReport = defineAction(
  app,
  {
    title: 'Send or share a gender pay gap report',
    description:
      'For a confirmed report: the day it went to the monitoring body, from which open gaps get their six-month clock for the joint pay assessment (Art. 10(1)(c)), and whether every member reads it (indicator (g) is owed to all workers, Art. 9(9)). HR (compensation).',
    effect: 'write',
    input: { report: f.ref('gapReports', { required: true, label: 'Report' }), submittedOn: f.date({ label: 'Sent to the monitoring body on' }), shared: f.boolean({ label: 'Shared with every member' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await reportOf(ctx, input.report)
    if (r.state !== 'confirmed') throw conflict('Confirm the report first')
    const patch: Record<string, unknown> = {}
    if (input.shared !== undefined) patch.shared = input.shared
    if (input.submittedOn !== undefined) {
      patch.submittedOn = input.submittedOn
      const months = packValue<number>(null, 'eu.pay.assessment.remedyMonths', input.submittedOn ?? r.day) ?? 6
      for (const g of await listAll(ctx, 'gapFindings', { report: r.id })) {
        if (g.state === 'open') await ctx.db.collection('gapFindings').update(g.id, { assessmentDue: input.submittedOn ? addMonths(input.submittedOn, months) : null })
      }
    }
    return ctx.db.collection('gapReports').update(r.id, patch)
  },
)

export const saveGapFinding = defineAction(
  app,
  {
    title: 'Justify or remedy a gap',
    description:
      'Records for a gap of a confirmed report either an objective, gender-neutral justification (never that someone negotiated better), or a remedy with the day it is done, or leaves it open; and the joint pay assessment made with the representatives (reasons, measures, raises after returning from leave, evaluation of earlier measures). HR (compensation).',
    effect: 'write',
    input: {
      finding: f.ref('gapFindings', { required: true, label: 'Gap' }),
      state: f.enum(['open', 'justified', 'remedied'] as const, { required: true, label: 'State' }),
      justification: f.text({ maxLength: 4000, label: 'Reason' }),
      remedy: f.text({ maxLength: 4000, label: 'Remedy' }),
      remedyBy: f.date({ label: 'Remedied by' }),
      assessmentOn: f.date({ label: 'Joint assessment made on' }),
      representatives: f.string({ maxLength: 300, label: 'With' }),
      reasons: f.text({ maxLength: 4000, label: 'Reasons agreed' }),
      measures: f.text({ maxLength: 4000, label: 'Measures' }),
      leaveReturn: f.text({ maxLength: 1000, label: 'Raises after leave' }),
      evaluation: f.text({ maxLength: 4000, label: 'Evaluation' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const g = await ctx.db.collection('gapFindings').get(input.finding)
    if (!g) throw notFound('Gap')
    const justification = trimmed(input.justification)
    const remedy = trimmed(input.remedy)
    if (input.state === 'justified' && !justification) throw invalid('Give the objective, gender-neutral reason', ['justification'])
    if (input.state === 'remedied' && (!remedy || !input.remedyBy)) throw invalid('Say how and by when the gap is remedied', ['remedy', 'remedyBy'])
    return ctx.db.collection('gapFindings').update(g.id, {
      state: input.state,
      justification,
      remedy,
      remedyBy: input.remedyBy ?? null,
      assessmentOn: input.assessmentOn ?? null,
      representatives: trimmed(input.representatives),
      reasons: trimmed(input.reasons),
      measures: trimmed(input.measures),
      leaveReturn: trimmed(input.leaveReturn),
      evaluation: trimmed(input.evaluation),
    })
  },
)

export const askGapQuestion = defineAction(
  app,
  {
    title: 'Ask about a gender pay gap report',
    description: 'A worker or workers’ representative asks HR to clarify a shared report, including the reasons for a difference between women and men (Art. 9(10) Directive 2023/970). Only the person asking and HR read it; HR is told. Anyone who reads the report.',
    effect: 'write',
    input: {
      report: f.ref('gapReports', { required: true, label: 'Report' }),
      question: f.text({ required: true, maxLength: 2000, label: 'Question' }),
      asRepresentative: f.boolean({ label: 'As a workers’ representative' }),
    },
  },
  async (input, ctx) => {
    const r = await ctx.db.collection('gapReports').get(input.report)
    if (!r) throw notFound('Report')
    if (r.state !== 'confirmed') throw conflict('Only a confirmed report is asked about')
    const question = trimmed(input.question)
    if (!question) throw invalid('Say what you would like clarified', ['question'])
    const places = await placesOf(ctx)
    const made = await ctx.db.collection('gapQuestions').insert({ report: r.id, asker: ctx.user.id, asRepresentative: input.asRepresentative === true, question, askedOn: companyDay(places.entities) })
    const to = await hrPeople(ctx)
    const words = everyLanguage('notifyGapQuestion')
    if (to.length) await quietly(() => ctx.notify({ to: to.slice(0, 500), title: words.title, translations: words.translations, path: '/gap', key: `gapQuestion:${made.id}`, record: { collection: 'gapQuestions', id: made.id } }), null)
    return made
  },
)

export const answerGapQuestion = defineAction(
  app,
  {
    title: 'Answer a question about a gender pay gap report',
    description: 'HR answers a question about a report in text form; the person asking is told and reads it. An answer sent stays. HR (compensation).',
    effect: 'write',
    input: {
      question: f.ref('gapQuestions', { required: true, label: 'Question' }),
      answer: f.text({ required: true, maxLength: 10000, label: 'Answer' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const q = await ctx.db.collection('gapQuestions').get(input.question)
    if (!q) throw notFound('Question')
    if (q.answeredOn) throw conflict('This question is answered')
    const answer = trimmed(input.answer)
    if (!answer) throw invalid('Write the answer', ['answer'])
    const places = await placesOf(ctx)
    const saved = await ctx.db.collection('gapQuestions').update(q.id, { answer, answeredOn: companyDay(places.entities), answeredBy: ctx.user.id })
    const words = everyLanguage('notifyGapAnswer')
    await quietly(() => ctx.notify({ to: [q.asker], title: words.title, translations: words.translations, path: '/gap', key: `gapAnswer:${q.id}`, record: { collection: 'gapQuestions', id: q.id } }), null)
    return saved
  },
)
