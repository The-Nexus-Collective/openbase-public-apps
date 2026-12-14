import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { accountOf, legalEntities, quietly, text, type Employment } from '../shared/hr'
import { assignmentOn, settingsOn, withPolicy, type PolicyRow, type Settings, type SettingsRow } from '../shared/settings'
import { COUNTING } from '../shared/states'
import { today } from '../shared/day'
import { addDays, entryIssues, inEditWindow, localDay, MAX_ENTRY_HOURS, overlaps, placeAll, type Day } from '../shared/time'
import { conflict, forbidden, hrTeamFor, invalid, isTimeAdmin, notFound, overlapping, reader, scopesOf, type Ctx, type Rec } from './model'
import { requireOpen } from './months'
import { runningAt, zoneOfEmployment, zonesOf } from './zones'

type Entry = Rec<'entries'>

/** Where a person's time counts: the employment, its legal entity, its time zone and settings. */
export type Recording = {
  employment: Employment | null
  legalEntity: string | null
  /** The employment's zone (location, else legal entity, else company); the device's only where HR Core names none. */
  timeZone: string
  /** The day the instant falls on in that zone. */
  day: Day
  settings: Settings
  manager: string | null
  /** Trust-based working time on the day: recorded, never approved (T6). */
  trustBased: boolean
}

export async function settingsRows(ctx: Ctx, legalEntity: string | null): Promise<SettingsRow[]> {
  if (!legalEntity) return []
  return ctx.db.collection('settings').list({ where: { legalEntity }, limit: 500 })
}

/**
 * A person's settings on a day: their legal entity's, with the policy they
 * are assigned to laid over them (§1); without an assignment, the legal
 * entity's alone.
 */
export async function settingsFor(ctx: Ctx, person: string, legalEntity: string | null, day: Day): Promise<Settings> {
  const base = settingsOn(await settingsRows(ctx, legalEntity), legalEntity ?? '', day)
  const assigned = assignmentOn(await ctx.db.collection('assignments').list({ where: { person }, limit: 100 }), person, day)
  const policy = assigned ? await ctx.db.collection('policies').get(assigned.policy) : null
  return withPolicy(base, policy as PolicyRow | null)
}

/**
 * The recording context of a person at an instant: each employment runs on
 * its own day, in its own zone. With several running employments the caller
 * names one; HR Core missing or silent gives none, and the time is still
 * recorded (the duty to record never waits for HR). The device's zone counts
 * only where HR Core names no zone at all, before the fallback.
 */
export async function recordingFor(ctx: Ctx, person: string, at: string, wanted: string | null | undefined, deviceZone: string | null | undefined): Promise<Recording> {
  const r = reader(ctx)
  const running = await runningAt(ctx, person, at, deviceZone)
  if (wanted && !running.some((e) => e.employment.ref === wanted)) throw invalid('This employment does not run on that day', ['employment: one of the person’s running employments'])
  const chosen = (wanted ? running.find((e) => e.employment.ref === wanted) : running[0]) ?? null
  const employment = chosen?.employment ?? null
  const legalEntity = employment?.legalEntity ?? null
  const timeZone = chosen?.zone ?? (await zonesOf(ctx)).ofEmployment({}, deviceZone)
  const day = localDay(at, timeZone)
  const settings = await settingsFor(ctx, person, legalEntity, day)
  const manager = await accountOf(r, employment?.manager ?? null)
  const times = employment ? (await quietly(() => r.list('working-time@1', { where: { employment: employment.ref }, limit: 50 }), { items: [] })).items : []
  const trustBased = times.some((w) => text(w.kind) === 'trust-based' && (text(w.validFrom) ?? '') <= day && (!text(w.validTo) || day <= (text(w.validTo) ?? '')))
  return { employment, legalEntity, timeZone, day, settings, manager, trustBased }
}

type Who = { self: boolean; hr: boolean; manager: boolean; scoped: Set<string> }

/** Who acts: the person, HR, HR for some legal entities, or the person's manager; anyone else is refused. */
async function requireFor(ctx: Ctx, person: string): Promise<Who> {
  if (ctx.user.app) throw forbidden('People record their own time; HR records for others')
  const hr = await isTimeAdmin(ctx)
  const self = person === ctx.user.id
  const manager = !self && !hr && (await ctx.access.me()).reports.includes(person)
  const scoped = self || hr ? new Set<string>() : await scopesOf(ctx)
  if (!self && !hr && !manager && !scoped.size) throw forbidden('Only HR, or the manager where the policy lets them, records or changes the time of someone else')
  return { self, hr, manager, scoped }
}

