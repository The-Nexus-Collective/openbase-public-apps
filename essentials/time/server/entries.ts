import { defineAction } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app from '../openbase.app'
import { accountOf, employmentsOfPerson, legalEntities, quietly, text, timeZoneOf, type Employment } from '../shared/hr'
import { settingsOn, type Settings, type SettingsRow } from '../shared/settings'
import { COUNTING } from '../shared/states'
import { addDays, entryIssues, inEditWindow, localDay, MAX_ENTRY_HOURS, overlaps, placeAll, type Day } from '../shared/time'
import { conflict, forbidden, invalid, isTimeAdmin, notFound, reader, type Ctx, type Rec } from './model'
import { requireOpen } from './months'

type Entry = Rec<'entries'>

/** Where a person's time counts: the employment, its legal entity, its time zone and settings. */
export type Recording = {
  employment: Employment | null
  legalEntity: string | null
  timeZone: string | null
  settings: Settings
  manager: string | null
  /** Trust-based working time on the day: recorded, never approved (T6). */
  trustBased: boolean
}

const ZONE = /^[A-Za-z][A-Za-z0-9_+\-/]{0,59}$/

/** A time zone the device sent, if it names one this runtime knows. */
function knownZone(zone: string | null | undefined): string | null {
  if (!zone || !ZONE.test(zone)) return null
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: zone })
    return zone
  } catch {
    return null
  }
}

export async function settingsRows(ctx: Ctx, legalEntity: string | null): Promise<SettingsRow[]> {
  if (!legalEntity) return []
  return ctx.db.collection('settings').list({ where: { legalEntity }, limit: 500 })
}

/**
 * The recording context of a person on a day. With several running
 * employments the caller names one; HR Core missing or silent gives none,
 * and the time is still recorded (the duty to record never waits for HR).
 */
export async function recordingFor(ctx: Ctx, person: string, day: Day, wanted: string | null | undefined, deviceZone: string | null | undefined): Promise<Recording> {
  const r = reader(ctx)
  const running = await employmentsOfPerson(r, person, day)
  if (wanted && !running.some((e) => e.ref === wanted)) throw invalid('This employment does not run on that day', ['employment: one of the person’s running employments'])
  const employment = (wanted ? running.find((e) => e.ref === wanted) : running[0]) ?? null
  const legalEntity = employment?.legalEntity ?? null
  const timeZone = (await timeZoneOf(r, employment?.location ?? null)) ?? knownZone(deviceZone)
  const settings = settingsOn(await settingsRows(ctx, legalEntity), legalEntity ?? '', day)
  const manager = await accountOf(r, employment?.manager ?? null)
  const times = employment ? (await quietly(() => r.list('working-time@1', { where: { employment: employment.ref }, limit: 50 }), { items: [] })).items : []
  const trustBased = times.some((w) => text(w.kind) === 'trust-based' && (text(w.validFrom) ?? '') <= day && (!text(w.validTo) || day <= (text(w.validTo) ?? '')))
  return { employment, legalEntity, timeZone, settings, manager, trustBased }
}

/** Whether the caller acts for themselves; HR may act for others. */
async function requireFor(ctx: Ctx, person: string): Promise<{ self: boolean; hr: boolean }> {
  if (ctx.user.app) throw forbidden('People record their own time; HR records for others')
  const hr = await isTimeAdmin(ctx)
  const self = person === ctx.user.id
  if (!self && !hr) throw forbidden('Only HR records or changes the time of someone else')
  return { self, hr }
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
  const near = (await around(ctx, person, localDay(entry.start, rec.timeZone))).filter((e) => e.id !== entry.id)
  const clash = near.find((e) => overlaps(e, entry))
  if (clash) throw conflict('This time overlaps another entry of the same person')
  const workdays = placeAll([...near, entry], rec.settings.splitHours, rec.timeZone)
  for (const e of near) {
    const day = workdays.get(e.id)
    if (day && day !== e.workday) await ctx.db.collection('entries').update(e.id, { workday: day }, { expectedVersion: e.version })
  }
  return workdays.get(entry.id) ?? localDay(entry.start, rec.timeZone)
}

const today = (rec: Recording) => localDay(Date.now(), rec.timeZone)

/**
 * The state a change by the caller leads to (T3): inside the edit window the
 * person's own change counts at once; outside it, it waits for an approval
 * and needs a reason (trust-based time counts at once). HR's changes count at once and need a reason when they
 * touch someone else's time or a day outside the window.
 */
