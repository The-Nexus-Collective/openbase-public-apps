import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { companyDayOn, sameCompanyDay } from '../shared/company-days'
import { addDays, inEffect } from '../shared/dates'
import { HOLIDAY_CALENDAR_MAX } from '../shared/holiday-calendar'
import { DAY_RULES, MAX_WEEKS, carriedLeave, daysPerWeekOf, sameDayRefusal, WEEKDAYS, WORKING_TIME_KINDS, fteOf, placeEntry, rotationIssues, rotationOf, weekFigures, weekIndex, weekdayField, weeksOf, type PlannedReason, type RotationInput, type WeekHours } from '../shared/hr'
import { holidayBook } from './holidays'
import { tellPerson } from './tell'
import { conflict, forbidden, fullTimeFor, invalid, listAll, notFound, patchOf, requireAnyHr, requireHr, requireHrOf, trimmed, type Ctx, type Rec } from './model'
import { createProposal, selfModeOf } from './proposals'
import { noteTermChange } from './term-changes'
import { dayOf } from './zones'

const hourInput = (day: string) => f.number({ min: 0, max: 24, label: day, description: `Target hours on ${day}, e.g. 8 or 4.5.` })
const weekInputs = {
  hoursMon: hourInput('Monday'),
  hoursTue: hourInput('Tuesday'),
  hoursWed: hourInput('Wednesday'),
  hoursThu: hourInput('Thursday'),
  hoursFri: hourInput('Friday'),
  hoursSat: hourInput('Saturday'),
  hoursSun: hourInput('Sunday'),
}

const round = (n: number) => Math.round(n * 100) / 100

const rotationInputs = {
  rotation: f.json<RotationInput>({ label: 'Further weeks', description: `A model repeating over up to ${MAX_WEEKS} weeks: { "2": { hoursMon … hoursSun }, "3": … } for week 2 and on; the weekday hours are week 1. null or {} makes it weekly again.` }),
}

type WeekRows = 'templateWeeks' | 'workingTimeWeeks'

/** Weeks 2 and on of a template or a working-time entry. */
async function storedWeeks(ctx: Ctx, from: { template?: string; workingTime?: string }): Promise<WeekHours[]> {
  if (from.template) return rotationOf(await listAll(ctx, 'templateWeeks', { template: from.template }))
  if (from.workingTime) return rotationOf(await listAll(ctx, 'workingTimeWeeks', { workingTime: from.workingTime }))
  return []
}

/** Replaces weeks 2 and on of a template or a working-time entry with these. */
async function replaceWeeks(ctx: Ctx, name: WeekRows, owner: { field: 'template' | 'workingTime'; id: string }, weeks: readonly WeekHours[]): Promise<void> {
  const old = await listAll(ctx, name, { [owner.field]: owner.id })
  if (!old.length && !weeks.length) return
  await ctx.db.atomic({
    operations: [
      ...old.map((w) => ({ op: 'delete' as const, collection: name, id: w.id, expectedVersion: w.version })),
      ...weeks.map((w, i) => ({ op: 'insert' as const, collection: name, data: { [owner.field]: owner.id, week: i + 2, ...w } })),
    ],
  } as never)
}

export const setWorkingTime = defineAction(
  app,
  {
    title: 'Change working time',
    description:
      'Sets an employment’s working time from a date on, as a dated entry (also for an ended employment, to complete its history): hours per weekday, repeating over several weeks with `rotation` (week 1 is the week of validFrom), kind (fixed, flexible, trust-based, shift) and leave days a year; FTE is the weekly hours against the full-time week of the location, else the legal entity, else 40. A `template` fills in what is left out, otherwise it stays as it was on that date. An entry from the same date today or before is replaced, which corrects it; a second one ahead is refused. Part time: fewer hours, e.g. 4 on Monday to Friday. Returns the entry with its weekly hours.',
    effect: 'write',
    api: true,
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      validFrom: f.date({ required: true, label: 'From', description: 'YYYY-MM-DD, within the employment.' }),
      template: f.ref('workingTimeTemplates', { label: 'Template' }),
      model: f.string({ maxLength: 100, label: 'Model', description: 'Name of the working-time model; default: the template’s name.' }),
      kind: f.enum(WORKING_TIME_KINDS, { label: 'Kind' }),
      ...weekInputs,
      ...rotationInputs,
      leaveEntitlement: f.number({ min: 0, max: 366, label: 'Leave days a year' }),
    },
  },
  async (input, ctx) => {
    const scope = await requireAnyHr(ctx)
    const e = await ctx.db.collection('employments').get(input.employment)
    if (!e) throw notFound('Employment')
    requireHrOf(scope, e)
    // Working time of an employment that has ended can still be entered: Analytics reads past months from it.
    if (input.validFrom < e.startDate || (e.exitDate && input.validFrom > e.exitDate)) {
      throw invalid('The date lies outside the employment', [`validFrom: between ${e.startDate} and ${e.exitDate ?? 'its end'}`])
    }
    const refusal = sameDayRefusal(await listAll(ctx, 'workingTimes', { employment: e.id }), input.validFrom, await dayOf(ctx, e))
    if (refusal) throw conflict(refusal)
    const template = input.template ? await ctx.db.collection('workingTimeTemplates').get(input.template) : null
    if (input.template && !template) throw notFound('Working-time template')
    return writeWorkingTime(ctx, e, template, input)
  },
)

