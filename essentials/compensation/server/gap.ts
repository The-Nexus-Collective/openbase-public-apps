import { defineAction, defineTrigger } from '@openbase/app-sdk/server'
import { f, type Money } from '@openbase/app-sdk'
import app from '../openbase.app'
import { rowsFor, valuesFor } from '../rules/registry'
import { dutiesFor } from '../shared/duties'
import { categoriesOf, extraOfYear, flagged, indicatorsOf, pairwise, SEGMENTS, segmentGaps, tenureBand, type Component, type GapMember, type PayBasis } from '../shared/gap'
import { raisedAfter, sharesOf } from '../shared/leave-return'
import { cents, fullTimeYearly, type PayInterval } from '../shared/pay'
import { methodHtml, reportHtml } from '../shared/method'
import { minimumGroup } from './minimum'
import { addMonths } from '../shared/requests'
import { strings, type Key } from '../shared/strings'
import { companyDay, everyOf, formats, inEffect, jobsOf, num, placesOf, quietly, text, type Item } from './hr'
import { conflict, hrPeople, invalid, isHr, listAll, notFound, requireHr, trimmed, type Ctx, type Rec } from './model'

/** A pack value on a day, or null when no row covers it. */
function packValue<T>(country: string | null, key: string, day: string): T | null {
  return rowsFor(country).some((r) => r.key === key && r.validFrom <= day && (r.validUntil === null || day <= r.validUntil)) ? valuesFor(country).get<T & (number | boolean | string[])>(key, day) : null
}

/** Every language's text of a string, for a notification in each reader's language. */
function everyLanguage(key: Key, vars: Record<string, string | number> = {}): { title: string; translations: Record<string, { title: string }> } {
  const all = Object.fromEntries(strings.languages.map((l) => [l, strings.for(l)(key, vars)]))
  const { [strings.source]: title, ...rest } = all
  return { title: title ?? '', translations: Object.fromEntries(Object.entries(rest).map(([l, tr]) => [l, { title: tr }])) }
}

const runsOn = (e: Item, day: string) => (text(e.startDate) ?? '9999') <= day && (!text(e.exitDate) || (text(e.exitDate) as string) >= day)

/**
 * The category of each job for indicator (g): its confirmed pay category, else its grade, else the job itself; as a
 * key the page words in the reader's language (`category:`, `grade:`, `job:`).
 */
