import { defineAction, defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import { f, type Money } from '@openbase/app-sdk'
import app from '../openbase.app'
import { rowsFor, valuesFor } from '../rules/registry'
import type { Component } from '../shared/gap'
import { cents, fromCents, type PayInterval } from '../shared/pay'
import { averageMonth, type MonthPay } from '../shared/year-pay'
import { addMonths, asksCouncil, comparedSexes, componentsIssue, dueSoon, figureOf, inReminderWindow, lockedUntil, mainlyBy, REQUEST_COMPONENTS, statisticOf, type Figure, type Member, type RequestKind, type Sex } from '../shared/requests'
import { strings, type Key } from '../shared/strings'
import { companyDay, everyOf, formats, inEffect, jobsOf, num, placesOf, quietly, text, type Item } from './hr'
import { askCouncil, councilFor } from './council'
import { minimumGroup } from './minimum'
import { headcountAround } from './establishments'
import { personLanguage } from './letters'
import { conflict, forbidden, hrPeople, invalid, isHr, listAll, notFound, requireHr, trimmed, type Ctx, type Rec } from './model'
import { positionsOf } from './positions'

const runsOn = (e: Item, day: string) => (text(e.startDate) ?? '9999') <= day && (!text(e.exitDate) || (text(e.exitDate) as string) >= day)

/** Every language's text of a string, for a notification in each reader's language. */
function everyLanguage(key: Key, vars: Record<string, string | number> = {}): { title: string; translations: Record<string, { title: string }> } {
  const all = Object.fromEntries(strings.languages.map((l) => [l, strings.for(l)(key, vars)]))
  const { [strings.source]: title, ...rest } = all
  return { title: title ?? '', translations: Object.fromEntries(Object.entries(rest).map(([l, t]) => [l, { title: t }])) }
}

/** A pack value on a day, or null when no row covers it. */
function packValue<T>(country: string | null, key: string, day: string): T | null {
  return rowsFor(country).some((r) => r.key === key && r.validFrom <= day && (r.validUntil === null || day <= r.validUntil)) ? valuesFor(country).get<T & (number | boolean | string[])>(key, day) : null
}

export const askPayInfo = defineAction(
  app,
  {
    title: 'Ask for pay information',
    description:
      'A request for pay information (Art. 7 Directive 2023/970; in Germany § 10 EntgTranspG): the person asks for their own pay level and the comparison figures by sex for people doing the same work or work of equal value, optionally naming a comparison job. HR records a request a representative, the equality body or the works council passes on with the person’s consent (`employee`, `channel`). The due day follows the country pack: the shortest period that may apply. In Germany a new request within two years of an answered one needs a reason HR gives. Not legal advice.',
    effect: 'write',
    input: {
      question: f.text({ maxLength: 2000, label: 'Question' }),
      comparisonJob: f.string({ maxLength: 300, label: 'Comparison job', description: 'A job@1 ref; empty: the person’s own job.' }),
      components: f.json<string[]>({ label: 'Pay components', description: 'Up to two pay component kinds to be answered on their own: allowance, benefit, company-car, bonus, commission, special-payment, other.' }),
      employee: f.string({ maxLength: 300, label: 'Person', description: 'HR only: the employee@1 ref of the person a representative asks for.' }),
      channel: f.enum(['self', 'representative', 'equalityBody', 'worksCouncil'] as const, { label: 'Through' }),
      lockLiftedBecause: f.text({ maxLength: 1000, label: 'Why within two years', description: 'HR only: conditions changed substantially (§ 10(2) EntgTranspG).' }),
      followUpOf: f.string({ maxLength: 100, label: 'Clarifies', description: 'The id of an answered request of the same person this one asks to clarify (Art. 7(2) Directive): no two-year lock, straight to HR.' }),
      viaCouncil: f.boolean({ label: 'Through the works council', description: 'Ask the works council, which passes the request on without the name (Art. 7(1) Directive); required anyway where § 14 EntgTranspG applies; never for an executive in Germany, who asks the employer (§ 13(4)).' }),
    },
  },
  async (input, ctx) => {
    const hr = await isHr(ctx)
    if ((input.employee || input.lockLiftedBecause || (input.channel && input.channel !== 'self')) && !hr) throw forbidden('Only HR records a request for someone else or lifts the two-year lock')
    const people = await everyOf(ctx, 'employee@1')
    const person = input.employee ? people.find((p) => p.ref === input.employee) : people.find((p) => text(p.account) === ctx.user.id)
    if (!person) throw invalid(input.employee ? 'That is no person of HR Core' : 'HR Core knows no person with your account', ['employee'])
    const requester = text(person.account)
    if (!requester) throw invalid('This person has no account to read the answer', ['employee'])
    const places = await placesOf(ctx)
    const day = companyDay(places.entities)
    const employment = (await everyOf(ctx, 'employment@1', { employee: person.ref })).find((e) => runsOn(e, day))
    if (!employment) throw invalid('No running employment in HR Core', ['employee'])
    const legalEntity = text(employment.legalEntity)
    const country = places.entities.find((e) => e.ref === legalEntity)?.country ?? null
    const directive = packValue<number>(country, 'eu.pay.answer.months', day)
    const german = country === 'DE' ? packValue<number>(country, 'de.pay.request.answerMonths', day) : null
    const months = [directive, german].filter((m): m is number => m !== null)
    if (!months.length) throw invalid('No pay transparency rules apply to this legal entity yet', ['legalEntity'])
    const first = input.followUpOf ? await ctx.db.collection('requests').get(input.followUpOf) : null
    if (input.followUpOf) {
      if (!first || first.employee !== person.ref) throw notFound('Request')
      if (first.state !== 'answered') throw conflict('Only an answered request can be clarified')
      if (!trimmed(input.question)) throw invalid('Say what you would like clarified', ['question'])
    }
    const kind: RequestKind = first?.kind ?? (german !== null ? 'entgtranspg' : 'directive')
    const componentProblem = componentsIssue(input.components)
    if (componentProblem) throw invalid(componentProblem, ['components'])
    const components = input.components ?? []
    if (input.comparisonJob && !(await jobsOf(ctx)).some((j) => j.ref === input.comparisonJob)) throw invalid('That is no job of HR Core’s catalog', ['comparisonJob'])
    if (kind === 'entgtranspg' && !first) {
      const years = packValue<number>(country, 'de.pay.request.everyYears', day) ?? 2
      const last = (await listAll(ctx, 'requests', { employee: person.ref })).filter((r) => r.kind === 'entgtranspg' && r.state === 'answered').map((r) => r.answeredOn ?? r.receivedOn).sort().at(-1) ?? null
      const until = lockedUntil(last, years)
      if (until && day < until && !trimmed(input.lockLiftedBecause)) throw conflict(`A new request under the EntgTranspG is possible from ${until}, unless conditions changed substantially`, ['lockLiftedBecause'])
    }
    // § 14(1) EntgTranspG: bound by or applying a collective agreement with a works council, the person asks the works council.
    const self = (input.channel ?? 'self') === 'self' && !input.employee && !first
    // § 13(4): an executive (§ 5(3) BetrVG), whom the works council does not represent, asks the employer, and the works council is not told.
    const executive = country === 'DE' && employment.executive === true
    if (executive && input.viaCouncil) throw invalid('As an executive you ask the employer, not the works council (§ 13(4) EntgTranspG)', ['viaCouncil'])
    const found = self && !executive ? await councilFor(ctx, places, employment, day) : []
    // § 14(2): where the employer took answering over, the request goes to HR and the works council is only told.
    const [answering] = found.length && legalEntity ? await ctx.db.collection('answering').list({ where: { legalEntity }, limit: 1 }) : []
    const employerAnswers = answering?.employerAnswers === true
    const council = employerAnswers ? [] : found
    if (input.viaCouncil && !council.length && !employerAnswers) throw invalid('Your legal entity has no works council requests go through', ['viaCouncil'])
    // The German right exists only where the person's establishment has more than 200 people (§ 12(1)).
    const threshold = packValue<number>(country, 'de.pay.request.threshold', day) ?? 200
    const germanRight = kind === 'entgtranspg' && council.length > 0 && (await headcountAround(ctx, places, employment, day)) > threshold
    if (legalEntity && asksCouncil(council.length > 0, germanRight, input.viaCouncil === true)) {
      const routed = await askCouncil(ctx, council, { kind: germanRight ? 'entgtranspg' : 'directive', requester, employee: person.ref, legalEntity, employment, question: trimmed(input.question), comparisonJob: input.comparisonJob || null, components, day })
      if (routed) return { ...routed, routed: true }
    }
    const made = await ctx.db.collection('requests').insert({
      requester,
      employee: person.ref,
      employeeName: [text(person.firstName), text(person.lastName)].filter(Boolean).join(' '),
      legalEntity,
      kind,
      channel: input.channel ?? 'self',
      comparisonJob: input.comparisonJob || null,
      components,
      followUpOf: first?.id ?? null,
      question: trimmed(input.question),
      receivedOn: day,
      dueOn: addMonths(day, Math.min(...months)),
      lockLiftedBecause: trimmed(input.lockLiftedBecause),
      state: 'open',
      // tellCouncil writes the works council's notice as the app: the person asking writes only their request.
      councilInformed: employerAnswers ? found : null,
    })
    return made
  },
)

async function isExecutive(ctx: Ctx, places: Awaited<ReturnType<typeof placesOf>>, day: string): Promise<boolean> {
  const [me] = await everyOf(ctx, 'employee@1', { account: ctx.user.id })
  if (!me) return false
  const running = (await everyOf(ctx, 'employment@1', { employee: me.ref })).filter((e) => runsOn(e, day))
  return running.some((e) => e.executive === true && places.entities.find((p) => p.ref === text(e.legalEntity))?.country === 'DE')
}

export const requestList = defineAction(
  app,
  {
    description: 'Pay information requests: the caller’s own with their answers; for HR (compensation) every request with its due day and whether it is late.',
    effect: 'read',
    input: {},
  },
  async (_input, ctx) => {
    const hr = await isHr(ctx)
    const places = await placesOf(ctx)
    const day = companyDay(places.entities)
    const all = await listAll(ctx, 'requests')
    const rows = (hr ? all : all.filter((r) => r.requester === ctx.user.id)).map((r) => ({ ...r, late: r.state !== 'answered' && r.state !== 'withdrawn' && r.dueOn < day }))
    rows.sort((a, b) => b.receivedOn.localeCompare(a.receivedOn))
    const notices = hr ? await listAll(ctx, 'notices') : []
    // Requests made to the works council: the person's own, and for its members those they hold; HR reads none (§ 14).
    const council = (await listAll(ctx, 'councilRequests')).map((c) => ({ ...c, mine: c.requester === ctx.user.id, member: (c.council ?? []).includes(ctx.user.id), answerReady: false as boolean }))
    const answered = new Set(all.filter((r) => r.state === 'answered').map((r) => r.id))
    for (const c of council) c.answerReady = c.state === 'forwarded' && Boolean(c.request && answered.has(c.request))
    council.sort((a, b) => b.receivedOn.localeCompare(a.receivedOn))
    // Whether any works council takes requests today: the request dialog then offers the route; askPayInfo checks the person's own.
    // An employer that took answering over (§ 14(2)) has no route through the works council.
    const taken = new Set((await listAll(ctx, 'answering')).filter((a) => a.employerAnswers).map((a) => a.legalEntity))
    const bound = new Set(places.entities.filter((e) => e.collectiveBinding !== 'none' && !taken.has(e.ref)).map((e) => e.ref))
    const routes = bound.size > 0 && (await everyOf(ctx, 'works-council@1')).some((c) => bound.has(text(c.legalEntity) ?? '') && inEffect([c], day) && Array.isArray(c.members) && c.members.length > 0)
    // An executive in Germany asks the employer (§ 13(4)); read only where a route exists.
    const councilRoutes = routes && !(await isExecutive(ctx, places, day))
    // What the works council is told where the employer answers (§ 14(2)): its members read these, without names.
    const councilNotices = (await listAll(ctx, 'councilNotices')).filter((n) => (n.council ?? []).includes(ctx.user.id)).sort((a, b) => b.receivedOn.localeCompare(a.receivedOn))
    return { hr, today: day, requests: rows, council, councilNotices, councilRoutes, jobs: (await jobsOf(ctx)).map((j) => ({ ref: j.ref, name: j.name })), componentKinds: REQUEST_COMPONENTS, notices, entities: hr ? places.entities.map((e) => ({ ref: e.ref, name: e.name, country: e.country })) : [] }
  },
)

/** The group a job is compared in, and the job's name where the group holds more than that job. */
type Group = { label: string; jobs: Set<string>; jobName: string | null }

/** The group a job is compared in: its confirmed pay category, else the jobs of its grade, else the job alone. */
async function groupOf(ctx: Ctx, job: string, t: (k: Key, v?: Record<string, string | number>) => string): Promise<Group> {
  const [jobs, evaluations, categories] = await Promise.all([jobsOf(ctx), listAll(ctx, 'evaluations'), listAll(ctx, 'categories')])
  const category = evaluations.find((e) => e.job === job)?.category
  const confirmed = category ? categories.find((c) => c.id === category && c.confirmedOn) : null
  const name = jobs.find((j) => j.ref === job)?.name ?? null
  if (confirmed) return { label: t('groupCategory', { name: confirmed.name }), jobs: new Set(evaluations.filter((e) => e.category === confirmed.id).map((e) => e.job)), jobName: name }
  const grade = jobs.find((j) => j.ref === job)?.grade
  if (grade) return { label: t('groupGrade', { grade }), jobs: new Set(jobs.filter((j) => j.grade === grade).map((j) => j.ref)), jobName: name }
  return { label: t('groupJob', { name: name ?? '' }), jobs: new Set([job]), jobName: null }
}

/**
 * The people of a group in a calendar year (§ 11(3) EntgTranspG): every employment of the legal entity in one of the
 * group's jobs, but the person's own, with their average month at full time; read as the HR person, kept nowhere.
 */
async function groupYear(ctx: Ctx, legalEntity: string | null, jobs: Set<string>, except: string | null, year: number, currency: string, sexOf: Map<string, Sex | null>): Promise<{ sex: Sex | null; pay: MonthPay }[]> {
  const [employments, pay, time, components] = await Promise.all([
    everyOf(ctx, 'employment@1', legalEntity ? { legalEntity } : undefined),
    everyOf(ctx, 'compensation@1'),
    everyOf(ctx, 'working-time@1'),
    everyOf(ctx, 'pay-component@1'),
  ])
  const of = (items: Item[], employment: string) => items.filter((i) => text(i.employment) === employment)
  return employments
    .filter((e) => jobs.has(text(e.job) ?? '') && text(e.employee) !== except)
    .flatMap((e) => {
      const month = averageMonth({
        year,
        currency,
        start: text(e.startDate),
        exit: text(e.exitDate),
        pay: of(pay, e.ref).flatMap((i) => (i.amount && text(i.interval) && text(i.validFrom) ? [{ amount: i.amount as Money, interval: text(i.interval) as PayInterval, paymentsPerYear: num(i.paymentsPerYear), validFrom: text(i.validFrom) as string, validTo: text(i.validTo) }] : [])),
        time: of(time, e.ref).flatMap((i) => (text(i.validFrom) ? [{ weeklyHours: num(i.weeklyHours), fullTimeHours: num(i.fullTimeHours), validFrom: text(i.validFrom) as string, validTo: text(i.validTo) }] : [])),
        components: of(components, e.ref) as unknown as Component[],
      })
      return month ? [{ sex: sexOf.get(text(e.employee) ?? '') ?? null, pay: month }] : []
    })
}

export const draftAnswer = defineAction(
  app,
  {
    title: 'Draft the answer',
    description:
      'Drafts the answer to a pay information request as the HR person: the person’s own pay level (a year at full time and per hour), the group compared (the confirmed pay category of the job, else its grade, else the job) and, for each sex compared, in the same legal entity and currency: under the Directive the mean of pay a year at full time and per hour; under the EntgTranspG the median of the average monthly gross pay of the last calendar year at full time, of the other sex (§ 11(3)). Each named pay component the same way, among those of the group who receive it. Gender is read from HR Core’s personal details as the HR person and kept nowhere; a sex with fewer people than the pack’s minimum gets no figure. Under the EntgTranspG it checks the 200-person test and otherwise answers under the Directive. Also the published criteria. HR (compensation) with the pay and personal-details rights in HR Core.',
    effect: 'write',
    input: {
      request: f.ref('requests', { required: true, label: 'Request' }),
      substituteJob: f.string({ maxLength: 300, label: 'Compare instead with', description: 'A job@1 ref, when the job the person named is not comparable (§ 15(4) EntgTranspG); needs the reason.' }),
      substituteReason: f.text({ maxLength: 2000, label: 'Why the named job is not comparable' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await ctx.db.collection('requests').get(input.request)
    if (!r) throw notFound('Request')
    if (r.state === 'answered' || r.state === 'withdrawn') throw conflict('This request is closed')
    const substituteReason = trimmed(input.substituteReason)
    if (input.substituteJob && !substituteReason) throw invalid('Say why the named job is not comparable', ['substituteReason'])
    const catalog = input.substituteJob ? await jobsOf(ctx) : []
    if (input.substituteJob && !catalog.some((j) => j.ref === input.substituteJob)) throw invalid('That is no job of HR Core’s catalog', ['substituteJob'])
    const places = await placesOf(ctx)
    const day = companyDay(places.entities)
    const entity = places.entities.find((e) => e.ref === r.legalEntity)
    const country = entity?.country ?? null
    // Passed on by the works council without the name (§ 14): no own pay, the other sex of the sex the works council gave.
    const anonymous = !r.employee
    const language = await personLanguage(ctx, r.employee ?? null, r.legalEntity ?? null)
    const t = strings.for(language)
    const { positions } = await positionsOf(ctx, r.legalEntity ? { legalEntity: r.legalEntity } : {})
    const own = anonymous ? null : positions.find((p) => p.employee === r.employee)
    if (!anonymous && !own?.pay) throw invalid('HR Core shows you no pay for this person', ['request'])
    let kind = r.kind
    if (kind === 'entgtranspg' && own) {
      // § 12(1): the right exists only in establishments of more than 200 people.
      const threshold = packValue<number>(country, 'de.pay.request.threshold', day) ?? 200
      const employment = (await everyOf(ctx, 'employment@1', { employee: own.employee })).find((e) => e.ref === own.employment)
      const around = employment ? await headcountAround(ctx, places, employment, day) : positions.length
      if (around <= threshold) kind = 'directive'
    }
    const statistic: 'mean' | 'median' = kind === 'entgtranspg' ? 'median' : 'mean'
    const min = minimumGroup(country, day)
    const job = input.substituteJob || r.comparisonJob || own?.job || null
    const group = job ? await groupOf(ctx, job, t) : { label: t('groupJob', { name: own?.jobTitle ?? '' }), jobs: new Set<string>(), jobName: null }
    const currency = own?.pay?.currency ?? positions.find((p) => p.pay && p.job && group.jobs.has(p.job))?.pay?.currency ?? entity?.currency ?? 'EUR'
    const details = await everyOf(ctx, 'personal-details@1')
    const sexOf = new Map(details.map((d) => [text(d.employee) ?? '', (text(d.gender) as Sex | null) ?? null]))
    const hours = entity?.fullTimeHours ?? null
    const hourly = (yearly: number) => (hours ? Math.round(yearly / (hours * 52)) : null)
    const members: Member[] = positions
      .filter((p) => p.pay && p.pay.currency === currency && p.job && group.jobs.has(p.job) && p.employee !== r.employee)
      .map((p) => ({ sex: sexOf.get(p.employee) ?? null, yearly: cents(p.pay!.amount), hourly: hourly(cents(p.pay!.amount)) }))
    const asking = anonymous ? ((r.askerSex as Sex | undefined) ?? null) : (sexOf.get(r.employee ?? '') ?? null)
    const sexes = comparedSexes(kind, asking)
    const figures = Object.fromEntries(sexes.map((s) => [s, figureOf(members, s, statistic, min)])) as Record<string, Figure>
    // § 11(3) EntgTranspG: the median of the average monthly gross pay of the last calendar year, at full time; the
    // named components (§ 10(1)) for both kinds, among those of the group who receive them.
    const named = (r.components ?? []) as string[]
    const year = Number(r.receivedOn.slice(0, 4)) - 1
    const german = kind === 'entgtranspg'
    const inYear = german || named.length ? await groupYear(ctx, r.legalEntity ?? null, group.jobs, r.employee ?? null, year, currency, sexOf) : []
    const ofSex = (s: 'female' | 'male') => inYear.filter((m) => m.sex === s)
    const monthly = Object.fromEntries(sexes.map((s) => [s, statisticOf(ofSex(s).map((m) => m.pay.total), statistic, min)])) as Record<string, number | null>
    const componentFigures = Object.fromEntries(
      named.map((k) => [k, Object.fromEntries(sexes.map((s) => {
        const values = ofSex(s).flatMap((m) => (m.pay.components[k] ? [german ? m.pay.components[k]! : m.pay.components[k]! * 12] : []))
        return [s, statisticOf(values, statistic, min)]
      }))]),
    ) as Record<string, Record<string, number | null>>
    // § 15(4): under the EntgTranspG the answer says whether the comparison job is done mainly by the other sex.
    const mainly = german && sexes.length === 1 ? mainlyBy(inYear.map((m) => m.sex), sexes[0]!) : null
    const money = (c: number | null) => (c === null ? null : { amount: fromCents(c), currency })
    const amount = (m: Money | null, per: 'year' | 'hour' | 'month') => (m ? `${new Intl.NumberFormat(language, { style: 'currency', currency: m.currency }).format(Number(m.amount))} ${t(per === 'year' ? 'perYearFullTime' : per === 'month' ? 'perMonthFullTime' : 'perHour')}` : '')
    const kindName = (k: string) => t(k === 'other' ? 'kindOtherPay' : (`kind_${k}` as Key))
    const whoOf = (s: 'female' | 'male') => t(s === 'female' ? (statistic === 'median' ? 'answerMedianWomen' : 'answerMeanWomen') : statistic === 'median' ? 'answerMedianMen' : 'answerMeanMen')
    const ownYearly = own?.pay ? cents(own.pay.amount) : null
    const policy = r.legalEntity ? (await listAll(ctx, 'policies', { legalEntity: r.legalEntity }))[0] : undefined
    const lines = [
      anonymous ? t('answerHelloCouncil') : t('answerHello', { name: r.employeeName ?? '' }),
      t(kind === 'entgtranspg' ? 'answerIntroDe' : 'answerIntro', { date: new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${r.receivedOn}T00:00:00Z`)) }),
      ...(ownYearly === null ? [] : [hourly(ownYearly) === null ? t('answerOwnYearly', { yearly: amount(money(ownYearly), 'year') }) : t('answerOwn', { yearly: amount(money(ownYearly), 'year'), hourly: amount(money(hourly(ownYearly)), 'hour') })]),
      ...(input.substituteJob ? [t('answerSubstitute', { job: catalog.find((j) => j.ref === r.comparisonJob)?.name ?? '', reason: substituteReason ?? '' })] : []),
      // Where the group holds more than one job, the answer says which job brought the person into it.
      group.jobName ? t('answerGroupOfJob', { group: group.label, job: group.jobName }) : t('answerGroup', { group: group.label }),
      ...(german ? [t('answerYearDe', { year })] : []),
      ...sexes.map((s) => {
        if (german) return `${whoOf(s)}: ${monthly[s] !== null && monthly[s] !== undefined ? amount(money(monthly[s]!), 'month') : t('answerTooFew', { min })}`
        const fig = figures[s]
        return fig ? `${whoOf(s)}: ${amount(money(fig.yearly), 'year')}${fig.hourly !== null ? `, ${amount(money(fig.hourly), 'hour')}` : ''}` : `${whoOf(s)}: ${t('answerTooFew', { min })}`
      }),
      ...(mainly === null ? [] : [t(sexes[0] === 'male' ? (mainly ? 'answerMainlyMen' : 'answerNotMainlyMen') : mainly ? 'answerMainlyWomen' : 'answerNotMainlyWomen')]),
      ...named.flatMap((k) =>
        sexes.every((s) => (componentFigures[k]?.[s] ?? null) === null)
          ? [t('answerComponentNone', { component: kindName(k), year, reason: t('answerTooFew', { min }) })]
          : sexes.map((s) => {
              const c = componentFigures[k]?.[s] ?? null
              return t('answerComponentLine', { component: kindName(k), year, who: whoOf(s), amount: c === null ? t('answerTooFew', { min }) : amount(money(c), german ? 'month' : 'year') })
            }),
      ),
      policy?.published && policy.criteria ? t('answerCriteria', { criteria: policy.criteria }) : t('answerNoCriteria'),
      t('answerUse'),
    ]
    return ctx.db.collection('requests').update(r.id, {
      kind,
      state: 'drafted',
      draftedBy: ctx.user.id,
      substituteJob: input.substituteJob || null,
      substituteReason: input.substituteJob ? substituteReason : null,
      answer: { statistic, min, group: group.label, own: ownYearly === null ? null : { yearly: ownYearly, hourly: hourly(ownYearly), currency }, figures, year, ...(german ? { monthly, mainlyOtherSex: mainly } : {}), components: componentFigures },
      answerText: lines.join('\n\n'),
    })
  },
)

export const sendAnswer = defineAction(
  app,
  {
    title: 'Send the answer',
    description: 'Sends the drafted answer, as HR checked and edited it, to the person who asked: they read it in Compensation and are told. The day it was sent is kept as proof. HR (compensation).',
    effect: 'write',
    input: {
      request: f.ref('requests', { required: true, label: 'Request' }),
      answerText: f.text({ required: true, maxLength: 20000, label: 'Answer' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await ctx.db.collection('requests').get(input.request)
    if (!r) throw notFound('Request')
    if (r.state !== 'drafted') throw conflict('Draft the answer before sending it')
    const answerText = trimmed(input.answerText)
    if (!answerText) throw invalid('The answer is empty', ['answerText'])
    const places = await placesOf(ctx)
    const sent = await ctx.db.collection('requests').update(r.id, { state: 'answered', answerText, answeredOn: companyDay(places.entities), answeredBy: ctx.user.id })
    const words = everyLanguage('notifyAnswer')
    await quietly(() => ctx.notify({ to: [r.requester], title: words.title, translations: words.translations, path: '/transparency', key: `answer:${r.id}`, record: { collection: 'requests', id: r.id } }), null)
    const notice = r.councilNotice ? await ctx.db.collection('councilNotices').get(r.councilNotice) : null
    if (notice) {
      await ctx.db.collection('councilNotices').update(notice.id, { answeredOn: sent.answeredOn })
      const told = everyLanguage('notifyCouncilAnswered')
      await quietly(() => ctx.notify({ to: notice.council ?? [], title: told.title, translations: told.translations, path: '/transparency', key: `noticeAnswer:${notice.id}`, record: { collection: 'councilNotices', id: notice.id } }), null)
    }
    return sent
  },
)

export const withdrawRequest = defineAction(
  app,
  {
    title: 'Withdraw a request',
    description: 'The person who asked withdraws their request while it is not answered.',
    effect: 'write',
    input: { request: f.ref('requests', { required: true, label: 'Request' }) },
  },
  async (input, ctx) => {
    const r = await ctx.db.collection('requests').get(input.request)
    if (!r) throw notFound('Request')
    if (r.requester !== ctx.user.id) throw forbidden('Only the person who asked withdraws a request')
    if (r.state === 'answered' || r.state === 'withdrawn') throw conflict('This request is closed')
    return ctx.db.collection('requests').update(r.id, { state: 'withdrawn' })
  },
)

export const tellDelay = defineAction(
  app,
  {
    title: 'Tell the person the answer is late',
    description: 'HR tells the person asking, in text form, that the answer cannot come by the due day and why (§ 15(3) EntgTranspG); the due day stays and the answer follows without further delay. Only for requests under the EntgTranspG: under the Directive two months stay two months (Art. 7(4)). The day and the reason are kept and the person is told. HR (compensation).',
    effect: 'write',
    input: {
      request: f.ref('requests', { required: true, label: 'Request' }),
      reason: f.text({ required: true, maxLength: 2000, label: 'Why the answer is late' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const r = await ctx.db.collection('requests').get(input.request)
    if (!r) throw notFound('Request')
    if (r.state === 'answered' || r.state === 'withdrawn') throw conflict('This request is closed')
    // Art. 7(4) of the Directive allows two months and no more; only the EntgTranspG knows the notice of § 15(3).
    if (r.kind !== 'entgtranspg') throw conflict('Under the Directive the answer is due within two months, without extension')
    const reason = trimmed(input.reason)
    if (!reason) throw invalid('Say why the answer is late', ['reason'])
    const places = await placesOf(ctx)
    const day = companyDay(places.entities)
    const saved = await ctx.db.collection('requests').update(r.id, { delayToldOn: day, delayReason: reason })
    const words = everyLanguage('notifyDelay')
    await quietly(() => ctx.notify({ to: [r.requester], title: words.title, translations: words.translations, path: '/transparency', key: `delay:${r.id}:${day}`, record: { collection: 'requests', id: r.id } }), null)
    return saved
  },
)

/**
 * Reminds HR once of every unanswered request due within two weeks, in one notification; returns how many.
 * Which requests HR heard of is kept in the one `reminders` record, written before HR is told: a run at the same
 * moment that wrote it first is the one that tells (OPEN-315).
 */
export async function remindDueRequests(ctx: Ctx): Promise<number> {
  const places = await placesOf(ctx)
  const day = companyDay(places.entities)
  const [requests, [kept]] = await Promise.all([listAll(ctx, 'requests'), ctx.db.collection('reminders').list({ limit: 1 })])
  const inWindow = inReminderWindow(requests, day)
  const due = dueSoon(inWindow, day, new Set(kept?.requests ?? []))
  if (!due.length) return 0
  // Only what is still in the window is kept: an answered or withdrawn request never comes back into it.
  const values = { requests: inWindow.map((r) => r.id), on: day }
  try {
    if (kept) await ctx.db.collection('reminders').update(kept.id, values, { expectedVersion: kept.version })
    else await ctx.db.collection('reminders').insert(values)
  } catch (err) {
    if (err instanceof OpenBaseError && err.status === 409) return 0
    throw err
  }
  const to = await hrPeople(ctx)
  const words = everyLanguage('notifyDueSoon', { count: due.length })
  if (to.length) await quietly(() => ctx.notify({ to: to.slice(0, 500), title: words.title, translations: words.translations, path: '/transparency', key: `due:${day}:${due[0]!.id}`, record: { collection: 'requests', id: due[0]!.id } }), null)
  return due.length
}

export const remindDue = defineTrigger(app, { on: { schedule: 'daily', at: '07:00' }, as: 'app', description: 'Reminds HR (compensation) once of each pay information request due within two weeks and not answered' }, async (_event, ctx) => {
  await remindDueRequests(ctx)
})

export const sendNotice = defineAction(
  app,
  {
    title: 'Send the yearly notice',
    description: 'Tells everyone with a running employment in a legal entity of their right to ask for pay information and how (Art. 7(3) Directive 2023/970), once a year; the day and how many were told are kept as proof. Sending again in the same year tells everyone again. HR (compensation).',
    effect: 'write',
    input: { legalEntity: f.string({ required: true, maxLength: 300, label: 'Legal entity', description: 'A legal-entity@1 ref.' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    const places = await placesOf(ctx)
    if (!places.entities.some((e) => e.ref === input.legalEntity)) throw invalid('That is no legal entity of HR Core', ['legalEntity'])
    const day = companyDay(places.entities)
    const running = (await everyOf(ctx, 'employment@1', { legalEntity: input.legalEntity })).filter((e) => runsOn(e, day))
    const people = await everyOf(ctx, 'employee@1')
    const accountOf = new Map(people.map((p) => [p.ref, text(p.account)]))
    const to = [...new Set(running.flatMap((e) => { const a = accountOf.get(text(e.employee) ?? ''); return a ? [a] : [] }))]
    const year = Number(day.slice(0, 4))
    const [have] = await ctx.db.collection('notices').list({ where: { legalEntity: input.legalEntity, year }, limit: 1 })
    const values = { legalEntity: input.legalEntity, year, sentOn: day, sentBy: ctx.user.id, people: to.length }
    const notice = have ? await ctx.db.collection('notices').update(have.id, values) : await ctx.db.collection('notices').insert(values)
    const words = everyLanguage('notifyNotice')
    const at = Date.now()
    for (let i = 0; i < to.length; i += 500) {
      await quietly(() => ctx.notify({ to: to.slice(i, i + 500), title: words.title, translations: words.translations, path: '/transparency', key: `notice:${notice.id}:${at}`, record: { collection: 'notices', id: notice.id } }), null)
    }
    return notice
  },
)

export type RequestRow = Rec<'requests'> & { late: boolean }

export const tellCouncil = defineTrigger(
  app,
  { on: { collection: 'requests', event: 'created' }, as: 'app', description: 'Tells the works council of a pay information request where the employer took answering over (§ 14(2) EntgTranspG), without the name' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    const r = await ctx.db.collection('requests').get(event.recordId)
    if (!r || !r.councilInformed?.length || r.councilNotice || !r.legalEntity) return
    const notice = await ctx.db.collection('councilNotices').insert({ legalEntity: r.legalEntity, council: r.councilInformed, kind: r.kind, comparisonJob: r.comparisonJob ?? null, receivedOn: r.receivedOn })
    await ctx.db.collection('requests').update(r.id, { councilNotice: notice.id })
    const words = everyLanguage('notifyCouncilInformed')
    await quietly(() => ctx.notify({ to: r.councilInformed ?? [], title: words.title, translations: words.translations, path: '/transparency', key: `notice:${notice.id}`, record: { collection: 'councilNotices', id: notice.id } }), null)
  },
)