export type TimeInput = { validFrom: string; template?: string | null; model?: string | null; kind?: (typeof WORKING_TIME_KINDS)[number] | null; leaveEntitlement?: number | null; rotation?: RotationInput | null } & Partial<Record<(typeof WEEKDAYS)[number], number | null>>

/** Writes one employment's working time from a date as a dated entry, filled from the template, else from the entry valid then, and tells the person. */
export async function writeWorkingTime(ctx: Ctx, e: Rec<'employments'>, template: Rec<'workingTimeTemplates'> | null, input: TimeInput, tell = true, read?: readonly Rec<'workingTimes'>[]): Promise<Rec<'workingTimes'>> {
  const entries = read ?? (await listAll(ctx, 'workingTimes', { employment: e.id }))
  const base = template ?? inEffect(entries, input.validFrom)
  const hours = Object.fromEntries(WEEKDAYS.map((d) => [d, input[d] ?? base?.[d] ?? 0])) as WeekHours
  const issues = rotationIssues(input.rotation)
  if (issues.length) throw invalid('The weeks of the model are not right', issues)
  const previous = template ? null : inEffect(entries, input.validFrom)
  const rotation = input.rotation !== undefined ? rotationOf(input.rotation) : await storedWeeks(ctx, template ? { template: template.id } : previous ? { workingTime: previous.id } : {})
  const figures = weekFigures(weeksOf(hours, rotation))
  const fullTime = await fullTimeFor(ctx, e, input.validFrom)
  const values = {
    template: template?.id ?? (input.template === null ? null : (inEffect(entries, input.validFrom)?.template ?? null)),
    model: trimmed(input.model) ?? (template ? template.name : (inEffect(entries, input.validFrom)?.model ?? null)),
    kind: input.kind ?? base?.kind ?? 'fixed',
    ...hours,
    weeks: rotation.length + 1,
    // A pattern carried over from the entry before keeps counting its weeks from where it began.
    rotationFrom: !rotation.length ? null : input.rotation === undefined && previous ? (previous.rotationFrom ?? previous.validFrom) : input.validFrom,
    ...figures,
    fullTimeHours: fullTime,
    fte: fteOf(figures.weeklyHours, fullTime),
    // Without a figure of HR's: the template's, else the entry's before scaled to the new days a week (OPEN-220).
    leaveEntitlement: input.leaveEntitlement ?? (template ? (template.leaveEntitlement ?? null) : carriedLeave(previous?.leaveEntitlement, previous ? (previous.daysPerWeek ?? daysPerWeekOf(previous)) : null, figures.daysPerWeek)),
  }
  const leaveScaled = input.leaveEntitlement === undefined && !template && (previous?.leaveEntitlement ?? null) !== values.leaveEntitlement
  const place = placeEntry(entries, input.validFrom)
  const { results } = await ctx.db.atomic({
    operations: [
      ...(place.before && !place.replaces && place.before.validTo !== addDays(input.validFrom, -1)
        ? [{ op: 'update' as const, collection: 'workingTimes' as const, id: place.before.id, patch: { validTo: addDays(input.validFrom, -1) }, expectedVersion: place.before.version }]
        : []),
      place.replaces
        ? { op: 'update' as const, collection: 'workingTimes' as const, id: place.replaces.id, patch: values, expectedVersion: place.replaces.version }
        : { op: 'insert' as const, collection: 'workingTimes' as const, data: { employment: e.id, validFrom: input.validFrom, validTo: place.validTo, ...values } },
    ],
  })
  const entry = results[results.length - 1] as unknown as Rec<'workingTimes'>
  await noteTermChange(ctx, e, input.leaveEntitlement !== undefined || leaveScaled ? ['workingTime', 'leave'] : ['workingTime'], input.validFrom)
  await replaceWeeks(ctx, 'workingTimeWeeks', { field: 'workingTime', id: entry.id }, rotation)
  if (tell) await tellPerson(ctx, e.employee, 'workingTime', `workingTime:${entry.id}:${entry.version}`)
  return entry
}