/**
 * What the caller may do under the person's policy (§3, §7): a manager
 * corrects their reports' time only where the policy lets them, and then
 * like HR, with a reason; a person whose timesheet is read-only changes
 * nothing of their own.
 */
function actingAs(who: Who, rec: Pick<Recording, 'settings' | 'legalEntity'>): { self: boolean; hr: boolean } {
  // HR for some legal entities acts as HR for the people of those legal entities only (§17).
  const scopedHr = !who.self && !who.hr && Boolean(rec.legalEntity && who.scoped.has(rec.legalEntity))
  if (scopedHr) return { self: false, hr: true }
  if (!who.self && !who.hr && !who.manager) throw forbidden('You are HR for other legal entities only')
  if (who.manager && !rec.settings.managersCorrect) throw forbidden('This person’s policy lets only HR correct their time')
  if (who.self && !who.hr && !rec.settings.timesheet) throw forbidden('Your timesheet is read-only: your manager or HR changes it')
  return { self: who.self, hr: who.hr || who.manager }
}

/** The person's counting entries around a day, for overlaps and workdays. */
async function around(ctx: Ctx, person: string, day: Day): Promise<Entry[]> {
  const rows = await ctx.db.collection('entries').list({
    where: { person, workday: { gte: addDays(day, -2), lte: addDays(day, 2) }, state: { in: [...COUNTING] } },
    orderBy: { field: 'start', direction: 'asc' },
    limit: 200,
  })
  return rows
}

/**
 * Puts a new or changed entry among the person's others: refuses an overlap,
 * answers its workday (T4) and moves neighbours whose workday changed with it.
 */
async function place(ctx: Ctx, person: string, entry: { id: string; start: string; end: string }, rec: Recording): Promise<Day> {
  const near = (await around(ctx, person, rec.day)).filter((e) => e.id !== entry.id)
  const clash = near.find((e) => overlaps(e, entry))
  if (clash) throw overlapping(clash)
  const workdays = placeAll([...near, entry], rec.settings.splitHours, rec.timeZone)
  for (const e of near) {
    const day = workdays.get(e.id)
    if (day && day !== e.workday) await ctx.db.collection('entries').update(e.id, { workday: day }, { expectedVersion: e.version })
  }
  return workdays.get(entry.id) ?? localDay(entry.start, rec.timeZone)
}

/**
 * The state a change by the caller leads to (T3): inside the edit window the
 * person's own change counts at once; outside it, it waits for an approval
 * and needs a reason (trust-based time counts at once). HR's changes count at once and need a reason when they
 * touch someone else's time or a day outside the window.
 */
function stateOf(days: Day[], rec: Recording, who: { self: boolean; hr: boolean }, reason: string | null): 'confirmed' | 'pending' {
  const inside = days.every((d) => inEditWindow(d, today(rec.timeZone), rec.settings.editDays))
  if (who.hr && (!who.self || !inside)) {
    if (!reason) throw invalid('Say why you change this entry', ['reason: required when HR changes someone else’s time or a day outside the edit window'])
    return 'confirmed'
  }
  if (inside) return 'confirmed'
  if (!reason) throw invalid('This day is outside the edit window: say why you change it, and it goes for approval', ['reason: required outside the edit window'])
  // Trust-based working time is recorded but never approved (T6).
  return rec.trustBased ? 'confirmed' : 'pending'
}

const clean = (s: string | null | undefined) => s?.trim() || null

