import { OpenBaseError, f } from '@openbase/app-sdk'
import { defineAction } from '@openbase/app-sdk/server'
import app from '../openbase.app'
import { bookOf, changes, CHANGE_KINDS, DIMENSIONS, onlySelf, overview, snapshot, trend, withoutPay, type ChangeKind, type Dimension, type Filter } from '../shared/analytics'
import { isDate, monthsBetween } from '../shared/dates'
import { AHEAD, DEFAULT_AHEAD, upcomingBirthdays, type Ahead } from '../shared/birthdays'
import { GENDER_GROUPINGS, genderReport } from '../shared/gender'
import { cleanSettings, genderGroupingOf, PERIODS, periodOf, REPORT_KINDS, TEMPLATES, type ReportKind, type ReportSettings, type TemplateKey } from '../shared/reports'
import { readBirthdays, readDataset, readGenderFigures, readPayMinimum, type Ctx } from './read'
import { companyToday } from './zones'

const invalid = (message: string, issues?: string[]) => new OpenBaseError(400, 'invalid', message, issues)

/** Ten years month by month is the longest timeframe one call works out. */
const MAX_MONTHS = 120

const filterInput = {
  team: f.string({ maxLength: 300, label: 'Team', description: 'A team@1 ref; the people of the teams inside it count too.' }),
  location: f.string({ maxLength: 300, label: 'Location', description: 'A location@1 ref.' }),
  legalEntity: f.string({ maxLength: 300, label: 'Legal entity', description: 'A legal-entity@1 ref.' }),
  relationship: f.string({ maxLength: 40, label: 'Relationship', description: 'employee, managing-director, apprentice, intern, working-student or contractor.' }),
}

const periodInput = {
  period: f.enum(PERIODS, { label: 'Timeframe', description: `${PERIODS.join(', ')}; custom takes from and until. Default last12Months.` }),
  from: f.date({ label: 'From' }),
  until: f.date({ label: 'Until' }),
}

type FilterIn = { team?: string | null; location?: string | null; legalEntity?: string | null; relationship?: string | null }

const filterOf = (input: FilterIn): Filter => cleanSettings({ filter: input }).filter ?? {}

/** The day asked for, else today in the company's zone. */
async function dayOf(ctx: Ctx, date: string | null | undefined): Promise<string> {
  if (date === null || date === undefined) return companyToday(ctx)
  if (!isDate(date)) throw invalid('Invalid day', ['date: YYYY-MM-DD'])
  return date
}

function timeframeOf(settings: ReportSettings, today: string): { from: string; until: string } {
  const period = settings.period ?? (settings.from || settings.until ? 'custom' : 'last12Months')
  const range = periodOf({ ...settings, period }, today)
  if (monthsBetween(range.from, range.until).length > MAX_MONTHS) throw invalid('The timeframe is too long', [`from, until: at most ${MAX_MONTHS / 12} years`])
  return range
}

function kindsOf(raw: unknown): ChangeKind[] {
  if (raw === null || raw === undefined) return [...CHANGE_KINDS]
  if (!Array.isArray(raw)) throw invalid('Invalid kinds of change', [`kinds: a list of ${CHANGE_KINDS.join(', ')}`])
  const bad = raw.filter((k) => !(CHANGE_KINDS as readonly unknown[]).includes(k))
  if (bad.length) throw invalid('Invalid kinds of change', [`kinds: ${CHANGE_KINDS.join(', ')}`])
  return raw.length ? [...new Set(raw as ChangeKind[])] : [...CHANGE_KINDS]
}