export { storedWeeks }

export const proposeWorkingTime = defineAction(
  app,
  {
    title: 'Propose own working time',
    description:
      'A person proposes their own working time from a date on, for one of their employments that has not ended: hours per weekday, kind, optionally weeks of a repeating pattern, or a template. Their legal entity decides what happens: approval (default) asks the Approvals app (the manager decides unless the workspace set other steps) and HR Core applies it once approved; direct applies it at once; hr refuses (HR changes it). One proposal per employment waits at a time. Returns `{ proposal }`.',
    effect: 'write',
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      validFrom: f.date({ required: true, label: 'From', description: 'YYYY-MM-DD, today or later, within the employment.' }),
      template: f.ref('workingTimeTemplates', { label: 'Template' }),
      kind: f.enum(WORKING_TIME_KINDS, { label: 'Kind' }),
      ...weekInputs,
      ...rotationInputs,
      language: f.string({ maxLength: 10, label: 'Language', description: 'The person’s language, in which approvers read the proposal; default English.' }),
    },
  },
  async (input, ctx) => {
    const e = await ctx.db.collection('employments').get(input.employment)
    if (!e) throw notFound('Employment')
    const person = await ctx.db.collection('employees').get(e.employee)
    if (!person?.account || person.account !== ctx.user.id) throw forbidden('You propose only your own working time; HR changes it for others')
    if (e.state === 'left') throw invalid('This employment has ended')
    const today = await dayOf(ctx, e)
    if (input.validFrom < today || input.validFrom < e.startDate || (e.exitDate && input.validFrom > e.exitDate)) {
      throw invalid('Pick a day from today on, within the employment', [`validFrom: between ${today > e.startDate ? today : e.startDate} and ${e.exitDate ?? 'its end'}`])
    }
    const refusal = sameDayRefusal(await listAll(ctx, 'workingTimes', { employment: e.id }), input.validFrom, today)
    if (refusal) throw conflict(refusal)
    if (input.template && !(await ctx.db.collection('workingTimeTemplates').get(input.template))) throw notFound('Working-time template')
    const issues = rotationIssues(input.rotation)
    if (issues.length) throw invalid('The weeks of the model are not right', issues)
    const mode = await selfModeOf(ctx, person.id, 'workingTime')
    if (mode === 'hr') throw forbidden('HR changes your working time; ask HR')
    const changes: Record<string, unknown> = Object.fromEntries(Object.entries(patchOf(input, ['template', 'kind', 'rotation', ...WEEKDAYS])).filter(([, v]) => v !== undefined))
    const current = inEffect(await listAll(ctx, 'workingTimes', { employment: e.id }), input.validFrom)
    const before = { weeklyHours: current?.weeklyHours ?? null, kind: current?.kind ?? null, ...Object.fromEntries(WEEKDAYS.map((d) => [d, current?.[d] ?? null])) }
    return { proposal: await createProposal(ctx, { employee: person, employment: e, area: 'workingTime', changes, before, validFrom: input.validFrom, language: input.language ?? null, needsApproval: mode === 'approval' }) }
  },
)