export const clockIn = defineAction(
  app,
  {
    title: 'Clock in',
    api: true,
    description:
      'Starts the clock for the calling person now (T2). One clock runs per person; a second is refused. The time counts for the person’s running employment in HR Core, or the one named when they have several. Managers see a running clock only when the legal entity allows live presence (T18).',
    effect: 'write',
    input: {
      employment: f.string({ maxLength: 200, label: 'Employment', description: 'The employment@1 ref, when the person has several.' }),
      timeZone: f.string({ maxLength: 60, label: 'Device time zone', description: 'Used only when HR Core names no time zone at all: not for the location, the legal entity or the company.' }),
      note: f.text({ maxLength: 500, label: 'Note' }),
    },
    output: { id: f.string({ required: true }), start: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const person = ctx.user.id
    await requireFor(ctx, person)
    const clocks = ctx.db.collection('clocks')
    const [running] = await clocks.list({ where: { person }, limit: 1 })
    if (running) throw conflict('You are already clocked in')
    const now = new Date().toISOString()
    const rec = await recordingFor(ctx, person, now, input.employment, input.timeZone)
    if (!rec.settings.clock) throw forbidden('Your policy has no clock: add your time on the timesheet')
    const made = await clocks.insert({
      person,
      employment: rec.employment?.ref ?? null,
      legalEntity: rec.legalEntity,
      start: now,
      timeZone: rec.timeZone,
      note: clean(input.note),
      visibleTo: rec.settings.livePresence && rec.manager && rec.manager !== person ? [rec.manager] : [],
    })
    return { id: made.id, start: made.start }
  },
)

export const clockOut = defineAction(
  app,
  {
    title: 'Clock out',
    api: true,
    description:
      'Stops the calling person’s clock and records the time as an entry with start and end, counted for its workday (T4). `end` is when they stopped, if not now (a forgotten clock); a clock that ran more than 24 hours needs it. `breakMinutes` is a break taken inside the time.',
    effect: 'write',
    input: {
      end: f.datetime({ label: 'Stopped at', description: 'When work ended, if not now.' }),
      breakMinutes: f.number({ integer: true, label: 'Break (minutes)' }),
      note: f.text({ maxLength: 500, label: 'Note' }),
    },
    output: { id: f.string({ required: true }), workday: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const person = ctx.user.id
    const who = await requireFor(ctx, person)
    const done = await stopClock(ctx, person, who, input)
    if (!done) throw notFound('Running clock')
    return done
  },
)

/** Ends a person's running clock as an entry (T2, T4); none when no clock runs. */
async function stopClock(ctx: Ctx, person: string, who: Who, input: { end?: string | null; breakMinutes?: number | null; note?: string | null }): Promise<{ id: string; workday: string; state: string } | null> {
  const clocks = ctx.db.collection('clocks')
  const [clock] = await clocks.list({ where: { person }, limit: 1 })
  if (!clock) return null
  const now = Date.now()
  const end = input.end ?? new Date(now).toISOString()
  if (!input.end && now - Date.parse(clock.start) > MAX_ENTRY_HOURS * 3_600_000) {
    throw invalid('The clock ran more than 24 hours: enter when you stopped', ['end: required after 24 hours'])
  }
  const issues = entryIssues({ start: clock.start, end, breakMinutes: input.breakMinutes ?? 0 }, now)
  if (issues.length) throw invalid('The time is not complete', issues)
  const rec = await recordingFor(ctx, person, clock.start, clock.employment, clock.timeZone)
  const workday = await place(ctx, person, { id: 'new', start: clock.start, end }, rec)
  await requireOpen(ctx, person, clock.employment ?? null, [workday])
  const state = stateOf([workday], rec, { self: who.self, hr: who.hr }, null)
  const made = await ctx.db.collection('entries').insert({
    person,
    employment: clock.employment,
    legalEntity: clock.legalEntity,
    start: clock.start,
    end,
    breakMinutes: input.breakMinutes ?? 0,
    workday,
    timeZone: rec.timeZone,
    source: 'clock',
    state,
    note: clean(input.note) ?? clock.note,
    reason: null,
    changedBy: null,
    hrTeam: await hrTeamFor(ctx, clock.legalEntity),
  })
  await clocks.delete(clock.id)
  return { id: made.id, workday, state }
}

export const saveEntry = defineAction(
  app,
  {
    title: 'Save time entry',
    api: true,
    description:
      'Adds or changes an entry with start and end (T2) and a break inside it. The person changes their own days within the edit window at once (not with a read-only timesheet; a running clock stops first); an older day needs a reason and waits for an approval (T3). HR, and managers where the policy lets them, record or change anyone’s time with a reason. Time overlapping another entry of the person is refused with the code overlap, naming that entry (its id, start and end) in details. The entry counts for the day it starts on, or the one before within the workday split (T4).',
    effect: 'write',
    input: {
      id: f.string({ maxLength: 60, label: 'Entry', description: 'The entry to change; empty for a new one.' }),
      person: f.person({ label: 'Person', description: 'Whose time; the caller’s when empty. Only HR records for others.' }),
      employment: f.string({ maxLength: 200, label: 'Employment', description: 'The employment@1 ref, when the person has several.' }),
      start: f.datetime({ required: true, label: 'Start' }),
      end: f.datetime({ required: true, label: 'End' }),
      breakMinutes: f.number({ integer: true, label: 'Break (minutes)' }),
      timeZone: f.string({ maxLength: 60, label: 'Device time zone' }),
      note: f.text({ maxLength: 500, label: 'Note' }),
      reason: f.text({ maxLength: 500, label: 'Reason for the change' }),
    },
    output: { id: f.string({ required: true }), workday: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const rows = ctx.db.collection('entries')
    const existing = input.id ? await rows.get(input.id) : null
    if (input.id && !existing) throw notFound('Entry')
    if (existing && !COUNTING.includes(existing.state)) throw conflict('A withdrawn or rejected entry is not changed; add a new one')
    const person = existing?.person ?? input.person ?? ctx.user.id
    const who = await requireFor(ctx, person)
    const issues = entryIssues({ start: input.start, end: input.end, breakMinutes: input.breakMinutes ?? 0 })
    if (issues.length) throw invalid('The entry is not complete', issues)
    const rec = await recordingFor(ctx, person, input.start, input.employment ?? existing?.employment, input.timeZone ?? existing?.timeZone)
    const as = actingAs(who, rec)
    // Editing one's time while the clock runs stops the clock first, as an entry until now (§4).
    if (who.self) await stopClock(ctx, person, who, {})
    const workday = await place(ctx, person, { id: existing?.id ?? 'new', start: input.start, end: input.end }, rec)
    await requireOpen(ctx, person, rec.employment?.ref ?? null, existing ? [existing.workday, workday] : [workday])
    const reason = clean(input.reason)
    const state = stateOf(existing ? [existing.workday, workday] : [workday], rec, as, reason)
    const data = {
      employment: rec.employment?.ref ?? null,
      legalEntity: rec.legalEntity,
      start: input.start,
      end: input.end,
      breakMinutes: input.breakMinutes ?? 0,
      workday,
      timeZone: rec.timeZone,
      state,
      note: clean(input.note),
      reason,
      changedBy: as.self ? null : ctx.user.id,
      hrTeam: await hrTeamFor(ctx, rec.legalEntity),
    }
    const saved = existing
      ? await rows.update(existing.id, data, { expectedVersion: existing.version })
      : await rows.insert({ person, source: 'timesheet', ...data })
    return { id: saved.id, workday: saved.workday, state: saved.state }
  },
)

export const withdrawEntry = defineAction(
  app,
  {
    title: 'Withdraw time entry',
    api: true,
    description:
      'Withdraws a mistaken entry: it stays in the record with its history but no longer counts. The person withdraws their own within the edit window; outside it, and for someone else, only HR, with a reason (T3).',
    effect: 'write',
    input: {
      id: f.string({ required: true, maxLength: 60, label: 'Entry' }),
      reason: f.text({ maxLength: 500, label: 'Reason' }),
    },
    output: { id: f.string({ required: true }), state: f.string({ required: true }) },
  },
  async (input, ctx) => {
    const rows = ctx.db.collection('entries')
    const entry = await rows.get(input.id)
    if (!entry) throw notFound('Entry')
    const who = await requireFor(ctx, entry.person)
    if (!COUNTING.includes(entry.state)) return { id: entry.id, state: entry.state }
    await requireOpen(ctx, entry.person, entry.employment ?? null, [entry.workday])
    const zoneToday = today(await zoneOfEmployment(ctx, entry.employment, entry.legalEntity, entry.timeZone))
    const settings = await settingsFor(ctx, entry.person, entry.legalEntity ?? null, entry.workday)
    const as = actingAs(who, { settings, legalEntity: entry.legalEntity ?? null })
    const inside = inEditWindow(entry.workday, zoneToday, settings.editDays)
    const reason = clean(input.reason)
    if (!as.hr && !inside) throw forbidden('This day is outside the edit window: ask HR to withdraw the entry')
    if (as.hr && (!as.self || !inside) && !reason) throw invalid('Say why you withdraw this entry', ['reason: required'])
    const done = await rows.update(entry.id, { state: 'withdrawn', reason, changedBy: as.self ? null : ctx.user.id }, { expectedVersion: entry.version })
    return { id: done.id, state: done.state }
  },
)

export const myEmployments = defineAction(
  app,
  {
    description: 'The calling person’s employments running today, each with its legal entity’s name and whether their policy has a clock, so the clock asks which one only when there are several and shows only where it may run.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    if (ctx.user.app) return { items: [] }
    const [running, entities] = await Promise.all([runningAt(ctx, ctx.user.id, new Date()), legalEntities(reader(ctx))])
    const name = new Map(entities.map((e) => [e.ref, e.name]))
    const items = []
    for (const { employment: e, day } of running) items.push({ ref: e.ref, legalEntity: e.legalEntity, name: (e.legalEntity && name.get(e.legalEntity)) || '', clock: (await settingsFor(ctx, ctx.user.id, e.legalEntity ?? null, day)).clock })
    return { items }
  },
)