function stateOf(days: Day[], rec: Recording, who: { self: boolean; hr: boolean }, reason: string | null): 'confirmed' | 'pending' {
  const inside = days.every((d) => inEditWindow(d, today(rec), rec.settings.editDays))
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
      timeZone: f.string({ maxLength: 60, label: 'Device time zone', description: 'Used when HR Core knows no time zone for the location.' }),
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
    const rec = await recordingFor(ctx, person, localDay(now, knownZone(input.timeZone)), input.employment, input.timeZone)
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
    const clocks = ctx.db.collection('clocks')
    const [clock] = await clocks.list({ where: { person }, limit: 1 })
    if (!clock) throw notFound('Running clock')
    const now = Date.now()
    const end = input.end ?? new Date(now).toISOString()
    if (!input.end && now - Date.parse(clock.start) > MAX_ENTRY_HOURS * 3_600_000) {
      throw invalid('The clock ran more than 24 hours: enter when you stopped', ['end: required after 24 hours'])
    }
    const issues = entryIssues({ start: clock.start, end, breakMinutes: input.breakMinutes ?? 0 }, now)
    if (issues.length) throw invalid('The time is not complete', issues)
    const rec = await recordingFor(ctx, person, localDay(clock.start, clock.timeZone), clock.employment, clock.timeZone)
    const workday = await place(ctx, person, { id: 'new', start: clock.start, end }, rec)
    await requireOpen(ctx, person, clock.employment ?? null, [workday])
    const state = stateOf([workday], rec, who, null)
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
    })
    await clocks.delete(clock.id)
    return { id: made.id, workday, state }
  },
)

export const saveEntry = defineAction(
  app,
  {
    title: 'Save time entry',
    api: true,
    description:
      'Adds or changes an entry on the timesheet with start and end (T2) and a break inside it. The person changes their own days within the edit window at once; an older day needs a reason and waits for an approval (T3). HR records or changes anyone’s time with a reason. Overlapping another entry is refused. The entry counts for the workday it starts on, or the one before when it follows within the workday split (T4).',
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
    const rec = await recordingFor(ctx, person, localDay(input.start, existing?.timeZone ?? knownZone(input.timeZone)), input.employment ?? existing?.employment, input.timeZone)
    const workday = await place(ctx, person, { id: existing?.id ?? 'new', start: input.start, end: input.end }, rec)
    await requireOpen(ctx, person, rec.employment?.ref ?? null, existing ? [existing.workday, workday] : [workday])
    const reason = clean(input.reason)
    const state = stateOf(existing ? [existing.workday, workday] : [workday], rec, who, reason)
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
      changedBy: who.self ? null : ctx.user.id,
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
    const zoneToday = localDay(Date.now(), entry.timeZone)
    const settings = settingsOn(await settingsRows(ctx, entry.legalEntity ?? null), entry.legalEntity ?? '', entry.workday)
    const inside = inEditWindow(entry.workday, zoneToday, settings.editDays)
    const reason = clean(input.reason)
    if (!who.hr && !inside) throw forbidden('This day is outside the edit window: ask HR to withdraw the entry')
    if (who.hr && (!who.self || !inside) && !reason) throw invalid('Say why you withdraw this entry', ['reason: required'])
    const done = await rows.update(entry.id, { state: 'withdrawn', reason, changedBy: who.self ? null : ctx.user.id }, { expectedVersion: entry.version })
    return { id: done.id, state: done.state }
  },
)

export const myEmployments = defineAction(
  app,
  {
    description: 'The calling person’s employments running today, each with its legal entity’s name, so the clock asks which one only when there are several.',
    effect: 'read',
    input: {},
    output: { items: f.json({ required: true }) },
  },
  async (_input, ctx) => {
    if (ctx.user.app) return { items: [] }
    const r = reader(ctx)
    const day = localDay(Date.now(), null)
    const [running, entities] = await Promise.all([employmentsOfPerson(r, ctx.user.id, day), legalEntities(r)])
    const name = new Map(entities.map((e) => [e.ref, e.name]))
    return { items: running.map((e) => ({ ref: e.ref, legalEntity: e.legalEntity, name: (e.legalEntity && name.get(e.legalEntity)) || '' })) }
  },
)