export const bulkWorkingTime = defineAction(
  app,
  {
    title: 'Assign working time to several people',
    description:
      'Gives up to 200 employments the working time of a template from a date on, or with `fromStart` from each one’s start, as setWorkingTime does for one (also for ended employments, to complete their history). Everything is checked first; when one employment cannot take it nothing changes. Returns how many changed.',
    effect: 'write',
    api: true,
    input: {
      employments: f.refs('employments', { required: true, label: 'Employments' }),
      template: f.ref('workingTimeTemplates', { required: true, label: 'Template' }),
      validFrom: f.date({ label: 'From', description: 'YYYY-MM-DD; or fromStart.' }),
      fromStart: f.boolean({ label: 'From each start' }),
      leaveEntitlement: f.number({ min: 0, max: 366, label: 'Leave days a year', description: 'Default: the template’s.' }),
    },
  },
  async (input, ctx) => {
    if (!input.fromStart && !input.validFrom) throw invalid('Say from when', ['validFrom: a date, or fromStart'])
    const ids = [...new Set(input.employments)]
    if (!ids.length || ids.length > 200) throw invalid('Choose between 1 and 200 people', ['employments: 1 to 200'])
    const template = await ctx.db.collection('workingTimeTemplates').get(input.template)
    if (!template) throw notFound('Working-time template')
    const scope = await requireAnyHr(ctx)
    const targets: Rec<'employments'>[] = []
    const issues: string[] = []
    for (const id of ids) {
      const e = await ctx.db.collection('employments').get(id)
      if (!e) throw notFound('Employment')
      requireHrOf(scope, e)
      const from = input.fromStart ? e.startDate : input.validFrom!
      if (from < e.startDate || (e.exitDate && from > e.exitDate)) issues.push(`${id}: validFrom between ${e.startDate} and ${e.exitDate ?? 'its end'}`)
      else {
        const refusal = sameDayRefusal(await listAll(ctx, 'workingTimes', { employment: e.id }), from, await dayOf(ctx, e))
        if (refusal) issues.push(`${id}: ${refusal}`)
      }
      targets.push(e)
    }
    if (issues.length) throw invalid('Some of these people cannot take this working time from that date; nothing was changed', issues.slice(0, 50))
    for (const e of targets) await writeWorkingTime(ctx, e, template, { validFrom: input.fromStart ? e.startDate : input.validFrom!, template: template.id, ...(input.leaveEntitlement !== undefined ? { leaveEntitlement: input.leaveEntitlement } : {}) })
    return { changed: targets.length }
  },
)

export const removeWorkingTime = defineAction(
  app,
  {
    title: 'Cancel planned working time',
    description: 'Removes a working-time entry that has not started yet (it starts after today); the entry before it then runs on. Entries that started stay; correct them with setWorkingTime from the same date.',
    effect: 'write',
    input: { entry: f.ref('workingTimes', { required: true, label: 'Working-time entry' }) },
  },
  async (input, ctx) => {
    const scope = await requireAnyHr(ctx)
    const entry = await ctx.db.collection('workingTimes').get(input.entry)
    if (!entry) throw notFound('Working-time entry')
    const of = await ctx.db.collection('employments').get(entry.employment)
    if (!of) throw notFound('Employment')
    requireHrOf(scope, of)
    if (entry.validFrom <= (await dayOf(ctx, of))) throw conflict('This working time has started and stays; correct it with a new entry from the same date')
    const entries = await listAll(ctx, 'workingTimes', { employment: entry.employment })
    const before = entries.filter((x) => x.validFrom < entry.validFrom).sort((a, b) => b.validFrom.localeCompare(a.validFrom))[0]
    await replaceWeeks(ctx, 'workingTimeWeeks', { field: 'workingTime', id: entry.id }, [])
    await ctx.db.atomic({
      operations: [
        ...(before ? [{ op: 'update' as const, collection: 'workingTimes' as const, id: before.id, patch: { validTo: entry.validTo ?? null }, expectedVersion: before.version }] : []),
        { op: 'delete', collection: 'workingTimes', id: entry.id, expectedVersion: entry.version },
      ],
    })
    return { removed: entry.id }
  },
)

type Planned = { date: string; hours: number; scheduled: number; reason: PlannedReason; holiday?: string; companyDay?: string }

/** What one employment's days are planned from, loaded once for any number of days. */
async function planOf(ctx: Ctx, e: Rec<'employments'>) {
  const [times, orgs, yearly, entity] = await Promise.all([
    listAll(ctx, 'workingTimes', { employment: e.id }),
    listAll(ctx, 'orgAssignments', { employment: e.id }),
    listAll(ctx, 'companyDays', { yearly: true }),
    ctx.db.collection('legalEntities').get(e.legalEntity),
  ])
  const repeating = times.filter((t) => (t.weeks ?? 1) > 1).map((t) => t.id)
  const wanted = repeating.slice(0, 200)
  const parts: string[][] = []
  for (let i = 0; i < wanted.length; i += 50) parts.push(wanted.slice(i, i + 50))
  const rows = (await Promise.all(parts.map((part) => listAll(ctx, 'workingTimeWeeks', { workingTime: { in: part } })))).flat()
  const weeks = new Map(times.map((t) => [t.id, weeksOf(t, rotationOf(rows.filter((r) => r.workingTime === t.id)))]))
  const locations = new Map<string, Rec<'locations'> | null>()
  const locationOf = async (id: string | null) => {
    if (!id) return null
    if (!locations.has(id)) locations.set(id, await ctx.db.collection('locations').get(id))
    return locations.get(id) ?? null
  }
  return { times, orgs, yearly, entity, weeks, locationOf, holidays: holidayBook(ctx) }
}