/** Runs one report kind over the records the person may read at HR Core, as of `day` (default today in the company's zone). */
async function run(ctx: Ctx, kind: ReportKind, settings: ReportSettings, day?: string) {
  if (kind === 'gender') {
    const { records, names } = await readGenderFigures(ctx)
    const r = genderReport(records, genderGroupingOf(settings.groupBy), names)
    return { ...r, pay: settings.showPay ? r.pay : [], payReadable: r.pay.length > 0 }
  }
  const today = day ?? (await companyToday(ctx))
  if (kind === 'birthdays') return birthdaysOf(ctx, today, settings.ahead ?? DEFAULT_AHEAD, settings.filter ?? {})
  const book = bookOf(await readDataset(ctx))
  const filter = settings.filter ?? {}
  if (kind === 'snapshot') {
    if (!settings.showPay) return withoutPay(snapshot(book, settings.date ?? today, filter, settings.groupBy ?? null))
    // The reader's own HR Core persons do not count towards a group's minimum: they know their own pay.
    const self = new Set(book.data.people.filter((p) => p.account === ctx.user.id).map((p) => p.ref))
    const day = snapshot(book, settings.date ?? today, filter, settings.groupBy ?? null, { minimum: await readPayMinimum(ctx), self })
    return { ...day, payReadable: day.pay.length > 0 || day.payHidden || day.people.some((p) => p.pay !== null) }
  }
  const { from, until } = timeframeOf(settings, today)
  if (kind === 'trend') return trend(book, from, until, filter)
  return changes(book, from, until, filter, settings.kinds ?? CHANGE_KINDS)
}

async function birthdaysOf(ctx: Ctx, today: string, ahead: number, filter: Filter) {
  const [data, birthdays] = await Promise.all([readDataset(ctx), readBirthdays(ctx)])
  const accounts = new Map(data.people.filter((p) => p.account).map((p) => [p.account!, p.ref]))
  return upcomingBirthdays(bookOf(data), birthdays, accounts, today, ahead, filter)
}

export const analyticsOverview = defineAction(
  app,
  {
    title: 'HR figures',
    description:
      'Headcount and FTE on a day (default today), hires, exits and turnover over the twelve months up to it, average tenure, who joins or leaves in the next 90 days, headcount and FTE at the end of each of those months, and headcount by team and by relationship. Counts only what the caller may read at HR Core; onlySelf says the caller may read no one but themself.',
    effect: 'read',
    api: true,
    input: { date: f.date({ label: 'Day' }), ...filterInput },
  },
  async (input, ctx) => {
    const [date, data] = await Promise.all([dayOf(ctx, input.date), readDataset(ctx)])
    return { ...overview(bookOf(data), date, filterOf(input)), readable: data.employments.length, onlySelf: onlySelf(data, ctx.user.id) }
  },
)

export const filterOptions = defineAction(
  app,
  {
    description: 'The teams (with the team they belong to), locations and legal entities the caller may read at HR Core, to filter and group by; onlySelf says the caller may read no one but themself.',
    effect: 'read',
    api: true,
    input: {},
  },
  async (_input, ctx) => {
    const data = await readDataset(ctx)
    const byName = <T extends { name: string }>(rows: T[]) => [...rows].sort((a, b) => a.name.localeCompare(b.name))
    return {
      teams: byName(data.teams).map((t) => ({ ref: t.ref, name: t.name, parent: t.parent ?? null })),
      locations: byName(data.locations).map((l) => ({ ref: l.ref, name: l.name })),
      legalEntities: byName(data.legalEntities).map((l) => ({ ref: l.ref, name: l.name })),
      relationships: [...new Set(data.employments.map((e) => e.relationship).filter((r): r is string => Boolean(r)))].sort(),
      onlySelf: onlySelf(data, ctx.user.id),
    }
  },
)

export const headcountOn = defineAction(
  app,
  {
    title: 'Headcount on a day',
    description: `Who worked here on one day (default today), with team, location and job of that day: headcount, FTE, with groupBy (${DIMENSIONS.join(', ')}) the figures per group, and one row per employment with its cost centre split. costCenter groups by the largest share; costShare splits each person by share. With showPay, where the caller may read base pay: each row's yearly and full-time pay, each group's full-time median, a costShare group's yearly pay (cost), and per currency the median, average and count; a group's figures only from HR Core's minimum group size of people with readable pay, the caller not counted, else empty with payHidden. payReadable says whether the caller may read any pay that day.`,
    effect: 'read',
    api: true,
    input: { date: f.date({ label: 'Day' }), groupBy: f.enum(DIMENSIONS, { label: 'Group by' }), showPay: f.boolean({ label: 'Show base pay', description: 'Base pay per person, group and currency where the caller may read it; without it, no pay.' }), ...filterInput },
  },
  async (input, ctx) => {
    const date = await dayOf(ctx, input.date)
    return run(ctx, 'snapshot', { date, groupBy: (input.groupBy ?? null) as Dimension | null, filter: filterOf(input), showPay: input.showPay === true }, date)
  },
)

