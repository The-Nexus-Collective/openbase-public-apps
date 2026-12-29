import { defineAction, defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import { APP_ACTOR_ID, f } from '@openbase/app-sdk'
import { HALF } from '../contract'
import app from '../openbase.app'
import { addDays, countryCode, isDay, maxDay, minDay, overlaps, round, type Day, type Facts, type PlannedDay } from '../rules/core'
import type { AccountUnit } from '../rules/leave'
import { leavePackFor } from '../rules/registry'
import { approvalKind, typeKey, healthTypeOf, inCountry, offeredIn, shownAsOf, teamTypeOf, typeOfAbsence, typesFor, type TypeDef } from '../shared/catalog'
import { countDays, countFrom, totalOf, type CountedDay, type Half } from '../shared/counting'
import { inEveryLanguage, inPeriod, strings, type Key, type Localized } from '../shared/strings'
import { accountLines, isNoCountry, policyIn, shortfall, stateOf, syncAccount, type StateReads } from './account'
import { runDuties, tellNoCountry } from './duties'
import { keepHolidays } from './holidays'
import { hrPeople } from './scopes'
import { usesPlan } from './plan'
import { accountOf, countryOf, employmentOn, employmentsOf, factsOf, formats, getEmployment, payrollChildren, plannedDays, type Employment } from './hr'
import { conflict, forbidden, invalid, isHealth, isHr, listAll, manages, notFound, type Absence, type Ctx } from './model'
import { dayOf } from './zones'

const OPEN = ['requested', 'approved'] as const

/** The types of a legal entity's country, with the company's choices. */
export async function typesOf(ctx: Ctx, country: string | null): Promise<TypeDef[]> {
  return typesFor(leavePackFor(country).types, await listAll(ctx, 'types', {}))
}

/** The yearly limit of a type with its own (company days, or the pack's dated value), in its unit. */
/** Whether a dated flag HR keeps for the employment holds on a day. */
function flagOn(facts: Facts, kind: string, on: Day): boolean {
  return facts.flags.some((f) => f.kind === kind && f.from <= on && (f.to === null || on <= f.to))
}

/** The span of the flag that holds on a day. */
function flagSpan(facts: Facts, kind: string, on: Day): { from: Day; to: Day | null } | null {
  const f = facts.flags.find((x) => x.kind === kind && x.from <= on && (x.to === null || on <= x.to))
  return f ? { from: f.from, to: f.to } : null
}

function limitOf(t: TypeDef, country: string | null, on: Day): number | null {
  if (t.limitDays !== null) return t.limitDays
  if (!t.limit) return null
  const pack = leavePackFor(country)
  const v = pack.values.find((r) => r.key === t.limit!.key && r.validFrom <= on && (r.validUntil === null || on <= r.validUntil))?.value
  return typeof v === 'number' ? v : null
}

/** Time's overtime account of an employment (L27). Without Time in the workspace there is none to draw on. */
/** Time's overtime account on a day, and what taking `hours` off would cost it (null from a holder that does not say). */
async function overtimeBalance(ctx: Ctx, employment: string, on: Day, hours: number, by: 'person' | 'employer'): Promise<{ hours: number; floor: number; cost: number | null }> {
  const res = await formats(ctx).call('overtime-account@1', 'balance', { employment, on, hours, by })
  if (res.status === 'none') throw conflict('HR Time keeps the overtime account, and no app of the workspace holds it')
  const cost = res.result.cost
  return { hours: Number(res.result.hours ?? 0), floor: Number(res.result.floor ?? 0), cost: typeof cost === 'number' && Number.isFinite(cost) ? cost : null }
}

/** A dated value of the employment's country pack, or null. */
function valueOf(country: string | null, key: string | undefined, on: Day): number | null {
  if (!key) return null
  const v = leavePackFor(country).values.find((r) => r.key === key && r.validFrom <= on && (r.validUntil === null || on <= r.validUntil))?.value
  return typeof v === 'number' ? v : null
}

/** § 45 (1) SGB V: child sick days for a child younger than 12 (no age limit for a disabled child, which HR books as such). */
const CHILD_SICK_AGE_UNDER = 12

/**
 * A limit per child (§ 45 SGB V): the days for this child in the year, and all children together under the yearly
 * cap; a single parent (the flag `single-parent`) has the higher numbers. Leave keeps no children: Payroll data answers how
 * many there are under 12 (payroll-facts@1, P5); without it HR enters the figure `children`. The person names which one (1, 2, …).
 */
async function childLimit(
  ctx: Ctx,
  input: { type: TypeDef; country: string | null; employment: string; facts: Facts; mine: readonly Absence[]; child: number | null; these: number; on: Day },
): Promise<{ over: boolean; issue: string }> {
  const limit = input.type.limit!
  // Payroll data keeps the children (P5): asked first, Leave's own figure and flag where it does not answer.
  const asked = await payrollChildren(ctx, input.employment, input.on, CHILD_SICK_AGE_UNDER)
  const children = asked ? asked.count : ((await listAll(ctx, 'facts', { employment: input.employment, kind: 'figure', key: 'children' })).map((f) => f.value ?? 0).pop() ?? 1)
  if (!input.child) throw invalid('Name the child', ['child: 1 for the first child, 2 for the second …'])
  if (input.child > Math.max(1, children)) throw invalid('No such child', [`child: ${asked ? 'HR Payroll data knows' : 'HR recorded'} ${children} child(ren) under ${CHILD_SICK_AGE_UNDER}`])
  const single = asked?.singleParent === true || input.facts.flags.some((f) => f.kind === 'single-parent' && f.from <= input.on && (f.to === null || input.on <= f.to))
  const perChild = valueOf(input.country, single ? (limit.single ?? limit.key) : limit.key, input.on)
  const cap = valueOf(input.country, single ? (limit.capSingle ?? limit.cap) : limit.cap, input.on)
  const year = input.on.slice(0, 4)
  const same = input.mine.filter((a) => typeOfAbsence(a) === input.type.key && (OPEN as readonly string[]).includes(a.state) && a.startDate.startsWith(year))
  const forChild = same.filter((a) => (a.child ?? 1) === input.child).reduce((s, a) => s + limitDays((a.days ?? []) as CountedDay[]), 0)
  const all = same.reduce((s, a) => s + limitDays((a.days ?? []) as CountedDay[]), 0)
  if (perChild !== null && forChild + input.these > perChild + 1e-6) return { over: true, issue: `child ${input.child}: limit ${perChild}, used ${forChild}` }
  if (cap !== null && all + input.these > cap + 1e-6) return { over: true, issue: `all children: limit ${cap}, used ${all}` }
  return { over: false, issue: '' }
}

/** One day of a release in hours: the hours asked for, at most what the day plans, as a share of the day. */
function inHoursOf(plan: readonly PlannedDay[], hours: number, unit: AccountUnit, takes: boolean): CountedDay[] {
  const p = plan[0]
  if (!p || p.hours <= 0 || (p.reason !== 'working' && p.reason !== 'company-day')) return []
  const h = round(Math.min(hours, p.hours), 2)
  const share = round(h / p.hours, 4)
  return [{ date: p.date, share, hours: h, amount: takes ? (unit.unit === 'hours' ? h : share) : 0 }]
}

/**
 * PL18, PL19: the person takes the release in days or in hours, chosen with the first request of the year and
 * kept for it. In hours a part-timer gets the hours pro rata to the FTE, rounded up to a full hour.
 */
export function chosenLimit(input: { type: TypeDef; country: string | null; facts: Facts; mine: readonly Absence[]; inHours: boolean; days: readonly CountedDay[]; on: Day }): { over: boolean; issue: string } {
  const year = input.on.slice(0, 4)
  const same = input.mine
    .filter((a) => typeOfAbsence(a) === input.type.key && (OPEN as readonly string[]).includes(a.state) && a.startDate.startsWith(year))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const chosen = same[0] ? Boolean(same[0].inHours) : input.inHours
  if (chosen !== input.inHours) throw conflict(chosen ? 'This year the release is taken in hours' : 'This year the release is taken in days', [`chosen with the first request of ${year}`])
  if (chosen) {
    const fte = Math.min(1, input.facts.workingTime.find((w) => w.from <= input.on && (w.to === null || input.on <= w.to))?.fte ?? 1)
    const full = valueOf(input.country, input.type.limit!.hoursKey, input.on)
    if (full === null) return { over: false, issue: '' }
    const limit = Math.ceil(round(full * fte, 6))
    const used = same.reduce((s, a) => s + ((a.days ?? []) as CountedDay[]).reduce((x, d) => x + d.hours, 0), 0)
    const these = input.days.reduce((s, d) => s + d.hours, 0)
    return used + these > limit + 1e-6 ? { over: true, issue: `limit ${limit} hours, used ${used}` } : { over: false, issue: '' }
  }
  const limit = valueOf(input.country, input.type.limit!.key, input.on)
  const used = same.reduce((s, a) => s + limitDays((a.days ?? []) as CountedDay[]), 0) + (input.type.acrossEmployers ? (input.facts.previous[input.type.acrossEmployers] ?? 0) : 0)
  const these = limitDays(input.days)
  return limit !== null && used + these > limit + 1e-6 ? { over: true, issue: `limit ${limit} days, used ${used}` } : { over: false, issue: '' }
}

/** The days of an absence as a limit counts them: each working day by its share. */
const limitDays = (days: readonly CountedDay[]) => round(days.filter((d) => d.hours > 0).reduce((s, d) => s + d.share, 0), 4)

/** Tells people about an absence, each in their own language. */
export async function tell(ctx: Ctx, to: (string | null | undefined)[], absence: Pick<Absence, 'id'>, key: Key, vars: Readonly<Record<string, Localized>>): Promise<void> {
  const people = [...new Set(to.filter((p): p is string => !!p))]
  if (!people.length) return
  const { [strings.source]: title = '', ...others } = inEveryLanguage(key, vars)
  await ctx.notify({
    to: people,
    record: { collection: 'absences', id: absence.id },
    title,
    translations: Object.fromEntries(Object.entries(others).map(([language, text]) => [language, { title: text }])),
    path: `/absences/${absence.id}`,
    key: `${key}:${absence.id}`,
    group: `absence:${absence.id}`,
  })
}

/** The Openbase account of the employment's manager at HR Core, or null. */
async function managerOf(ctx: Ctx, employment: Employment): Promise<string | null> {
  const e = await formats(ctx).get(employment.ref)
  const manager = typeof e?.manager === 'string' ? e.manager : null
  if (!manager) return null
  const p = await formats(ctx).get(manager)
  return typeof p?.account === 'string' ? p.account : null
}

const nameOf = async (ctx: Ctx, person: string) => (await ctx.people.get(person))?.name ?? ''

/** What a request or an import asks for: an absence of one person, by type and days. */
export type AbsenceInput = {
  type: string
  startDate: string
  endDate: string
  half?: Half | null
  comment?: string | null
  person?: string | null
  employment?: string | null
  partTimeWork?: boolean | null
  planned?: boolean | null
  child?: number | null
  hours?: number | null
  /** Asked for without a last day: `endDate` is the provisional one (types that take nothing, such as sickness). */
  openEnd?: boolean | null
  /** The requested absence this one replaces when it is edited: left out of the overlap, balance and limits. */
  replaces?: string | null
  /** Absences this one may lie over because they give way to it (own leave under company leave): left out of the overlap only. */
  besides?: readonly string[] | null
}

/** How far ahead an open-ended absence runs until its last day is known. */
export const OPEN_AHEAD_DAYS = 6

/** The provisional last day of an open-ended absence: OPEN_AHEAD_DAYS past its first day or the person's today, whichever is later. */
async function openEndOf(ctx: Ctx, input: { startDate: Day; endDate?: Day | null; person?: string | null; employment?: string | null }): Promise<Day> {
  const list = await employmentsOf(ctx, input.person ?? ctx.user.id)
  const employment = (input.employment ? list.find((e) => e.ref === input.employment) : null) ?? employmentOn(list, input.startDate)
  const today = await dayOf(ctx, employment)
  return maxDay(input.endDate ?? input.startDate, addDays(maxDay(input.startDate, today), OPEN_AHEAD_DAYS))
}

/** Pre-read steady HR/configuration facts that an import step passes in explicitly. */
export type AbsenceReads = StateReads & {
  isHr?: () => Promise<boolean>
  isHealth?: () => Promise<boolean>
  employmentsOf?: (person: string) => Promise<Employment[]>
  countryOf?: (legalEntity: string) => Promise<string | null>
  factsOf?: (employment: Employment) => Promise<Facts>
  plannedDays?: (employment: string, from: Day, to: Day) => Promise<PlannedDay[]>
}

/**
 * Checks an absence by every rule and answers what to insert, reading only: the request action and the import's
 * dry run share it (ADR 0014), so both refuse the same.
 */
export async function prepareAbsence(input: AbsenceInput, ctx: Ctx, reads?: AbsenceReads) {
    const issues: string[] = []
    if (!isDay(input.startDate) || !isDay(input.endDate)) issues.push('startDate, endDate: days, YYYY-MM-DD')
    else if (input.endDate < input.startDate) issues.push('endDate: on or after startDate')
    const half: Half = input.half ?? 'none'
    if (input.startDate === input.endDate && half === 'both') issues.push('half: one day is half at the start or at the end, not both')
    if (issues.length) throw invalid('The absence is incomplete', issues)

    const self = ctx.user.id
    const person = input.person ?? self
    const hr = reads?.isHr ? await reads.isHr() : await isHr(ctx)
    const forOther = person !== self
    if (forOther && !hr && !(await manages(ctx, person))) throw forbidden('Only HR for leave, or the person’s manager, books an absence for someone else')

    const list = reads?.employmentsOf ? await reads.employmentsOf(person) : await employmentsOf(ctx, person)
    const employment = input.employment ? list.find((e) => e.ref === input.employment) : employmentOn(list, input.startDate)
    if (!employment) throw conflict('No employment at HR Core covers this period', ['employment: HR Core has no employment of this person on the first day'])
    if (input.startDate < employment.start || (employment.exit && input.endDate > employment.exit)) throw invalid('The absence lies outside the employment', [`period: from ${employment.start}${employment.exit ? ` until ${employment.exit}` : ''}`])

    const country = reads?.countryOf ? await reads.countryOf(employment.legalEntity) : await countryOf(ctx, employment.legalEntity)
    const all = reads?.typeRows ? typesFor(leavePackFor(country).types, await reads.typeRows()) : await typesOf(ctx, country)
    const type = all.find((t) => t.key === input.type && t.active)
    if (!type || !offeredIn(type, employment.legalEntity) || !inCountry(type, country)) throw invalid('Unknown type', [`type: not a type of this legal entity, or switched off`])
    if (half !== 'none' && !type.halfDays) throw invalid('This type takes whole days', ['half: none'])
    // Statutory types HR records (maternity, long leave) are booked by HR; a person asks for the others.
    if (!forOther && type.bookedBy === 'hr') throw forbidden('HR for leave books this type')
    if (forOther && !hr && type.bookedBy === 'hr') throw forbidden('HR for leave books this type')
    // The manager sees every sickness only as sick, so a kind of sickness beyond that is the person's or HR's to record.
    if (forOther && healthTypeOf(type) && !(reads?.isHealth ? await reads.isHealth() : await isHealth(ctx))) throw forbidden('HR (leave, health), or the person, records this kind of absence')

    const mine = (await listAll(ctx, 'absences', { person })).filter((a) => a.id !== input.replaces)
    // A sickness that interrupts leave may lie over approved leave: it gives those days back once certified (L8, PL12).
    const interrupts = (a: (typeof mine)[number]) => type.interruptsLeave && a.state === 'approved' && all.find((t) => t.key === typeOfAbsence(a))?.counts === 'annual'
    const clash = mine.find((a) => !input.besides?.includes(a.id) && (OPEN as readonly string[]).includes(a.state) && overlaps({ from: a.startDate, to: a.endDate }, { from: input.startDate, to: input.endDate }) && !interrupts(a))
    if (clash) throw conflict('Another absence covers some of these days', [`overlaps the absence ${clash.startDate} to ${clash.endDate}`])

    if (input.openEnd && type.counts !== 'none') throw invalid('Only a type that takes nothing, such as sickness, is asked for without an end', ['openEnd'])
    const loaded = await stateOf(ctx, employment, reads?.factsOf ? await reads.factsOf(employment) : undefined, reads)
    const state = { ...loaded, absences: loaded.absences.filter((a) => a.id !== input.replaces) }
    const plan = reads?.plannedDays ? await reads.plannedDays(employment.ref, input.startDate, input.endDate) : await plannedDays(ctx, employment.ref, input.startDate, input.endDate)
    const takes = type.counts !== 'none'
    // PL18, PL19: a release taken in hours is one day with the hours asked for, at most the day's planned hours.
    const inHours = input.hours !== undefined && input.hours !== null
    if (inHours && (type.limit?.choose !== 'days-or-hours-per-year' || input.startDate !== input.endDate || half !== 'none')) throw invalid('Only a release chosen in hours is asked for in hours, one day at a time', ['hours'])
    const days: CountedDay[] = inHours ? inHoursOf(plan, input.hours!, state.unit, takes) : countDays({ unit: state.unit, plan, from: input.startDate, to: input.endDate, half, takes })
    if (inHours && !days.length) throw invalid('This day is no working day', ['startDate'])
    const amount = totalOf(days)
    if (takes && amount <= 0) throw invalid('These days are no working days', ['period: holidays and days off take nothing'])

    let warning: string | null = null
    if (type.counts === 'annual') {
      const short = shortfall(state, days)
      const allowed = accountLines(state).negativeAllowed
      // PL14: leave HR sends someone on during notice is limited to the year's share up to the end, overdue days
      // excepted. The pack already gives the share up to the exit, so it is what the account holds; HR is warned.
      const duringNotice = Boolean(state.pack.noticeShare && forOther && hr && state.facts.exit && input.endDate <= state.facts.exit)
      if (duringNotice && short > 1e-6) warning = 'beyond-notice-share'
      else if (short > allowed + 1e-6) {
        if (!hr) throw conflict('Not enough leave left', [`short by ${short} ${state.unit.unit}`])
        warning = 'below-zero'
      }
    }
    // A type's own limit counts days (a half day as half), also where the account keeps hours; the previous
    // employer's days count where the law says so (on-demand leave, PL13).
    if (type.requiresFlag && !state.facts.flags.some((f) => f.kind === type.requiresFlag && f.from <= input.startDate && (f.to === null || input.startDate <= f.to))) {
      throw conflict('HR confirms this first', [`flag ${type.requiresFlag}: HR records that the person may use it this year`])
    }
    const lastDay = state.facts.lastWorkingDay ?? state.facts.exit
    if (type.duringNotice && (!lastDay || input.endDate > lastDay)) {
      throw conflict('Only during the notice period', ['HR Core records an exit, and the absence ends on or before the last day'])
    }
    if (type.limit?.choose === 'days-or-hours-per-year') {
      const checked = chosenLimit({ type, country, facts: state.facts, mine, inHours, days, on: input.startDate })
      if (checked.over) {
        if (!hr) throw conflict('More than the law allows this year', [checked.issue])
        warning = 'over-limit'
      }
    }
    // A company type's yearly days may differ by policy: the legal entity's, or one person's (L1).
    const byPolicy = type.source === 'company' ? policyIn(state, Number(input.startDate.slice(0, 4)), type.key).limitDays : null
    const withFlag = type.limit?.withFlag && flagOn(state.facts, type.limit.withFlag.flag, input.startDate) ? type.limit.withFlag.key : null
    const limit =
      type.limit?.per === 'child' || type.limit?.choose ? null : type.counts === 'own' || type.limit ? (byPolicy ?? limitOf(withFlag ? { ...type, limit: { ...type.limit!, key: withFlag } } : type, country, input.startDate)) : null
    if (type.limit?.per === 'child') {
      const checked = await childLimit(ctx, { type, country, employment: employment.ref, facts: state.facts, mine, child: input.child ?? null, these: limitDays(days), on: input.startDate })
      if (checked.over) {
        if (!hr) throw conflict('More than the law allows for a sick child this year', [checked.issue])
        warning = 'over-limit'
      }
    }
    if (limit !== null) {
      const year = input.startDate.slice(0, 4)
      // `per: 'flag'`: the span of the flag the type requires on the first day (one notice period), else the calendar year.
      const span = type.limit?.per === 'flag' ? flagSpan(state.facts, type.requiresFlag ?? '', input.startDate) : null
      const counted = (a: Absence) => (span ? a.startDate >= span.from && (span.to === null || a.startDate <= span.to) : a.startDate.startsWith(year))
      const prior =
        mine.filter((a) => typeOfAbsence(a) === type.key && (OPEN as readonly string[]).includes(a.state) && counted(a)).reduce((s, a) => s + limitDays((a.days ?? []) as CountedDay[]), 0) +
        (type.acrossEmployers && employment.start.startsWith(year) ? (state.facts.previous[type.acrossEmployers] ?? 0) : 0)
      const these = limitDays(days)
      const over = type.limit?.per === 'occasion' ? these > limit + 1e-6 : prior + these > limit + 1e-6
      if (over) {
        if (!hr) throw conflict('More than this type allows', [`limit ${limit}, used ${prior}`])
        warning = 'over-limit'
      }
    }
    // L27: time off in lieu takes its hours from Time's overtime account. What a draw costs is Time's (the hours
    // divided by its factor, by country and who sets it, or by the legal entity), so Leave asks Time what these
    // hours and the open requests would cost on the first day and refuses what would cross the floor. A holder
    // that does not say the cost leaves a check on the hours, which binds only the person; Time's draw decides.
    if (type.drawsOvertime) {
      const hours = round(days.reduce((s, d) => s + d.hours, 0), 2)
      if (hours <= 0) throw invalid('These days are no working days', ['period: holidays and days off take nothing'])
      const open = round(mine.filter((a) => typeOfAbsence(a) === type.key && a.state === 'requested').reduce((s, a) => s + ((a.days ?? []) as CountedDay[]).reduce((x, d) => x + d.hours, 0), 0), 2)
      const held = await overtimeBalance(ctx, employment.ref, input.startDate, round(hours + open, 2), forOther ? 'employer' : 'person')
      const cost = held.cost ?? hours + open
      if (held.hours - cost < held.floor - 1e-6) {
        if (held.cost !== null || !forOther) throw conflict('Not enough hours on the overtime account', [`${round(held.hours, 2)} hours, these and the open requests cost ${round(cost, 2)}, floor ${held.floor}`])
        warning = 'over-limit'
      }
    }
    if (type.askAheadDays && !hr && input.startDate < addDays(state.today, type.askAheadDays)) throw conflict(`Ask for this type ${type.askAheadDays} days ahead`, [`startDate: ${addDays(state.today, type.askAheadDays)} or later`])
    // PL8: a part of a day only while less than a full day is left.
    if (state.unit.unit === 'hours' && state.unit.partDays === 'below-one-day' && half !== 'none' && type.counts === 'annual' && accountLines(state).available >= state.unit.hoursPerDay) {
      throw invalid('Leave is taken in whole days while a full day is left', ['half: none'])
    }

    const data = {
      person,
      employment: employment.ref,
      type: teamTypeOf(type),
      healthType: healthTypeOf(type),
      shownAs: shownAsOf(type),
      startDate: input.startDate,
      endDate: input.endDate,
      half,
      away: type.away ? ('yes' as const) : ('no' as const),
      amount,
      unit: state.unit.unit,
      days,
      comment: input.comment?.trim() || null,
      bookedBy: forOther ? self : null,
      partTimeWork: hr && input.partTimeWork ? true : null,
      // Only a legal entity that keeps a leave plan collects one; elsewhere the tick is not offered and not kept.
      planned: input.planned && usesPlan(state.facts, input.startDate) ? true : null,
      child: type.limit?.per === 'child' || type.namesChild ? (input.child ?? null) : null,
      inHours: inHours ? true : null,
      openEnd: input.openEnd ? true : null,
      team: employment.team,
      state: 'requested' as const,
    }
    return { data, amount, unit: state.unit.unit, warning }
}

export const requestAbsence = defineAction(
  app,
  {
    title: 'Request absence',
    description:
      'Requests an absence for the calling person, or books one for someone else (HR for leave, or the person’s manager). Counts the working days or hours it takes from HR Core’s planned hours (holidays and days off take nothing), checks overlaps, the leave balance after open requests and a type’s own yearly limit, and keeps it as requested. Approvals decides types that need approval; types without, sickness and bookings by HR or the manager are approved at once. Answers the absence with what it takes.',
    effect: 'write',
    api: true,
    input: {
      type: f.string({ required: true, maxLength: 60, label: 'Type' }),
      startDate: f.date({ required: true, label: 'From' }),
      endDate: f.date({ label: 'Until', description: 'The last day; left out only with openEnd.' }),
      openEnd: f.boolean({ label: 'Open end', description: 'No last day yet (types that take nothing, such as sickness): the absence runs a week ahead until the last day is set with endAbsence.' }),
      half: f.enum(HALF, { label: 'Half days', description: 'none, start (from midday on the first day), end (until midday on the last day) or both.' }),
      comment: f.text({ maxLength: 1000, label: 'Comment' }),
      person: f.person({ label: 'For', description: 'Someone else, booked by HR for leave or their manager.' }),
      employment: f.string({ maxLength: 300, label: 'Employment', description: 'The employment@1 ref; the one that runs on the first day when left out.' }),
      partTimeWork: f.boolean({ label: 'Part-time work during it', description: 'HR: the person works part time during this leave, so its months reduce nothing (L17).' }),
      planned: f.boolean({ label: 'In the leave plan', description: 'Part of the year’s leave plan (PQ5).' }),
      hours: f.number({ min: 0.25, max: 24, label: 'Hours', description: 'PL art. 188 or force majeure taken in hours: the hours of one day.' }),
      child: f.number({ integer: true, min: 1, max: 20, label: 'Child', description: 'For a sick child, or a paternity, parental or childcare leave: which of the person’s children, 1 for the first; no data about the child is kept.' }),
    },
    output: {
      id: f.string({ required: true }),
      state: f.string({ required: true }),
      amount: f.number(),
      unit: f.string(),
      warning: f.string(),
    },
  },
  async (input, ctx) => {
    if (!input.endDate && !input.openEnd) throw invalid('The absence needs a last day, or an open end', ['endDate'])
    const endDate = input.openEnd ? await openEndOf(ctx, input) : input.endDate!
    const { data, amount, unit, warning } = await prepareAbsence({ ...input, endDate }, ctx)
    const made = await ctx.db.collection('absences').insert(data)
    return { id: made.id, state: made.state, amount, unit, warning }
  },
)

export const withdrawAbsence = defineAction(
  app,
  {
    title: 'Withdraw absence',
    description: 'Withdraws a requested absence that is not decided yet: the person who asked, or HR for leave. A request waiting in Approvals is withdrawn there too.',
    effect: 'write',
    api: true,
    input: { absence: f.ref('absences', { required: true, label: 'Absence' }), note: f.text({ maxLength: 1000, label: 'Reason' }) },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const a = await ctx.db.collection('absences').get(input.absence)
    if (!a) throw notFound('Absence')
    if (a.state !== 'requested') throw conflict('Only a requested absence is withdrawn; an approved one is cancelled')
    const done = await ctx.db.collection('absences').transition(a.id, 'withdraw', { data: { note: input.note?.trim() || null } })
    return { id: done.id, state: done.state }
  },
)

export const decideAbsence = defineAction(
  app,
  {
    title: 'Decide absence',
    description:
      'Approves or rejects a requested absence in HR Leave: the person’s manager or HR for leave, never the person. For workspaces without Approvals, and for HR stepping in: a request still waiting in Approvals is withdrawn there. The person is told.',
    effect: 'write',
    api: true,
    input: {
      absence: f.ref('absences', { required: true, label: 'Absence' }),
      decision: f.enum(['approve', 'reject'] as const, { required: true, label: 'Decision' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
    },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const a = await ctx.db.collection('absences').get(input.absence)
    if (!a) throw notFound('Absence')
    if (a.state !== 'requested') throw conflict('This absence is decided already')
    const done = await ctx.db.collection('absences').transition(a.id, input.decision, {
      data: { decidedBy: ctx.user.id, decidedAt: new Date().toISOString(), note: input.note?.trim() || null },
    })
    // HR stepped in while Approvals still waits: its request goes, so no approver decides a second time.
    if (a.approval) {
      const approval = await formats(ctx).get(a.approval)
      if (approval && !['approved', 'rejected', 'withdrawn'].includes(String(approval.state))) await formats(ctx).call('approval@1', 'withdraw', { approval: a.approval }, { idempotencyKey: `decided:${a.id}:${a.version}` })
    }
    return { id: done.id, state: done.state }
  },
)

export const cancelAbsence = defineAction(
  app,
  {
    title: 'Cancel absence',
    description: 'Cancels an approved absence: the person’s manager or HR for leave. Its days go back to the account; the person is told.',
    effect: 'write',
    api: true,
    input: { absence: f.ref('absences', { required: true, label: 'Absence' }), note: f.text({ maxLength: 1000, label: 'Reason' }) },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const a = await ctx.db.collection('absences').get(input.absence)
    if (!a) throw notFound('Absence')
    if (a.state !== 'approved') throw conflict('Only an approved absence is cancelled')
    if (a.person === ctx.user.id && !(await isHr(ctx))) throw forbidden('Your manager or HR cancels an approved absence')
    const done = await ctx.db.collection('absences').transition(a.id, 'cancel', { data: { decidedBy: ctx.user.id, decidedAt: new Date().toISOString(), note: input.note?.trim() || null } })
    return { id: done.id, state: done.state }
  },
)

const EDITABLE = {
  type: f.string({ required: true, maxLength: 60, label: 'Type' }),
  startDate: f.date({ required: true, label: 'From' }),
  endDate: f.date({ label: 'Until' }),
  openEnd: f.boolean({ label: 'Open end' }),
  half: f.enum(HALF, { label: 'Half days' }),
  comment: f.text({ maxLength: 1000, label: 'Comment' }),
  planned: f.boolean({ label: 'In the leave plan' }),
  hours: f.number({ min: 0.25, max: 24, label: 'Hours' }),
  child: f.number({ integer: true, min: 1, max: 20, label: 'Child' }),
}

export const editAbsence = defineAction(
  app,
  {
    title: 'Edit absence request',
    description:
      'Changes a request that is not decided yet: type, days, half days, comment. The person who asked, or HR for leave and the manager who booked it. Checked by the same rules as a new request; a request waiting in Approvals is withdrawn there and asked again, so approvers decide on what it says now. An approved absence is not edited: it is cancelled and asked for again.',
    effect: 'write',
    api: true,
    input: { absence: f.ref('absences', { required: true, label: 'Absence' }), ...EDITABLE },
    output: { id: f.string({ required: true }), state: f.string({ required: true }), amount: f.number(), unit: f.string(), warning: f.string() },
  },
  async (input, ctx) => {
    const absences = ctx.db.collection('absences')
    const a = await absences.get(input.absence)
    if (!a) throw notFound('Absence')
    if (a.state !== 'requested') throw conflict('Only a request not decided yet is edited; cancel an approved absence and ask again')
    if (a.person !== ctx.user.id && a.bookedBy !== ctx.user.id && !(await isHr(ctx))) throw forbidden('The person who asked, or HR for leave, edits a request')
    if (!input.endDate && !input.openEnd) throw invalid('The absence needs a last day, or an open end', ['endDate'])
    const endDate = input.openEnd ? await openEndOf(ctx, { ...input, person: a.person, employment: a.employment }) : input.endDate!
    const { data, amount, unit, warning } = await prepareAbsence({ ...input, endDate, person: a.person, employment: a.employment, replaces: a.id }, ctx)
    const { person: _p, employment: _e, bookedBy: _b, state: _s, ...changes } = data
    const saved = await changeRequest(ctx, a, changes)
    return { id: saved.id, state: saved.state, amount, unit, warning }
  },
)

/**
 * A request that is not decided yet, changed: the old request in Approvals goes and approvers are asked about
 * what it says now. Its withdrawal is ignored, since the absence no longer names it.
 */
export async function changeRequest(ctx: Ctx, a: Absence, changes: Record<string, unknown>): Promise<Absence> {
  const old = a.approval
  const saved = await ctx.db.collection('absences').update(a.id, { ...changes, approval: null } as never)
  if (old) {
    const approval = await formats(ctx).get(old)
    if (approval && !['approved', 'rejected', 'withdrawn'].includes(String(approval.state))) await formats(ctx).call('approval@1', 'withdraw', { approval: old }, { idempotencyKey: `withdraw:${a.id}:${a.version}` })
  }
  await askApproval(ctx, saved, `ask:${a.id}:${saved.version}`)
  return saved
}

export const endAbsence = defineAction(
  app,
  {
    title: 'Set last day',
    description: 'Sets the last day of an absence asked for with an open end, which then counts its days up to that day: the person, their manager or HR for leave.',
    effect: 'write',
    api: true,
    input: { absence: f.ref('absences', { required: true, label: 'Absence' }), endDate: f.date({ required: true, label: 'Last day' }) },
    output: { id: f.string({ required: true }), endDate: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const absences = ctx.db.collection('absences')
    const a = await absences.get(input.absence)
    if (!a) throw notFound('Absence')
    if (!a.openEnd) throw conflict('This absence has its last day')
    if (a.person !== ctx.user.id && !(await isHr(ctx)) && !(await manages(ctx, a.person))) throw forbidden('The person, their manager or HR for leave sets the last day')
    if (!isDay(input.endDate) || input.endDate < a.startDate) throw invalid('The last day is on or after the first', ['endDate'])
    const saved = await absences.update(a.id, { ...(await recounted(ctx, a, input.endDate)), openEnd: null })
    if (saved.state === 'approved') await queueSync(ctx, a.employment)
    return { id: saved.id, endDate: saved.endDate }
  },
)

/** An absence's days counted again from `from` to `end` from HR Core's planned hours; those before `from` stay. */
export async function countedFrom(ctx: Ctx, a: Absence, from: Day, end: Day, half: Half): Promise<CountedDay[]> {
  const employment = await getEmployment(ctx, a.employment)
  if (!employment) throw notFound('Employment')
  const state = await stateOf(ctx, employment)
  const type = state.types.find((t) => t.key === typeOfAbsence(a))
  const plan = from <= end ? await plannedDays(ctx, a.employment, from, end) : []
  return countFrom({ stored: (a.days ?? []) as CountedDay[], unit: state.unit, plan, start: a.startDate, end, half, takes: Boolean(type && type.counts !== 'none'), from })
}

/** An absence with a new last day: the days it has up to its old end stay, the days after are counted. */
export async function recounted(ctx: Ctx, a: Absence, endDate: Day): Promise<{ endDate: Day; days: CountedDay[]; amount: number }> {
  // A half day at the start stays; one at the old end no longer ends it.
  const half: Half = a.half === 'start' || a.half === 'both' ? 'start' : 'none'
  const days = endDate <= a.endDate ? ((a.days ?? []) as CountedDay[]).filter((d) => d.date <= endDate) : await countedFrom(ctx, a, addDays(a.endDate, 1), endDate, half)
  return { endDate, days, amount: totalOf(days) }
}

export const askCancellation = defineAction(
  app,
  {
    title: 'Ask to cancel absence',
    description:
      'The person asks to cancel their own approved absence: Approvals decides as a cancellation (its own kind, `<type>-cancellation`), or without Approvals the manager in HR Leave (decideCancellation). Once approved, the app cancels it and its days go back to the account. The manager and HR cancel directly with cancelAbsence.',
    effect: 'write',
    api: true,
    input: { absence: f.ref('absences', { required: true, label: 'Absence' }), note: f.text({ maxLength: 1000, label: 'Reason' }) },
    output: { id: f.string({ required: true }), asked: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    const absences = ctx.db.collection('absences')
    const a = await absences.get(input.absence)
    if (!a) throw notFound('Absence')
    if (a.person !== ctx.user.id) throw forbidden('The person asks to cancel their own absence; the manager or HR cancels it')
    if (a.state !== 'approved') throw conflict('Only an approved absence is cancelled; withdraw a request')
    if (a.cancelAsked) return { id: a.id, asked: true }
    const saved = await absences.update(a.id, { cancelAsked: true, note: input.note?.trim() || null })
    const employment = await getEmployment(ctx, a.employment)
    const country = employment ? await countryOf(ctx, employment.legalEntity) : null
    const type = (await typesOf(ctx, country)).find((t) => t.key === typeOfAbsence(a))
    const unitKey: Key = a.unit === 'hours' ? 'approvalLine_hoursBack' : 'approvalLine_daysBack'
    const note = input.note?.trim()
    const asked = await askApprovals(
      ctx,
      {
        subject: a.person,
        requestedBy: a.person,
        kind: `${approvalKind(type?.key ?? a.type)}-cancellation`.slice(0, 60),
        target: a.id,
        attributes: { days: a.amount ?? 0, type: type?.key ?? a.type, ...(employment?.legalEntity ? { legalEntity: employment.legalEntity.slice(0, 200) } : {}), ...(employment?.team ? { team: employment.team.slice(0, 200) } : {}) },
        records: employment ? [employment.ref] : [],
      },
      {
        title: (language) => strings.for(language)('approvalTitle_cancellation', { type: typeNameIn(type, a.type, language) }),
        period: a,
        lines: [
          { key: 'from', value: a.startDate, format: 'date' },
          { key: 'until', value: a.endDate, format: 'date' },
          { key: unitKey, value: String(a.amount ?? 0), format: 'number' },
          ...(note ? [{ key: 'approvalLine_reason' as Key, value: note, confidential: true }] : []),
        ],
      },
      `cancel-ask:${a.id}:${saved.version}`,
      employment?.legalEntity ?? null,
    )
    if (asked.status === 'ok' && typeof asked.result.id === 'string') await absences.update(a.id, { cancelApproval: asked.result.id })
    else if (employment) await tell(ctx, [await managerOf(ctx, employment)], a, 'notifyCancelAsk', { name: await nameOf(ctx, a.person), ...periodVars(a) })
    return { id: a.id, asked: true }
  },
)

export const decideCancellation = defineAction(
  app,
  {
    title: 'Decide cancellation',
    description: 'Decides in HR Leave on a person’s request to cancel an approved absence, for workspaces without Approvals and for the manager or HR stepping in: the manager or HR for leave. Approved, the absence is cancelled and its days go back; rejected, it stays and the person is told. A cancellation waiting in Approvals is withdrawn there.',
    effect: 'write',
    api: true,
    input: {
      absence: f.ref('absences', { required: true, label: 'Absence' }),
      decision: f.enum(['approve', 'reject'] as const, { required: true, label: 'Decision' }),
      note: f.text({ maxLength: 1000, label: 'Note' }),
    },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const a = await ctx.db.collection('absences').get(input.absence)
    if (!a) throw notFound('Absence')
    if (!a.cancelAsked || a.state !== 'approved') throw conflict('Nobody asked to cancel this absence')
    if (a.person === ctx.user.id) throw forbidden('The person does not decide on their own cancellation')
    if (!(await isHr(ctx)) && !(await manages(ctx, a.person))) throw forbidden('The manager or HR for leave decides')
    const done = await settleCancellation(ctx, a, input.decision, ctx.user.id, input.note?.trim() || null)
    // Decided in Leave: a cancellation still waiting in Approvals goes.
    if (a.cancelApproval) {
      const approval = await formats(ctx).get(a.cancelApproval)
      if (approval && !['approved', 'rejected', 'withdrawn'].includes(String(approval.state))) await formats(ctx).call('approval@1', 'withdraw', { approval: a.cancelApproval }, { idempotencyKey: `cancel-withdraw:${a.id}:${a.version}` })
    }
    return { id: done.id, state: done.state }
  },
)

/** A cancellation the person asked for, decided: cancelled by the app, or kept and the person told. */
async function settleCancellation(ctx: Ctx, a: Absence, decision: 'approve' | 'reject' | 'withdraw', by: string | null, note: string | null, fromApprovals = false): Promise<Absence> {
  const absences = ctx.db.collection('absences')
  if (decision === 'approve') return (await absences.transition(a.id, 'cancel', { data: { decidedBy: by, decidedAt: new Date().toISOString(), note } })) as Absence
  const kept = (await absences.update(a.id, { cancelAsked: null, cancelApproval: null })) as Absence
  // Approvals told the person of its own rejection (OPEN-226).
  if (decision === 'reject' && !fromApprovals) await tell(ctx, [a.person], a, 'notifyCancelKept', periodVars(a))
  return kept
}

/** The absence's period with ISO dates, for notes kept on records and the English fallback of an older Approvals. */
export const periodOf = (a: Pick<Absence, 'startDate' | 'endDate'>) => (a.startDate === a.endDate ? a.startDate : `${a.startDate} – ${a.endDate}`)

/** The absence's period for a notification: each language writes its dates (OPEN-229). */
export const periodVars = (a: Pick<Absence, 'startDate' | 'endDate'>) => ({ period: inPeriod(a.startDate, a.endDate) })

/** Runs `run` for the absence's employment and account, when both are known. */
async function withAccount(ctx: Ctx, a: Absence, run: (employment: Employment, person: string) => Promise<void>): Promise<void> {
  const employment = await getEmployment(ctx, a.employment)
  if (employment) await run(employment, a.person)
}

/**
 * A new absence: Approvals decides a type that asks for approval (L13); everything else is approved at once by
 * the app, which books it. Without Approvals in the workspace, the manager decides in Leave and is told.
 */
export const onAbsenceCreated = defineTrigger(app, { on: { collection: 'absences', event: 'created' }, as: 'app', description: 'Asks Approvals, or approves at once' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  const a = await ctx.db.collection('absences').get(event.recordId)
  if (!a || a.state !== 'requested') return
  // The days after company leave of an approved absence stay approved, as the absence they were part of.
  const whole = a.splitFrom ? await ctx.db.collection('absences').get(a.splitFrom) : null
  if (whole?.state === 'approved') {
    await ctx.db.collection('absences').transition(a.id, 'approve', { data: { decidedBy: whole.decidedBy ?? null, decidedAt: whole.decidedAt ?? new Date().toISOString(), approval: whole.approval ?? null } })
    return
  }
  await askApproval(ctx, a, `ask:${a.id}`)
})

/** Approvals decides a request of a type that asks for approval; anything else the app approves at once. */
export async function askApproval(ctx: Ctx, a: Absence, key: string): Promise<void> {
  const absences = ctx.db.collection('absences')
  const employment = await getEmployment(ctx, a.employment)
  const country = employment ? await countryOf(ctx, employment.legalEntity) : null
  // Without the country Leave does not know the type's rules: the request waits, HR is told, and the daily run asks again (OPEN-225).
  if (employment && !country) {
    await tellNoCountry(ctx, [{ employment, person: a.person }])
    return
  }
  const type = (await typesOf(ctx, country)).find((t) => t.key === typeOfAbsence(a))
  if (!type || type.approval !== 'request' || a.bookedBy) {
    if (!(await approvedNow(ctx, a.id))) return
    if (type?.approval === 'grant' && employment) await tell(ctx, [await managerOf(ctx, employment)], a, 'notifyGranted', { name: await nameOf(ctx, a.person), ...periodVars(a) })
    return
  }
  const name = await nameOf(ctx, a.person)
  const context = employment ? await approverContext(ctx, a, employment, type) : []
  const asked = await askApprovals(
    ctx,
    {
      subject: a.person,
      requestedBy: a.createdBy ?? a.person,
      kind: approvalKind(type.key),
      target: a.id,
      attributes: { days: a.amount ?? 0, type: type.key, ...(employment?.legalEntity ? { legalEntity: employment.legalEntity.slice(0, 200) } : {}), ...(employment?.team ? { team: employment.team.slice(0, 200) } : {}), ...(employment?.location ? { location: employment.location.slice(0, 200) } : {}) },
      records: employment ? [employment.ref] : [],
    },
    {
      title: (language) => typeNameIn(type, type.key, language),
      period: a,
      lines: [
        { key: 'from', value: a.startDate, format: 'date' },
        { key: 'until', value: a.endDate, format: 'date' },
        { key: a.unit === 'hours' ? 'approvalLine_hours' : 'approvalLine_days', value: String(a.amount ?? 0), format: 'number' },
        ...context,
        ...(a.comment ? [{ key: 'comment' as Key, value: a.comment, confidential: true }] : []),
      ],
    },
    key,
    employment?.legalEntity ?? null,
  )
  if (asked.status === 'ok') {
    const ref = typeof asked.result.id === 'string' ? asked.result.id : null
    if (ref) await absences.update(a.id, { approval: ref })
    return
  }
  // No Approvals in the workspace: the manager decides here.
  if (employment) await tell(ctx, [await managerOf(ctx, employment)], a, 'notifyAsk', { name, ...periodVars(a) })
}

/**
 * Approves a request at once; false when another path decided it after `a` was read. The daily run asks again from
 * the account it read at its start while onAbsenceCreated approves the same new request (OPEN-310). The request is
 * read again only when the approval is refused, and a refusal while it is still requested stays an error.
 */
async function approvedNow(ctx: Ctx, id: string): Promise<boolean> {
  const absences = ctx.db.collection('absences')
  try {
    await absences.transition(id, 'approve', { data: { decidedAt: new Date().toISOString() } })
    return true
  } catch (err) {
    if (!(err instanceof OpenBaseError && err.status === 409)) throw err
    const now = await absences.get(id)
    if (now?.state === 'requested') throw err
    return false
  }
}

/** Reads at most this many pages of 100 employments of a team. */
const MAX_TEAM_PAGES = 5

/**
 * What approvers weigh besides the dates (L13): what the account holds after this request, and how many others
 * of the person's team are away on any of its days. A count, no names and no types.
 */
async function approverContext(ctx: Ctx, a: Absence, employment: Employment, type: TypeDef): Promise<ApprovalLine[]> {
  const out: ApprovalLine[] = []
  if (type.counts === 'annual') {
    // The same figure the person's own page shows as available, the open requests (this one too) taken off.
    const state = await stateOf(ctx, employment).catch((err: unknown) => {
      if (isNoCountry(err)) return null
      throw err
    })
    if (state) out.push({ key: a.unit === 'hours' ? 'approvalLine_hoursLeft' : 'approvalLine_daysLeft', value: String(round(accountLines(state).available, 2)), format: 'number' })
  }
  if (!employment.team) return out
  const team = new Set<string>()
  let cursor: string | undefined
  for (let i = 0; i < MAX_TEAM_PAGES; i++) {
    const page = await formats(ctx).list('employment@1', { where: { team: employment.team }, limit: 100, ...(cursor ? { cursor } : {}) })
    for (const item of page.items) if (item.ref !== employment.ref) team.add(item.ref)
    if (!page.next) break
    cursor = page.next
  }
  if (!team.size) return out
  const others = (await listAll(ctx, 'absences', { state: { in: ['requested', 'approved'] }, away: 'yes', startDate: { lte: a.endDate } }))
    .filter((x) => x.endDate >= a.startDate && x.person !== a.person && team.has(x.employment))
  out.push({ key: 'approvalLine_teamAway', value: `${new Set(others.map((x) => x.person)).size} / ${team.size}` })
  return out
}

/** A summary line for Approvals: Leave's label key, the value, and how Approvals writes it for each reader. */
type ApprovalLine = { key: Key; value: string; format?: 'date' | 'number'; confidential?: boolean }

/** The type's name in a language: the company's own name as HR wrote it, else Leave's word for it. */
function typeNameIn(type: TypeDef | undefined, key: string, language: string): string {
  return type?.name ?? strings.for(language)(typeKey(type?.key ?? key) as Key)
}

/**
 * The kinds Leave asks Approvals about, named in every language, with what a policy step can check (approval@1
 * describe, OPEN-267 #23): each type that asks for approval and its cancellation, the days and the legal entity.
 */
async function approvalKinds(ctx: Ctx): Promise<{ kinds: unknown[]; attributes: unknown[]; values: unknown[] }> {
  const entities = (await formats(ctx).list('legal-entity@1', { limit: 100 }).catch(() => ({ items: [] as Record<string, unknown>[] }))).items
  const countries = [...new Set(entities.map((e) => countryCode(typeof e.country === 'string' ? e.country : '')))]
  const types = new Map<string, TypeDef>()
  for (const country of countries.length ? countries : [null]) for (const t of await typesOf(ctx, country)) if (t.approval === 'request' && t.active && !types.has(t.key)) types.set(t.key, t)
  const every = (make: (language: string) => string) => Object.fromEntries(strings.languages.map((language) => [language, make(language).slice(0, 80)]))
  const named = entities.filter((e) => typeof e.ref === 'string' && typeof e.name === 'string' && e.name).slice(0, 100)
  return {
    kinds: [...types.values()].slice(0, 50).flatMap((t) => [
      { kind: approvalKind(t.key), names: every((language) => typeNameIn(t, t.key, language)) },
      { kind: `${approvalKind(t.key)}-cancellation`.slice(0, 60), names: every((language) => strings.for(language)('approvalTitle_cancellation', { type: typeNameIn(t, t.key, language) })) },
    ]),
    attributes: [
      { key: 'days', names: every((language) => strings.for(language)('approvalLine_days')), type: 'number' },
      ...(named.length ? [{ key: 'legalEntity', names: every((language) => strings.for(language)('legalEntity')), type: 'word' }] : []),
    ],
    values: named.map((e) => ({ attribute: 'legalEntity', value: e.ref as string, names: every(() => e.name as string) })),
  }
}

/**
 * approval@1 request with the words in every language Leave speaks, the period and the values typed, so each
 * approver reads it in their language and date format (OPEN-226). An Approvals that does not know these fields
 * yet refuses them (400): it is asked again as before, in English with ISO dates.
 */
async function askApprovals(
  ctx: Ctx,
  base: Record<string, unknown>,
  text: { title: (language: string) => string; period: Pick<Absence, 'startDate' | 'endDate'>; lines: readonly ApprovalLine[] },
  key: string,
  legalEntity: string | null,
): Promise<Awaited<ReturnType<ReturnType<typeof formats>['call']>>> {
  const en = strings.for(strings.source)
  const every = (make: (language: string) => string) => Object.fromEntries(strings.languages.map((language) => [language, make(language)]))
  // Names the kinds for approval admins each time, without a key: a refusal (Leave not yet allowed, an Approvals that
  // does not know `describe` yet) must not be kept. The request goes on either way.
  await formats(ctx).call('approval@1', 'describe', await approvalKinds(ctx)).catch(() => undefined)
  // An undecided request escalates to HR of the person's legal entity, not to every approval admin (OPEN-258).
  const escalation = await hrPeople(ctx, legalEntity)
  const typed = {
    ...base,
    title: text.title(strings.source),
    titles: every(text.title),
    period: { from: text.period.startDate, to: text.period.endDate },
    summary: text.lines.map((l) => ({ label: en(l.key), labels: every((language) => strings.for(language)(l.key)), value: l.value, ...(l.format ? { format: l.format } : {}), ...(l.confidential ? { confidential: true } : {}) })),
  }
  // An Approvals that does not know `escalation` yet refuses it (400): it is asked again without it, then as before.
  if (escalation.length) {
    try {
      return await formats(ctx).call('approval@1', 'request', { ...typed, escalation: escalation.slice(0, 50) }, { idempotencyKey: `${key}:escalation` })
    } catch (err) {
      if (!(err instanceof OpenBaseError) || err.status !== 400) throw err
    }
  }
  try {
    return await formats(ctx).call('approval@1', 'request', typed, { idempotencyKey: key })
  } catch (err) {
    if (!(err instanceof OpenBaseError) || err.status !== 400) throw err
  }
  const legacy = {
    ...base,
    title: `${text.title(strings.source)}: ${periodOf(text.period)}`,
    summary: text.lines.map((l) => ({ label: en(l.key), value: l.value, ...(l.confidential ? { confidential: true } : {}) })),
  }
  return formats(ctx).call('approval@1', 'request', legacy, { idempotencyKey: `${key}:legacy` })
}

/** Any decision on an absence: the account follows, the person is told, an open request in Approvals is withdrawn. */
export const onAbsenceMoved = defineTrigger(app, { on: { collection: 'absences', event: 'transition' }, as: 'app', description: 'Books the account and tells the person' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  const a = await ctx.db.collection('absences').get(event.recordId)
  if (!a) return
  await withAccount(ctx, a, async (employment, person) => {
    await countedOrTold(ctx, employment, person, () => syncAccount(ctx, employment, person))
  })
  // A sick period gets its sick note record at once, so the person can send the file (L10).
  if (a.state === 'approved' && a.type === 'sick') await queueSync(ctx, a.employment)
  await overtimeFollows(ctx, a)
  if (a.state === 'withdrawn' && a.approval) {
    const approval = await formats(ctx).get(a.approval)
    if (approval?.state === 'pending') await formats(ctx).call('approval@1', 'withdraw', { approval: a.approval }, { idempotencyKey: `withdraw:${a.id}` })
  }
  // An absence booked at once (sickness, HR's or the manager's booking, a type without approval) needs no news; a decision does.
  const decided = a.state === 'approved' && !a.splitFrom && (a.approval || (a.decidedBy && a.decidedBy !== a.person))
  // Leave company leave took or split was told so by its own notice.
  const key: Key | null = decided ? 'notifyApproved' : a.state === 'rejected' ? 'notifyRejected' : a.state === 'cancelled' && !a.companyLeave ? 'notifyCancelled' : null
  // A decision Approvals made it told the requester and the person itself: one notice per decision (OPEN-226).
  // Approvals' decisions move the absence as the app (fromApproval); the manager or HR deciding in Leave moves it as themselves.
  const byApp = !event.by || event.by === APP_ACTOR_ID
  const told = byApp && (key === 'notifyCancelled' ? Boolean(a.cancelAsked && a.cancelApproval) : Boolean(a.approval) && key !== null)
  if (key && !told) await tell(ctx, [a.person], a, key, periodVars(a))
})

/**
 * Time off in lieu (L27): an approved absence draws its hours on Time's overtime account as the app; one taken
 * back releases them. When Time refuses the draw (the account would go below its floor), HR and the person are
 * told by the cancellation.
 */
async function overtimeFollows(ctx: Ctx, a: Absence): Promise<void> {
  const employment = await getEmployment(ctx, a.employment)
  const country = employment ? await countryOf(ctx, employment.legalEntity) : null
  const type = (await typesOf(ctx, country)).find((t) => t.key === typeOfAbsence(a))
  if (!type?.drawsOvertime) return
  if (a.state === 'approved') {
    const hours = round(((a.days ?? []) as CountedDay[]).reduce((s, d) => s + d.hours, 0), 2)
    try {
      // Time off HR or the manager sets is set by the employer (PL36: the account gives up 1.5 hours per hour off in Poland).
      await formats(ctx).call('overtime-account@1', 'draw', { employment: a.employment, hours, date: a.startDate, source: a.id, by: a.bookedBy ? 'employer' : 'person' }, { idempotencyKey: `draw:${a.id}` })
    } catch (err) {
      if (!(err instanceof OpenBaseError) || err.status !== 409) throw err
      // Time's own words: what the draw would cost and where the account stands.
      await ctx.db.collection('absences').transition(a.id, 'cancel', { data: { decidedAt: new Date().toISOString(), note: (err.message || 'Not enough hours on the overtime account').slice(0, 1000) } })
    }
  } else if (a.state === 'cancelled') {
    await formats(ctx).call('overtime-account@1', 'release', { source: a.id }, { idempotencyKey: `release:${a.id}` })
  }
}

/** Approvals decided (L13): the absence follows. */
const fromApproval = (decision: 'approve' | 'reject' | 'withdraw') =>
  async (event: { kind: string; ref?: string }, ctx: Ctx): Promise<void> => {
    if (event.kind !== 'contract' || !event.ref) return
    const approval = await formats(ctx).get(event.ref)
    const target = typeof approval?.target === 'string' ? approval.target : null
    if (!target) return
    const a = await ctx.db.collection('absences').get(target)
    if (!a) return
    const decidedBy = typeof approval?.decidedBy === 'string' ? approval.decidedBy : null
    const note = typeof approval?.note === 'string' ? approval.note.slice(0, 1000) : null
    // A cancellation the person asked for (its own kind in Approvals).
    if (a.state === 'approved' && a.cancelAsked) {
      if (a.cancelApproval && a.cancelApproval !== event.ref && decision === 'withdraw') return
      await settleCancellation(ctx, a, decision, decidedBy, note, true)
      return
    }
    if (a.state !== 'requested') return
    // An edited request asked again: the withdrawal of the request it replaced is no news.
    if (decision === 'withdraw' && a.approval !== event.ref) return
    await ctx.db.collection('absences').transition(a.id, decision, {
      data: decision === 'withdraw' ? { note } : { decidedBy, decidedAt: typeof approval?.decidedAt === 'string' ? approval.decidedAt : new Date().toISOString(), note, approval: event.ref },
    })
  }

export const onApproved = defineTrigger(app, { on: { contract: 'approval@1', event: 'approved' }, as: 'app', description: 'Approves the absence' }, (e, ctx) => fromApproval('approve')(e as never, ctx))
export const onRejected = defineTrigger(app, { on: { contract: 'approval@1', event: 'rejected' }, as: 'app', description: 'Rejects the absence' }, (e, ctx) => fromApproval('reject')(e as never, ctx))
export const onApprovalWithdrawn = defineTrigger(app, { on: { contract: 'approval@1', event: 'withdrawn' }, as: 'app', description: 'Withdraws the absence' }, (e, ctx) => fromApproval('withdraw')(e as never, ctx))

/** HR asked to bring an account in line now, or something it depends on changed. */
export const syncTimer = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Brings one leave account in line' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const { employment: ref } = (event.data ?? {}) as { employment?: string }
  if (!ref) return
  const employment = await getEmployment(ctx, ref)
  if (employment) await bringInLine(ctx, employment)
})

/**
 * One account in line, as the app: its duties, then its holidays ahead. The holidays are kept also when a duty
 * fails, and the failure still fails the run, so it shows in the run log.
 */
export async function bringInLine(ctx: Ctx, employment: Employment): Promise<void> {
  const [person, facts] = await Promise.all([accountOf(ctx, employment), factsOf(ctx, employment)])
  if (!person) return
  try {
    await countedOrTold(ctx, employment, person, () => runDuties(ctx, employment, person, facts))
  } finally {
    await keepHolidays(ctx, employment, person)
  }
}

/** Runs `run` on an account; without the legal entity's country it counts nothing and HR is told instead (OPEN-225). */
async function countedOrTold(ctx: Ctx, employment: Employment, person: string, run: () => Promise<unknown>): Promise<void> {
  try {
    await run()
  } catch (err) {
    if (!isNoCountry(err)) throw err
    await tellNoCountry(ctx, [{ employment, person }])
  }
}

/** Asks for an account to be brought in line in a moment, as the app. */
export async function queueSync(ctx: Ctx, employment: string): Promise<void> {
  await ctx.timers.set({ trigger: 'syncTimer', key: `sync:${employment.replace(/[^A-Za-z0-9_:./-]/g, '_')}`.slice(0, 160), at: new Date().toISOString(), data: { employment } })
}

export const onEmploymentChanged = defineTrigger(app, { on: { contract: 'employment@1', event: 'changed' }, as: 'app', description: 'Recalculates the leave account' }, async (event, ctx) => {
  if (event.kind === 'contract' && event.ref) await queueSync(ctx, event.ref)
})

export const onEmploymentStarted = defineTrigger(app, { on: { contract: 'employment@1', event: 'started' }, as: 'app', description: 'Opens the leave account' }, async (event, ctx) => {
  if (event.kind === 'contract' && event.ref) await queueSync(ctx, event.ref)
})