/** An app acting as itself reads only employments HR lets it read (readerApps, from readerGrants); a person's own access decides otherwise. */
export function requireReader(ctx: Ctx, e: Rec<'employments'>): void {
  const caller = ctx.user.app
  if (caller && !(e.readerApps ?? []).includes(caller.id)) throw forbidden(`${caller.name} may not read this employment: HR lets apps read people in HR Core`)
}

/** The target hours of one day: working time, then company days, then public holidays of the location valid that day. */
async function plannedDay(ctx: Ctx, e: Rec<'employments'>, plan: Awaited<ReturnType<typeof planOf>>, date: string, once: readonly Rec<'companyDays'>[]): Promise<Planned> {
  const answer = (hours: number, scheduled: number, reason: PlannedReason, extra: { holiday?: string; companyDay?: string } = {}) => ({ date, hours: round(hours), scheduled: round(scheduled), reason, ...extra })
  if (date < e.startDate || (e.exitDate && date > e.exitDate)) return answer(0, 0, 'not-employed')
  const time = inEffect(plan.times, date)
  if (!time) return answer(0, 0, 'no-working-time')
  const weeks = plan.weeks.get(time.id) ?? weeksOf(time)
  const scheduled = weeks[weekIndex(time.rotationFrom ?? time.validFrom, date, weeks.length)]![weekdayField(date)] ?? 0
  if (e.lastWorkingDay && date > e.lastWorkingDay) return answer(0, scheduled, 'released')
  const org = inEffect(plan.orgs, date)
  const locationId = org ? (org.location ?? null) : (e.location ?? null)
  const location = await plan.locationOf(locationId)
  const day = companyDayOn([...once.filter((d) => d.date === date), ...plan.yearly], date, locationId)
  if (day) return answer(scheduled * day.workShare, scheduled, day.workShare >= 1 ? 'working' : 'company-day', { companyDay: day.name })
  const calendar = location?.holidayCalendar || (!location ? (plan.entity?.country ?? '') : '')
  const holiday = calendar ? await plan.holidays.on(calendar, date, location?.holidayExceptions ?? []) : null
  if (holiday) return answer(0, scheduled, 'holiday', { holiday: holiday.name })
  return answer(scheduled, scheduled, scheduled > 0 ? 'working' : 'day-off')
}

export const plannedHours = defineAction(
  app,
  {
    description:
      'The target hours of one employment on one day: the working time valid that day, with the public holidays of the location valid that day and the company days applied, yearly ones included (a company day wins over a public holiday; one for the location over one for all; one for the date over a yearly one). `scheduled` is the working time’s hours before holidays; `reason` says why: working, day-off, holiday, company-day, released (after the last working day, before the end), not-employed or no-working-time.',
    effect: 'read',
    api: true,
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      date: f.date({ required: true, label: 'Day', description: 'YYYY-MM-DD.' }),
    },
  },
  async (input, ctx) => {
    const e = await ctx.db.collection('employments').get(input.employment)
    if (!e) throw notFound('Employment')
    requireReader(ctx, e)
    const once = await ctx.db.collection('companyDays').list({ where: { date: input.date }, limit: 50 })
    return plannedDay(ctx, e, await planOf(ctx, e), input.date, once)
  },
)