export const turnoverOver = defineAction(
  app,
  {
    title: 'Headcount and turnover over time',
    description:
      'A timeframe month by month: headcount and FTE at the end of each month, hires and exits in it; for the whole timeframe hires, exits by type, average headcount, turnover and voluntary turnover (resignations and retirements). A move to another legal entity of the group is neither a hire nor an exit.',
    effect: 'read',
    api: true,
    input: { ...periodInput, ...filterInput },
  },
  async (input, ctx) => run(ctx, 'trend', { ...cleanSettings(input), filter: filterOf(input) }),
)

export const changeReport = defineAction(
  app,
  {
    title: 'What changed',
    description: `Every change in a timeframe, on the day it took effect, with the value before and after: ${CHANGE_KINDS.join(', ')}. A pay change has the entries before and after, the percent (same interval and currency only) and the reason. kinds keeps to some of them. At most 2000; more says there are others.`,
    effect: 'read',
    api: true,
    input: { ...periodInput, kinds: f.json<ChangeKind[]>({ label: 'Kinds of change', description: `A list of kinds to keep to, e.g. ["jobTitle", "team"]; any of ${CHANGE_KINDS.join(', ')}. Without it, all.` }), ...filterInput },
  },
  async (input, ctx) => run(ctx, 'changes', { ...cleanSettings(input), kinds: kindsOf(input.kinds), filter: filterOf(input) }),
)

export const birthdaysAhead = defineAction(
  app,
  {
    title: 'Upcoming birthdays',
    description: `The birthdays from today (or date) to ahead days later (${AHEAD.join(', ')}; default ${DEFAULT_AHEAD}) of the people who work here, whom the caller may read at HR Core and who agreed that colleagues see day and month: name, day and month (MM-DD, never the year or age), the next date, in how many days, team and location.`,
    effect: 'read',
    api: true,
    input: { date: f.date({ label: 'From' }), ahead: f.number({ min: 1, max: 366, integer: true, label: 'Days ahead' }), ...filterInput },
  },
  async (input, ctx) => {
    const ahead = input.ahead ?? DEFAULT_AHEAD
    if (!(AHEAD as readonly number[]).includes(ahead)) throw invalid('Invalid days ahead', [`ahead: ${AHEAD.join(', ')}`])
    return run(ctx, 'birthdays', { ahead: ahead as Ahead, filter: filterOf(input) }, await dayOf(ctx, input.date))
  },
)

export const genderFigures = defineAction(
  app,
  {
    title: 'Headcount and pay by gender',
    description: `HR Core's counts by gender as the caller may read them: for the company and, with groupBy (${GENDER_GROUPINGS.join(', ')}), per group, the headcount and the women, men, diverse and not stated, each empty where it is below the workspace's minimum group size or could be worked out from others; with showPay and for those who may read every pay counted, per currency the full-time yearly base pay of women and men (count, mean, median) and the gap in percent of men's; payReadable says whether there is any. Counted by HR Core once a day (day); no one's gender.`,
    effect: 'read',
    api: true,
    input: { groupBy: f.enum(GENDER_GROUPINGS, { label: 'Group by' }), showPay: f.boolean({ label: 'Show pay by gender', description: 'The pay gap where the caller may read it; without it, counts only.' }) },
  },
  async (input, ctx) => run(ctx, 'gender', { groupBy: (input.groupBy ?? null) as Dimension | null, showPay: input.showPay === true }),
)