export async function categoryOfJobs(ctx: Ctx): Promise<Map<string, string>> {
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

/** A person counted in a gap figure, with who they are, for HR's own checks; never kept. */
export type CountedMember = GapMember & { employee: string; employment: string; job: string | null; location: string | null; team: string | null; startDate: string | null; kinds: Record<string, number> }

/**
 * Everyone of a legal entity employed on `day` whose pay the caller reads in HR Core, in the legal entity's currency,
 * as women and men with pay a year at full time; and how many were left out. Gender is read here and never kept (C4).
 */
async function membersOf(ctx: Ctx, places: Awaited<ReturnType<typeof placesOf>>, entity: Awaited<ReturnType<typeof placesOf>>['entities'][number], year: number, day: string): Promise<{ members: CountedMember[]; left: number }> {
  const currency = entity.currency ?? 'EUR'
  const employments = (await everyOf(ctx, 'employment@1', { legalEntity: entity.ref })).filter((e) => runsOn(e, day))
  const [pay, time, components, details, categoryOf] = await Promise.all([
    everyOf(ctx, 'compensation@1'),
    everyOf(ctx, 'working-time@1'),
    everyOf(ctx, 'pay-component@1'),
    everyOf(ctx, 'personal-details@1'),
    categoryOfJobs(ctx),
  ])
  const of = (items: Item[], employment: string) => items.filter((i) => text(i.employment) === employment)
  const sexOf = new Map(details.map((d) => [text(d.employee) ?? '', (text(d.gender) as GapMember['sex']) ?? null]))
  const members: CountedMember[] = []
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
    const parts = of(components, e.ref) as unknown as Component[]
    const extra = Math.round(extraOfYear(parts, year, day, currency) * factor)
    const kinds = Object.fromEntries([...new Set(parts.map((p) => p.kind))].map((k) => [k, Math.round(extraOfYear(parts.filter((p) => p.kind === k), year, day, currency) * factor)]))
    // The hourly pay level divides by the hours of a full-time year where the person works (CE2).
    const fullWeek = full ?? places.locations.find((l) => l.ref === text(e.location))?.fullTimeHours ?? entity.fullTimeHours ?? 40
    members.push({ employee: text(e.employee) ?? '', employment: e.ref, job: text(e.job), location: text(e.location), team: text(e.team), startDate: text(e.startDate), kinds, sex, base: cents(yearly.amount), extra, hours: fullWeek * 52, category: categoryOf.get(text(e.job) ?? '') ?? (text(e.jobTitle) ? `job:${text(e.jobTitle)}` : null) })
  }
  return { members, left }
}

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
    if (have && have.state !== 'draft') throw conflict('This report is signed off or waits for its sign-off; it stays as it is')
    const min = minimumGroup(entity.country, day)
    const threshold = packValue<number>(entity.country, 'eu.pay.assessment.gapPercent', day) ?? 5
    const currency = entity.currency ?? 'EUR'
    const { members, left } = await membersOf(ctx, places, entity, input.year, day)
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
      'Asks management to confirm a computed report after consulting the workers’ representatives (Art. 9(6)), naming them: the Approvals app signs it off; without it the report is confirmed at once. Confirmed it no longer changes, and every category whose gap reaches the threshold becomes a gap to justify by objective, gender-neutral criteria or to remedy. HR (compensation).',
    effect: 'write',
    input: { report: f.ref('gapReports', { required: true, label: 'Report' }), consultedWith: f.string({ maxLength: 300, label: 'Representatives consulted' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await reportOf(ctx, input.report)
    if (r.state !== 'draft') throw conflict('This report is signed off or waits for its sign-off')
    // askReportSignOff asks the Approvals app; the report is confirmed once it is approved, or at once without it.
    return ctx.db.collection('gapReports').update(r.id, { state: 'inApproval', approval: null, confirmedBy: ctx.user.id, consultedWith: trimmed(input.consultedWith) })
  },
)

/** Confirms a report: it no longer changes, and every category at or over the threshold becomes a gap to handle. */
async function confirmReport(ctx: Ctx, r: Rec<'gapReports'>): Promise<void> {
  const places = await placesOf(ctx)
  const gaps = flagged((r.categories ?? []) as never, r.threshold ?? 5)
  await ctx.db.collection('gapReports').update(r.id, { state: 'confirmed', confirmedOn: companyDay(places.entities) })
  // Atomic writes do not cover records with a revision guarantee: one insert per gap, a handful per report.
  for (const c of gaps) await ctx.db.collection('gapFindings').insert({ report: r.id, category: c.category, gapBase: c.gapBase, gapExtra: c.gapExtra, state: 'open' })
}

type Approvals = {
  call(format: 'approval@1', action: 'request', input: Record<string, unknown>, options: { idempotencyKey: string }): Promise<{ status: 'ok'; result: { id: string; state: string } } | { status: 'none' }>
}

export const askReportSignOff = defineTrigger(
  app,
  { on: { collection: 'gapReports', event: 'updated' }, as: 'app', description: 'Asks the Approvals app to sign off a gender pay gap report that waits for it; without the Approvals app the report is confirmed at once' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const r = await ctx.db.collection('gapReports').get(event.recordId)
    if (!r || r.state !== 'inApproval' || r.approval) return
    const by = r.confirmedBy
    if (!by) return confirmReport(ctx, r)
    const title = everyLanguage('reportApprovalTitle', { entity: r.legalEntityName ?? '', year: r.year })
    const line = (key: Key, value: string) => ({ label: strings.for(strings.source)(key), labels: strings.byLanguage(key), value })
    const indicators = (r.indicators ?? {}) as { meanGap?: number | null; medianGap?: number | null }
    const shown = (g: number | null | undefined) => (g === null || g === undefined ? '–' : `${g} %`)
    let asked: Awaited<ReturnType<Approvals['call']>>
    try {
      asked = await (ctx.formats as unknown as Approvals).call(
        'approval@1',
        'request',
        {
          subject: by,
          requestedBy: by,
          kind: 'compensation-gap-report',
          target: `gapReport:${r.id}`,
          title: title.title.slice(0, 200),
          titles: Object.fromEntries(Object.entries(title.translations).map(([l, tr]) => [l, tr.title.slice(0, 200)])),
          summary: [line('peopleCounted', String(r.people ?? 0)), line('indicatorA', shown(indicators.meanGap)), line('indicatorC', shown(indicators.medianGap)), line('consultedWith', r.consultedWith ?? '–')],
        },
        { idempotencyKey: `gapReport:${r.id}:${r.version}` },
      )
    } catch {
      // The same request still running, or Approvals refusing it: the report keeps waiting, never confirmed unsigned.
      return
    }
    if (asked.status === 'ok') await ctx.db.collection('gapReports').update(r.id, { approval: asked.result.id })
    else await confirmReport(ctx, r)
  },
)

/** The report waiting for the sign-off `ref` in the Approvals app, if any. */
export async function reportOfApproval(ctx: Ctx, ref: string): Promise<Rec<'gapReports'> | null> {
  const [r] = await ctx.db.collection('gapReports').list({ where: { approval: ref }, limit: 1 })
  return r && r.state === 'inApproval' ? r : null
}

/** Approved in the Approvals app: the report is confirmed. */
export async function reportApproved(ctx: Ctx, r: Rec<'gapReports'>): Promise<void> {
  await confirmReport(ctx, r)
}

/** Rejected in the Approvals app: the report is a draft again, to compute or confirm anew. */
export async function reportRejected(ctx: Ctx, r: Rec<'gapReports'>): Promise<void> {
  await ctx.db.collection('gapReports').update(r.id, { state: 'draft', approval: null, confirmedBy: null })
}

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
      const due = input.submittedOn ? addMonths(input.submittedOn, months) : null
      // Atomic writes do not cover records with a revision guarantee: one update per open gap, a handful per report.
      for (const g of await listAll(ctx, 'gapFindings', { report: r.id })) {
        if (g.state === 'open' && g.assessmentDue !== due) await ctx.db.collection('gapFindings').update(g.id, { assessmentDue: due })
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
      'Records for a gap of a confirmed report either an objective, gender-neutral justification (never that someone negotiated better), or a remedy with the day it is done, or leaves it open; and the joint pay assessment made with the representatives (reasons, measures, raises after returning from leave, evaluation of earlier measures) and the day it went to the monitoring body (Art. 10(3)). HR (compensation).',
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
      assessmentSentOn: f.date({ label: 'Assessment sent to the monitoring body on' }),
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
      assessmentSentOn: input.assessmentSentOn ?? null,
    })
  },
)