export const personDays = defineAction(
  app,
  {
    description:
      'The target hours of one employment for every day from `from` to `to` (at most 366 days), as plannedHours answers them: hours, scheduled hours and why (working, day-off, holiday with its name, company-day such as a half day, released, not-employed, no-working-time). For leave, time tracking and planning apps that need a person’s holidays and working days over a range. Returns the days and the total hours.',
    effect: 'read',
    api: true,
    input: {
      employment: f.ref('employments', { required: true, label: 'Employment' }),
      from: f.date({ required: true, label: 'From' }),
      to: f.date({ required: true, label: 'To' }),
    },
  },
  async (input, ctx) => {
    if (input.to < input.from) throw invalid('The range ends before it starts', ['to: on or after from'])
    if (addDays(input.from, 365) < input.to) throw invalid('At most 366 days at a time', ['to: within a year of from'])
    const e = await ctx.db.collection('employments').get(input.employment)
    if (!e) throw notFound('Employment')
    requireReader(ctx, e)
    const plan = await planOf(ctx, e)
    const once = await listAll(ctx, 'companyDays', { date: { gte: input.from, lte: input.to } })
    const days: Planned[] = []
    for (let d = input.from; d <= input.to; d = addDays(d, 1)) days.push(await plannedDay(ctx, e, plan, d, once))
    return { employment: e.id, from: input.from, to: input.to, total: round(days.reduce((sum, d) => sum + d.hours, 0)), days }
  },
)

export const publicHolidays = defineAction(
  app,
  {
    description:
      'The public holidays of a holiday calendar in a year, by date, as the OS calendar keeps them: `name` in the caller’s language, `key` its English name (by which a location switches it off), `substitute` for a day off in place of a holiday on a weekend. With `location`, the holidays that location switched off are marked `off: true`. A calendar is a country (DE) or a country and region (DE-BY); holidayRegions lists them.',
    effect: 'read',
    api: true,
    input: {
      calendar: f.string({ required: true, maxLength: HOLIDAY_CALENDAR_MAX, label: 'Calendar', description: 'A country, DE, or a country and region, DE-BY.' }),
      year: f.number({ required: true, integer: true, min: 1990, max: 2200, label: 'Year' }),
      location: f.ref('locations', { label: 'Location' }),
    },
  },
  async (input, ctx) => {
    const book = holidayBook(ctx)
    const calendar = await book.known(input.calendar)
    if (!calendar) throw invalid('Unknown holiday calendar', ['calendar: a country (DE) or a country and region (DE-BY) the OS calendar knows; holidayRegions lists them'])
    const location = input.location ? await ctx.db.collection('locations').get(input.location) : null
    const off = new Set(location?.holidayExceptions ?? [])
    return { calendar, year: input.year, holidays: (await book.list(calendar, input.year)).map((h) => ({ ...h, off: off.has(h.key) })) }
  },
)

export const holidayRegions = defineAction(
  app,
  {
    description:
      'The countries the OS calendar knows public holidays for, with their names in the caller’s language and the years it covers; with `countries`, only those, each with its regions (code and name) for a location’s calendar, e.g. DE with BY Bayern.',
    effect: 'read',
    api: true,
    input: {
      countries: f.json<string[]>({ label: 'Countries', description: 'ISO codes, e.g. ["DE", "GB"]; at most 50. Leave out for every country, without regions.' }),
    },
  },
  async (input, ctx) => {
    const given = input.countries ?? null
    if (given !== null && (!Array.isArray(given) || given.length > 50 || given.some((c) => typeof c !== 'string'))) throw invalid('Countries are a list of ISO codes', ['countries: at most 50, e.g. ["DE"]'])
    const all = await ctx.calendar.countries()
    const codes = given ? [...new Set(given.map((c) => c.trim().toUpperCase()))].filter((c) => all[c]) : Object.keys(all)
    return {
      countries: codes.map((code) => {
        const c = all[code]!
        return { code, label: c.label, years: c.years, ...(given ? { regions: Object.entries(c.regions).map(([r, name]) => ({ code: r, name })) } : {}) }
      }),
    }
  },
)