export const runReport = defineAction(
  app,
  {
    title: 'Run a report',
    description: `Runs a saved report (report) or a template (template: ${Object.keys(TEMPLATES).join(', ')}) as of today, or as of date: its timeframe stays relative unless it was saved with fixed days. Answers the kind, the settings used and the result.`,
    effect: 'read',
    api: true,
    input: { report: f.ref('reports', { label: 'Report' }), template: f.string({ maxLength: 40, label: 'Template' }), date: f.date({ label: 'As of' }) },
  },
  async (input, ctx) => {
    const today = input.date === null || input.date === undefined ? undefined : await dayOf(ctx, input.date)
    let kind: ReportKind
    let settings: ReportSettings
    if (input.report) {
      const saved = await ctx.db.collection('reports').get(input.report)
      if (!saved) throw new OpenBaseError(404, 'not_found', 'Report not found')
      kind = saved.kind
      settings = cleanSettings(saved.settings)
    } else if (input.template && Object.hasOwn(TEMPLATES, input.template)) {
      const t = TEMPLATES[input.template as TemplateKey]
      kind = t.kind
      settings = cleanSettings(t.settings)
    } else throw invalid('Name a report or a template', [`report, or template: ${Object.keys(TEMPLATES).join(', ')}`])
    return { kind, settings, result: await run(ctx, kind, settings, today) }
  },
)

export const saveReport = defineAction(
  app,
  {
    title: 'Save a report',
    description: 'Saves report settings under a name, new or over one of the caller’s own (report), optionally shared with members, who see the figures their own rights allow. Answers the report.',
    effect: 'write',
    input: {
      report: f.ref('reports', { label: 'Report' }),
      name: f.string({ required: true, maxLength: 100, label: 'Name' }),
      kind: f.enum(REPORT_KINDS, { required: true, label: 'Kind' }),
      template: f.string({ maxLength: 40, label: 'Template' }),
      settings: f.json<ReportSettings>({
        label: 'Settings',
        description:
          'Object: date (YYYY-MM-DD), period (last12Months, thisYear, lastYear, lastQuarter, thisMonth, lastMonth, custom), from, until, groupBy, kinds (of change), ahead (birthdays: 7, 30, 90, 365), showPay (base pay), filter { team, location, legalEntity, relationship }. E.g. { "period": "lastYear" }.',
      }),
      sharedWith: f.people({ label: 'Shared with' }),
    },
  },
  async (input, ctx) => {
    const name = input.name.trim()
    if (!name) throw invalid('A report needs a name', ['name: at least one character'])
    const template = input.template && Object.hasOwn(TEMPLATES, input.template) ? input.template : null
    const values = { name, kind: input.kind, template, settings: cleanSettings(input.settings), sharedWith: [...new Set(input.sharedWith ?? [])].filter((id) => id !== ctx.user.id) }
    const reports = ctx.db.collection('reports')
    if (input.report) {
      const have = await reports.get(input.report)
      if (!have) throw new OpenBaseError(404, 'not_found', 'Report not found')
      if (have.owner !== ctx.user.id) throw new OpenBaseError(403, 'forbidden', 'Only the person who saved a report changes it')
      return reports.update(have.id, values)
    }
    return reports.insert({ ...values, owner: ctx.user.id })
  },
)

export const deleteReport = defineAction(
  app,
  {
    title: 'Delete a report',
    description: 'Deletes one of the caller’s saved reports; it is gone for the people it was shared with too.',
    effect: 'write',
    input: { report: f.ref('reports', { required: true, label: 'Report' }) },
  },
  async (input, ctx) => {
    const have = await ctx.db.collection('reports').get(input.report)
    if (!have) throw new OpenBaseError(404, 'not_found', 'Report not found')
    if (have.owner !== ctx.user.id) throw new OpenBaseError(403, 'forbidden', 'Only the person who saved a report deletes it')
    await ctx.db.collection('reports').delete(have.id)
    return { deleted: true }
  },
)