/** The returns of a legal entity from leave-return@1, or null where no app shares them or it refuses the reader. */
async function returnsOf(ctx: Ctx, legalEntity: string): Promise<Item[] | null> {
  const out: Item[] = []
  let cursor: string | undefined
  try {
    for (let page = 0; page < 50; page++) {
      const res = await formats(ctx).list('leave-return@1', { limit: 100, where: { legalEntity }, ...(cursor ? { cursor } : {}) })
      out.push(...res.items)
      if (!res.next) break
      cursor = res.next
    }
  } catch {
    return null
  }
  return out
}

export const leaveReturnShares = defineAction(
  app,
  {
    title: 'Count raises after leave',
    description:
      'For the joint pay assessment of a report (Art. 10(2)(e) Directive 2023/970): of the women and men of the report’s legal entity who came back in its year from maternity, paternity, parental or carers’ leave (leave-return@1, which HR Leave keeps: only the day, never which leave), how many got a raise of base pay at full time within a year of coming back. Read as the HR person, who needs HR Leave’s HR right and HR Core’s pay and personal-details rights; answers only the counts and keeps nothing. `available` is false where no app shares the returns or it refuses the reader. HR (compensation).',
    effect: 'read',
    input: { report: f.ref('gapReports', { required: true, label: 'Report' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await ctx.db.collection('gapReports').get(input.report)
    if (!r) throw notFound('Report')
    const none = { returned: 0, raised: 0 }
    const returns = await returnsOf(ctx, r.legalEntity)
    if (!returns) return { available: false, year: r.year, women: none, men: none }
    // One return per person: the first of the year.
    const first = new Map<string, string>()
    for (const x of returns) {
      const day = text(x.returnedOn)
      const employment = text(x.employment)
      if (!day || !employment || !day.startsWith(`${r.year}-`)) continue
      if (!first.has(employment) || day < first.get(employment)!) first.set(employment, day)
    }
    if (!first.size) return { available: true, year: r.year, women: none, men: none }
    const places = await placesOf(ctx)
    const today = companyDay(places.entities)
    const [employments, pay, time, details] = await Promise.all([everyOf(ctx, 'employment@1', { legalEntity: r.legalEntity }), everyOf(ctx, 'compensation@1'), everyOf(ctx, 'working-time@1'), everyOf(ctx, 'personal-details@1')])
    const sexOf = new Map(details.map((d) => [text(d.employee) ?? '', text(d.gender)]))
    const people = employments.filter((e) => first.has(e.ref)).map((e) => {
      const hours = time.filter((h) => text(h.employment) === e.ref)
      const steps = pay.filter((p) => text(p.employment) === e.ref).flatMap((p) => {
        const from = text(p.validFrom)
        const amount = p.amount as Money | undefined
        const at = from ? inEffect(hours, from) : null
        const yearly = from && amount && text(p.interval) ? fullTimeYearly({ amount, interval: text(p.interval) as PayInterval, paymentsPerYear: num(p.paymentsPerYear) }, { weeklyHours: num(at?.weeklyHours), fullTimeHours: num(at?.fullTimeHours) }) : null
        return from && yearly ? [{ validFrom: from, yearly: cents(yearly.amount), currency: yearly.currency }] : []
      })
      return { sex: sexOf.get(text(e.employee) ?? '') ?? null, raised: raisedAfter(first.get(e.ref)!, steps, today) }
    })
    return { available: true, year: r.year, ...sharesOf(people) }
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

export const makeMethodDocument = defineAction(
  app,
  {
    title: 'Make the method document of a report',
    description: 'Makes the method of a gender pay gap report as a PDF for the workers’ representatives (Art. 9(6)): who was counted on which day, what counts as pay, the hourly basis, how a gap and the groups are formed, the smallest group shown, the threshold and who was consulted, in the language of the legal entity’s country. The report’s own numbers only. Made again, it replaces the earlier one. HR (compensation).',
    effect: 'write',
    input: { report: f.ref('gapReports', { required: true, label: 'Report' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await reportOf(ctx, input.report)
    const places = await placesOf(ctx)
    const country = places.entities.find((e) => e.ref === r.legalEntity)?.country ?? null
    const byCountry: Record<string, string> = { DE: 'de', AT: 'de', PL: 'pl', NO: 'nb' }
    const language = byCountry[country ?? ''] ?? strings.source
    const html = methodHtml({ legalEntityName: r.legalEntityName ?? null, year: r.year, day: r.day, people: r.people ?? 0, left: r.left ?? 0, min: r.min ?? 5, threshold: r.threshold ?? 5, consultedWith: r.consultedWith ?? null }, language, companyDay(places.entities))
    const job = await ctx.files.renderPdf({
      html,
      page: { size: 'A4', margin: '22mm' },
      name: strings.for(language)('methodTitle', { entity: r.legalEntityName ?? '', year: r.year }).slice(0, 150),
      into: { collection: 'gapReports', field: 'method' },
      trigger: 'methodMade',
      data: { report: r.id },
    })
    return { job: job.id }
  },
)

export const methodMade = defineTrigger(app, { on: { files: true }, as: 'actor', description: 'Keeps the method document on its report' }, async (event, ctx) => {
  if (event.kind !== 'files' || event.status !== 'done' || !event.file) return
  const { report } = (event.data ?? {}) as { report?: string }
  const r = report ? await ctx.db.collection('gapReports').get(report) : null
  if (!r) return
  await ctx.db.collection('gapReports').update(r.id, { method: event.file as never })
})

export const pairwiseCheck = defineAction(
  app,
  {
    title: 'Compare pay pair by pair',
    description: 'The pairwise view of a legal entity as HR reads pay today (BAG 23 October 2025, 8 AZR 300/24: one colleague of the other sex doing work of equal value and paid more suffices for the presumption): each woman and man with the colleagues of the other sex in the same category (confirmed pay category, else grade, else job) paid more, a year at full time with other pay, and the largest difference. Computed as the HR person and kept nowhere (C4). HR (compensation) with HR Core’s pay and personal-details rights. Not legal advice.',
    effect: 'read',
    input: { legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity', description: 'A legal-entity@1 ref.' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const places = await placesOf(ctx)
    const entity = places.entities.find((e) => e.ref === input.legalEntity)
    if (!entity) throw invalid('That is no legal entity of HR Core', ['legalEntity'])
    const day = companyDay(places.entities)
    const [{ members }, people] = await Promise.all([membersOf(ctx, places, entity, Number(day.slice(0, 4)), day), everyOf(ctx, 'employee@1')])
    const names = new Map(people.map((p) => [p.ref, [text(p.firstName), text(p.lastName)].filter(Boolean).join(' ')]))
    return { day, currency: entity.currency ?? 'EUR', people: members.length, rows: pairwise(members).map((r) => ({ ...r, name: names.get(r.employee) ?? '' })) }
  },
)

export const makeReportPdf = defineAction(
  app,
  {
    title: 'Make a gender pay gap report as a PDF',
    description: 'Makes a report as a PDF to hand over or send: who was counted, indicators (a)–(f) and (g) per category as the report keeps them, in the language of the legal entity’s country. Made again, it replaces the earlier one. HR (compensation).',
    effect: 'write',
    input: { report: f.ref('gapReports', { required: true, label: 'Report' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await reportOf(ctx, input.report)
    const places = await placesOf(ctx)
    const country = places.entities.find((e) => e.ref === r.legalEntity)?.country ?? null
    const byCountry: Record<string, string> = { DE: 'de', AT: 'de', PL: 'pl', NO: 'nb' }
    const language = byCountry[country ?? ''] ?? strings.source
    const html = reportHtml({ legalEntityName: r.legalEntityName ?? null, year: r.year, day: r.day, people: r.people ?? 0, left: r.left ?? 0, min: r.min ?? 5, threshold: r.threshold ?? 5, consultedWith: r.consultedWith ?? null, indicators: (r.indicators ?? {}) as Record<string, unknown>, categories: (r.categories ?? []) as never }, language, companyDay(places.entities))
    const job = await ctx.files.renderPdf({ html, page: { size: 'A4', margin: '18mm' }, name: strings.for(language)('reportOf', { entity: r.legalEntityName ?? '', year: r.year }).slice(0, 150), into: { collection: 'gapReports', field: 'pdf' }, trigger: 'reportPdfMade', data: { report: r.id } })
    return { job: job.id }
  },
)

export const reportPdfMade = defineTrigger(app, { on: { files: true }, as: 'actor', description: 'Keeps the report’s PDF on it' }, async (event, ctx) => {
  if (event.kind !== 'files' || event.status !== 'done' || !event.file) return
  const { report } = (event.data ?? {}) as { report?: string }
  const r = report ? await ctx.db.collection('gapReports').get(report) : null
  if (r) await ctx.db.collection('gapReports').update(r.id, { pdf: event.file as never })
})

const COMPONENT_KINDS = ['allowance', 'benefit', 'company-car', 'bonus', 'commission', 'special-payment', 'other'] as const

export const gapAnalysis = defineAction(
  app,
  {
    title: 'Analyse the pay gap',
    description: 'HR’s analysis of a legal entity and year beyond the report: the mean and median gap of all pay, base pay, other pay or one component kind (among those who receive it), per segment: pay category, job family, level, years in the company, location or team; a segment with fewer than the pack’s minimum of women or men shows no figure. Read as the HR person and kept nowhere (C4). HR (compensation) with HR Core’s pay and personal-details rights.',
    effect: 'read',
    input: {
      legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity' }),
      year: f.number({ required: true, integer: true, min: 2020, max: 2100, label: 'Year' }),
      pay: f.string({ required: true, maxLength: 40, label: 'Pay compared', description: 'total, base, extra, or kind:<component kind>.' }),
      segment: f.enum(SEGMENTS, { required: true, label: 'Per' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const pay = input.pay as PayBasis
    if (!['total', 'base', 'extra'].includes(pay) && !(pay.startsWith('kind:') && (COMPONENT_KINDS as readonly string[]).includes(pay.slice(5)))) throw invalid('Compare total, base, extra or one component kind', ['pay'])
    const places = await placesOf(ctx)
    const entity = places.entities.find((e) => e.ref === input.legalEntity)
    if (!entity) throw invalid('That is no legal entity of HR Core', ['legalEntity'])
    const today = companyDay(places.entities)
    if (`${input.year}-01-01` > today) throw invalid('That year has not begun', ['year'])
    const day = `${input.year}-12-31` < today ? `${input.year}-12-31` : today
    const min = minimumGroup(entity.country, day)
    const [{ members }, jobs, teams] = await Promise.all([membersOf(ctx, places, entity, input.year, day), input.segment === 'family' || input.segment === 'level' ? jobsOf(ctx) : Promise.resolve([]), input.segment === 'team' ? quietly(() => everyOf(ctx, 'team@1'), []) : Promise.resolve([])])
    const job = new Map(jobs.map((j) => [j.ref, j]))
    const location = new Map(places.locations.map((l) => [l.ref, l.name]))
    const team = new Map(teams.map((x) => [x.ref, text(x.name) ?? '']))
    const segmentOf = (m: CountedMember): string | null => {
      if (input.segment === 'none') return 'all'
      if (input.segment === 'category') return m.category
      if (input.segment === 'family') return m.job ? (job.get(m.job)?.family ?? null) : null
      if (input.segment === 'level') return m.job ? ([job.get(m.job)?.track, job.get(m.job)?.level].filter(Boolean).join(' · ') || null) : null
      if (input.segment === 'tenure') return tenureBand(m.startDate, day)
      if (input.segment === 'location') return m.location ? (location.get(m.location) ?? null) : null
      return m.team ? (team.get(m.team) ?? null) : null
    }
    return { day, min, people: members.length, rows: segmentGaps(members, pay, segmentOf as never, min) }
  },
)