export const saveTemplate = defineAction(
  app,
  {
    title: 'Save working-time template',
    description: 'Creates a working-time template (name, kind, hours per weekday, further weeks of a repeating model, leave days a year, the legal entity it is for, whether it is the default), or changes one when `template` is given; fields left out keep their value. Templates prefill working time; changing one does not change working time already set. A hire without a template gets the default of its legal entity, else the default for every legal entity.',
    effect: 'write',
    input: {
      template: f.ref('workingTimeTemplates', { label: 'Template', description: 'Leave out to create one.' }),
      name: f.string({ maxLength: 100, label: 'Name' }),
      kind: f.enum(WORKING_TIME_KINDS, { label: 'Kind' }),
      ...weekInputs,
      ...rotationInputs,
      leaveEntitlement: f.number({ min: 0, max: 366, label: 'Leave days a year' }),
      legalEntity: f.ref('legalEntities', { label: 'Legal entity', description: 'Only for people of this legal entity; null for every legal entity (the default).' }),
      isDefault: f.boolean({ label: 'Default', description: 'Proposed when hiring into its legal entity (or any, without one), and used for such a hire without a template; true takes the mark from the template of the same legal entity that had it.' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (input.legalEntity && !(await ctx.db.collection('legalEntities').get(input.legalEntity))) throw notFound('Legal entity')
    const issues = rotationIssues(input.rotation)
    if (issues.length) throw invalid('The weeks of the model are not right', issues)
    const rotation = input.rotation === undefined ? undefined : rotationOf(input.rotation)
    const fields = [...WEEKDAYS, 'leaveEntitlement'] as const
    // At most one default per legal entity, and one for every legal entity: setting it here clears it on the others of the same scope.
    const clearOthers = async (keep: Rec<'workingTimeTemplates'>) => {
      if (!keep.isDefault) return
      for (const o of await listAll(ctx, 'workingTimeTemplates', { isDefault: true })) {
        if (o.id !== keep.id && (o.legalEntity ?? null) === (keep.legalEntity ?? null)) await ctx.db.collection('workingTimeTemplates').update(o.id, { isDefault: false })
      }
    }
    if (input.template) {
      const t = await ctx.db.collection('workingTimeTemplates').get(input.template)
      if (!t) throw notFound('Working-time template')
      if (input.name !== undefined && !trimmed(input.name)) throw invalid('A template needs a name')
      if (rotation !== undefined) await replaceWeeks(ctx, 'templateWeeks', { field: 'template', id: t.id }, rotation)
      const saved = await ctx.db.collection('workingTimeTemplates').update(t.id, {
        ...patchOf(input, fields),
        ...(rotation !== undefined ? { weeks: rotation.length + 1 } : {}),
        ...(input.kind ? { kind: input.kind } : {}),
        ...(input.name !== undefined ? { name: trimmed(input.name)! } : {}),
        ...(input.legalEntity !== undefined ? { legalEntity: input.legalEntity ?? null } : {}),
        ...(input.isDefault !== undefined ? { isDefault: Boolean(input.isDefault) } : {}),
      } as Partial<Rec<'workingTimeTemplates'>>)
      await clearOthers(saved)
      return saved
    }
    const name = trimmed(input.name)
    if (!name) throw invalid('A template needs a name', ['name: required'])
    const made = await ctx.db.collection('workingTimeTemplates').insert({
      name,
      kind: input.kind ?? 'fixed',
      ...Object.fromEntries(WEEKDAYS.map((d) => [d, input[d] ?? 0])),
      weeks: (rotation?.length ?? 0) + 1,
      leaveEntitlement: input.leaveEntitlement ?? null,
      legalEntity: input.legalEntity ?? null,
      isDefault: Boolean(input.isDefault),
    })
    if (rotation?.length) await replaceWeeks(ctx, 'templateWeeks', { field: 'template', id: made.id }, rotation)
    await clearOthers(made)
    return made
  },
)

export const deleteTemplate = defineAction(
  app,
  {
    title: 'Delete working-time template',
    description: 'Deletes a working-time template. Working time set from it stays as it is.',
    effect: 'write',
    input: { template: f.ref('workingTimeTemplates', { required: true, label: 'Template' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (!(await ctx.db.collection('workingTimeTemplates').get(input.template))) throw notFound('Working-time template')
    await replaceWeeks(ctx, 'templateWeeks', { field: 'template', id: input.template }, [])
    await ctx.db.collection('workingTimeTemplates').delete(input.template)
    return { removed: input.template }
  },
)

export const saveCompanyDay = defineAction(
  app,
  {
    title: 'Save company day',
    description:
      'Creates a company day, or changes the `day` given: a date on which the company works a share of the normal hours, for one location or all, once or `yearly` from the year of `date` on, up to `lastYear`: on the same date (24 December), on the nth weekday of a month (`rule` weekday, e.g. the first Friday of December) or days from Easter (`rule` easter). Share 0 closes the day, 0.5 is a half day, 1 a normal working day (also on a public holiday that does not apply there). A day for one date wins over a yearly one. One day per date and locations, one yearly day per day of the year. Fields left out keep their value.',
    effect: 'write',
    input: {
      day: f.ref('companyDays', { label: 'Company day', description: 'Leave out to create one.' }),
      date: f.date({ label: 'Date', description: 'YYYY-MM-DD; for a yearly day the first year it counts.' }),
      name: f.string({ maxLength: 200, label: 'Name', description: 'e.g. Christmas Eve.' }),
      workShare: f.number({ min: 0, max: 1, label: 'Share worked', description: '0, 0.5 or 1; any share between 0 and 1.' }),
      location: f.ref('locations', { label: 'Location', description: 'Empty: every location.' }),
      yearly: f.boolean({ label: 'Every year', description: 'Repeats every year from the year of `date` on; default: once.' }),
      rule: f.enum(DAY_RULES, { label: 'Repeats as', description: 'For a yearly day: weekday (the nth weekday of a month) or easter (days from Easter Sunday); null: the same date.' }),
      month: f.number({ min: 1, max: 12, integer: true, label: 'Month' }),
      weekday: f.number({ min: 0, max: 6, integer: true, label: 'Weekday', description: '0 Sunday to 6 Saturday.' }),
      nth: f.number({ min: -1, max: 5, integer: true, label: 'Which', description: '1 to 5, or -1 for the last.' }),
      easterOffset: f.number({ min: -70, max: 70, integer: true, label: 'Days from Easter' }),
      lastYear: f.number({ min: 1990, max: 2200, integer: true, label: 'Last year', description: 'A yearly day ends after this year; null: no end.' }),
    },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (input.location && !(await ctx.db.collection('locations').get(input.location))) throw notFound('Location')
    if (input.name !== undefined && !trimmed(input.name)) throw invalid('A company day needs a name')
    const current = input.day ? await ctx.db.collection('companyDays').get(input.day) : null
    if (input.day && !current) throw notFound('Company day')
    const date = input.date ?? current?.date
    const name = trimmed(input.name) ?? current?.name
    const workShare = typeof input.workShare === 'number' ? input.workShare : current?.workShare
    if (!date || !name || workShare === undefined || workShare === null) throw invalid('A company day needs a date, a name and the share worked', ['date, name, workShare: required'])
    const yearlyNow = input.yearly === undefined || input.yearly === null ? Boolean(current?.yearly) : input.yearly
    const keep = <K extends 'rule' | 'month' | 'weekday' | 'nth' | 'easterOffset' | 'lastYear'>(k: K) => (input[k] === undefined ? (current?.[k] ?? null) : (input[k] ?? null))
    const rule = yearlyNow ? keep('rule') : null
    const next = {
      date,
      name,
      workShare,
      location: input.location === undefined ? (current?.location ?? null) : input.location,
      yearly: yearlyNow,
      rule,
      month: rule === 'weekday' ? keep('month') : null,
      weekday: rule === 'weekday' ? keep('weekday') : null,
      nth: rule === 'weekday' ? keep('nth') : null,
      easterOffset: rule === 'easter' ? (keep('easterOffset') ?? 0) : null,
      lastYear: yearlyNow ? keep('lastYear') : null,
    }
    if (rule === 'weekday' && (!next.month || next.weekday === null || !next.nth)) throw invalid('Say which weekday of which month', ['month, weekday and nth: required for rule weekday'])
    if (next.lastYear && next.lastYear < Number(date.slice(0, 4))) throw invalid('The last year is before the first', ['lastYear: the year of date or later'])
    const [onDate, yearly] = await Promise.all([ctx.db.collection('companyDays').list({ where: { date }, limit: 50 }), listAll(ctx, 'companyDays', { yearly: true })])
    if ([...onDate, ...yearly].some((d) => d.id !== current?.id && sameCompanyDay(d, next))) {
      throw conflict(next.yearly ? 'There is a yearly company day on this day of the year for the same locations already' : 'There is a company day on this date for the same locations already')
    }
    if (current) return ctx.db.collection('companyDays').update(current.id, next)
    return ctx.db.collection('companyDays').insert(next)
  },
)

export const deleteCompanyDay = defineAction(
  app,
  {
    title: 'Delete company day',
    description: 'Deletes a company day; that date counts as a normal day again.',
    effect: 'write',
    input: { day: f.ref('companyDays', { required: true, label: 'Company day' }) },
  },
  async (input, ctx) => {
    await requireHr(ctx)
    if (!(await ctx.db.collection('companyDays').get(input.day))) throw notFound('Company day')
    await ctx.db.collection('companyDays').delete(input.day)
    return { removed: input.day }
  },
)
