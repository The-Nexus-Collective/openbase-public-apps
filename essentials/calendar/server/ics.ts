import ICAL from 'ical.js'
import type { EventDetail, EventInput, Repeat, Scope } from '../shared/calendar'
import { instantOf, validZone, vtimezone, wallOf, type Wall } from './tz'

/**
 * The app writes events as iCalendar itself: times in the person's zone so a
 * series keeps its wall-clock time, reminders as VALARM, and changes to one
 * occurrence or the following ones as RECURRENCE-ID, EXDATE and UNTIL, the
 * way calendar programs over CalDAV expect them.
 */

export class IcsError extends Error {}

export type Organizer = { address: string; name: string }

type EditInput = EventInput & { conferences?: { url: string; label: string }[] }

const PRODID = '-//OpenBase.one//Kalender//DE'

export function parse(text: string): ICAL.Component {
  let root: ICAL.Component
  try {
    root = new ICAL.Component(ICAL.parse(text))
  } catch {
    throw new IcsError('The stored event is not valid iCalendar')
  }
  for (const tz of root.getAllSubcomponents('vtimezone')) {
    const id = tz.getFirstPropertyValue('tzid')
    if (typeof id === 'string' && id && !ICAL.TimezoneService.has(id)) ICAL.TimezoneService.register(tz)
  }
  return root
}

const events = (root: ICAL.Component) => root.getAllSubcomponents('vevent')
const masterOf = (root: ICAL.Component) => events(root).find((c) => !c.hasProperty('recurrence-id')) ?? null
const str = (c: ICAL.Component, name: string) => {
  const v = c.getFirstPropertyValue(name)
  return typeof v === 'string' ? v : v == null ? '' : String(v)
}

function zoneFor(root: ICAL.Component, timeZone: string): ICAL.Timezone | null {
  if (timeZone === 'UTC' || timeZone === 'Etc/UTC') return null
  if (!validZone(timeZone)) throw new IcsError(`Unknown time zone ${timeZone}`)
  let comp = root.getAllSubcomponents('vtimezone').find((c) => c.getFirstPropertyValue('tzid') === timeZone)
  if (!comp) {
    comp = new ICAL.Component(ICAL.parse(`BEGIN:VCALENDAR\r\n${vtimezone(timeZone)}\r\nEND:VCALENDAR`)).getFirstSubcomponent('vtimezone')!
    const first = root.getFirstSubcomponent('vevent')
    if (first) root.addSubcomponent(comp)
    else root.addSubcomponent(comp)
  }
  const tz = new ICAL.Timezone(comp)
  if (!ICAL.TimezoneService.has(timeZone)) ICAL.TimezoneService.register(tz, timeZone)
  return tz
}

const iso = (t: ICAL.Time) => t.toJSDate().toISOString()
const dateOnly = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s)

function timeAt(instantIso: string, zone: ICAL.Timezone | null): ICAL.Time {
  const d = new Date(instantIso)
  if (Number.isNaN(d.getTime())) throw new IcsError(`Not a time: ${instantIso}`)
  if (!zone) return ICAL.Time.fromJSDate(d, true)
  const w = wallOf(d, zone.tzid)
  return new ICAL.Time({ year: w.year, month: w.month, day: w.day, hour: w.hour, minute: w.minute, second: 0, isDate: false }, zone)
}

function dayAt(date: string): ICAL.Time {
  if (!dateOnly(date)) throw new IcsError(`Not a date: ${date}`)
  return ICAL.Time.fromDateString(date)
}

function setTime(c: ICAL.Component, name: 'dtstart' | 'dtend' | 'recurrence-id' | 'exdate', t: ICAL.Time, add = false): void {
  if (!add) c.removeAllProperties(name)
  const p = new ICAL.Property(name, c)
  if (t.isDate) p.resetType('date')
  p.setValue(t)
  const tzid = t.zone && t.zone !== ICAL.Timezone.utcTimezone && t.zone !== ICAL.Timezone.localTimezone ? t.zone.tzid : null
  if (tzid && !t.isDate) p.setParameter('tzid', tzid)
  c.addProperty(p)
}

function startOf(c: ICAL.Component): ICAL.Time {
  const v = c.getFirstPropertyValue('dtstart')
  if (!(v instanceof ICAL.Time)) throw new IcsError('The event has no start')
  return v
}

function endOf(c: ICAL.Component): ICAL.Time {
  const start = startOf(c)
  const end = c.getFirstPropertyValue('dtend')
  if (end instanceof ICAL.Time) return end
  const t = start.clone()
  const duration = c.getFirstPropertyValue('duration')
  if (duration instanceof ICAL.Duration) t.addDuration(duration)
  else if (start.isDate) t.day += 1
  return t
}

/** The occurrence named by the OS's recurrence id, in the form of the series start. */
function occurrenceTime(master: ICAL.Component, recurrenceId: string): ICAL.Time {
  const start = startOf(master)
  if (start.isDate) return ICAL.Time.fromDateString(recurrenceId.slice(0, 10))
  const utc = ICAL.Time.fromJSDate(new Date(recurrenceId), true)
  const zone = start.zone
  if (zone && zone !== ICAL.Timezone.utcTimezone && zone !== ICAL.Timezone.localTimezone) return utc.convertToZone(zone)
  return utc
}

function sameOccurrence(a: ICAL.Time, recurrenceId: string): boolean {
  if (a.isDate) return a.toString().slice(0, 10) === recurrenceId.slice(0, 10)
  return iso(a) === new Date(recurrenceId).toISOString()
}

function overrideOf(root: ICAL.Component, recurrenceId: string): ICAL.Component | null {
  return events(root).find((c) => {
    const r = c.getFirstPropertyValue('recurrence-id')
    return r instanceof ICAL.Time && sameOccurrence(r, recurrenceId)
  }) ?? null
}

const mailto = (address: string) => `mailto:${address}`
const addressOf = (v: unknown) => (typeof v === 'string' && /^mailto:/i.test(v) ? v.slice(7).trim().toLowerCase() : null)

function param(p: ICAL.Property, name: string): string {
  const v = p.getParameter(name)
  return typeof v === 'string' ? v : Array.isArray(v) ? String(v[0] ?? '') : ''
}

function conferenceNote(list: { url: string; label: string }[]) {
  return list.map((c) => (c.label ? `${c.label}: ${c.url}` : c.url)).join('\n')
}

function descriptionWithout(c: ICAL.Component): string {
  const d = str(c, 'description')
  const list = conferencesOf(c)
  if (!list.length) return d
  const note = conferenceNote(list)
  if (d === note) return ''
  return d.endsWith(`\n\n${note}`) ? d.slice(0, -note.length - 2) : d
}

export function conferencesOf(c: ICAL.Component): { url: string; label: string }[] {
  return c.getAllProperties('conference').flatMap((p) => {
    const url = p.getFirstValue()
    return typeof url === 'string' && url ? [{ url, label: param(p, 'label') }] : []
  })
}

function setText(c: ICAL.Component, name: string, value: string | undefined) {
  c.removeAllProperties(name)
  if (value) c.addPropertyWithValue(name, value)
}

function setConferences(c: ICAL.Component, list: { url: string; label: string }[], description: string) {
  c.removeAllProperties('conference')
  for (const x of list) {
    const p = new ICAL.Property('conference', c)
    p.resetType('uri')
    p.setValue(x.url)
    p.setParameter('feature', /^tel:/i.test(x.url) ? 'PHONE' : 'AUDIO,VIDEO')
    if (x.label) p.setParameter('label', x.label)
    c.addProperty(p)
  }
  setText(c, 'description', [description, conferenceNote(list)].filter(Boolean).join('\n\n'))
}

export function withConferences(text: string, list: { url: string; label: string }[]): string {
  const root = parse(text)
  for (const c of events(root)) setConferences(c, list, descriptionWithout(c))
  return root.toString()
}

function setGuests(c: ICAL.Component, guests: NonNullable<EventInput['guests']>, organizer: Organizer) {
  const before = new Map(c.getAllProperties('attendee').map((p) => [addressOf(p.getFirstValue()), p] as const))
  c.removeAllProperties('attendee')
  c.removeAllProperties('organizer')
  const others = guests.filter((g) => g.address.toLowerCase() !== organizer.address)
  if (!others.length) return
  const o = c.addPropertyWithValue('organizer', mailto(organizer.address))
  if (organizer.name) o.setParameter('cn', organizer.name)
  const self = c.addPropertyWithValue('attendee', mailto(organizer.address))
  if (organizer.name) self.setParameter('cn', organizer.name)
  self.setParameter('role', 'CHAIR')
  self.setParameter('partstat', 'ACCEPTED')
  for (const g of others) {
    const address = g.address.trim().toLowerCase()
    const old = before.get(address)
    const p = c.addPropertyWithValue('attendee', mailto(address))
    const name = g.name?.trim() || (old ? param(old, 'cn') : '')
    if (name) p.setParameter('cn', name)
    const cutype = old ? param(old, 'cutype') : ''
    if (cutype) p.setParameter('cutype', cutype)
    p.setParameter('role', g.optional ? 'OPT-PARTICIPANT' : 'REQ-PARTICIPANT')
    const partstat = old ? param(old, 'partstat') || 'NEEDS-ACTION' : 'NEEDS-ACTION'
    p.setParameter('partstat', partstat)
    if (partstat === 'NEEDS-ACTION') p.setParameter('rsvp', 'TRUE')
  }
}

function setReminders(c: ICAL.Component, minutes: number[], title: string) {
  for (const a of c.getAllSubcomponents('valarm')) c.removeSubcomponent(a)
  for (const m of Array.from(new Set(minutes)).sort((a, b) => a - b)) {
    const alarm = new ICAL.Component('valarm')
    alarm.addPropertyWithValue('action', 'DISPLAY')
    alarm.addPropertyWithValue('description', title || 'Erinnerung')
    alarm.addPropertyWithValue('trigger', ICAL.Duration.fromSeconds(-m * 60))
    c.addSubcomponent(alarm)
  }
}

export function remindersOf(c: ICAL.Component): number[] {
  const out: number[] = []
  for (const a of c.getAllSubcomponents('valarm')) {
    const p = a.getFirstProperty('trigger')
    const v = p?.getFirstValue()
    if (!(v instanceof ICAL.Duration) || param(p!, 'related').toUpperCase() === 'END') continue
    const seconds = v.toSeconds()
    if (seconds <= 0) out.push(Math.round(-seconds / 60))
  }
  return out.sort((a, b) => a - b)
}

function parseRule(rrule: string): ICAL.Recur {
  try {
    const r = ICAL.Recur.fromString(rrule.replace(/^RRULE:/i, ''))
    if (!r.freq) throw new Error('no FREQ')
    return r
  } catch {
    throw new IcsError('Not a valid repetition rule')
  }
}

function setRule(c: ICAL.Component, rrule: string | null) {
  c.removeAllProperties('rrule')
  if (rrule) c.addPropertyWithValue('rrule', parseRule(rrule))
}

function touch(c: ICAL.Component, bump: boolean) {
  const now = ICAL.Time.now()
  c.removeAllProperties('dtstamp')
  c.addPropertyWithValue('dtstamp', now)
  c.removeAllProperties('last-modified')
  c.addPropertyWithValue('last-modified', now)
  if (bump) {
    const seq = Number(c.getFirstPropertyValue('sequence') ?? 0) || 0
    c.removeAllProperties('sequence')
    c.addPropertyWithValue('sequence', seq + 1)
  }
}

function setTimes(root: ICAL.Component, c: ICAL.Component, start: string, end: string, allDay: boolean, timeZone: string) {
  if (allDay) {
    const s = dayAt(start.slice(0, 10))
    let e = dayAt(end.slice(0, 10))
    if (e.compare(s) <= 0) {
      e = s.clone()
      e.day += 1
    }
    setTime(c, 'dtstart', s)
    setTime(c, 'dtend', e)
  } else {
    if (new Date(end).getTime() < new Date(start).getTime()) throw new IcsError('The event ends before it starts')
    const zone = zoneFor(root, timeZone)
    setTime(c, 'dtstart', timeAt(start, zone))
    setTime(c, 'dtend', timeAt(end, zone))
  }
  c.removeAllProperties('duration')
}

const movesTime = (input: EditInput) => input.start !== undefined || input.end !== undefined || input.allDay !== undefined || input.timeZone !== undefined

/** Writes the fields of `input` that are set onto the component. */
function apply(root: ICAL.Component, c: ICAL.Component, input: EditInput, ctx: { timeZone: string; organizer: Organizer; master: boolean; defaults: { start: string; end: string; allDay: boolean } }) {
  if (input.title !== undefined) setText(c, 'summary', input.title.trim())
  if (input.location !== undefined) setText(c, 'location', input.location.trim())
  const conferences = input.conferences ?? conferencesOf(c)
  const description = input.description !== undefined ? input.description : descriptionWithout(c)
  if (input.description !== undefined || input.conferences !== undefined) setConferences(c, conferences, description)
  if (input.transparent !== undefined) setText(c, 'transp', input.transparent ? 'TRANSPARENT' : 'OPAQUE')
  if (movesTime(input)) {
    const allDay = input.allDay ?? ctx.defaults.allDay
    setTimes(root, c, input.start ?? ctx.defaults.start, input.end ?? ctx.defaults.end, allDay, ctx.timeZone)
  }
  if (input.guests !== undefined) setGuests(c, input.guests, ctx.organizer)
  if (ctx.master && input.rrule !== undefined) setRule(c, input.rrule)
  if (input.reminders !== undefined) setReminders(c, input.reminders, str(c, 'summary'))
}

const SCHEDULING = ['start', 'end', 'allDay', 'rrule', 'location', 'title', 'guests', 'description', 'timeZone'] as const

function bumps(input: EditInput): boolean {
  return SCHEDULING.some((k) => input[k] !== undefined) || input.conferences !== undefined
}

export function newEvent(input: EditInput & { start: string; end: string }, ctx: { uid: string; timeZone: string; organizer: Organizer }): string {
  const root = new ICAL.Component(['vcalendar', [], []])
  root.addPropertyWithValue('version', '2.0')
  root.addPropertyWithValue('prodid', PRODID)
  root.addPropertyWithValue('calscale', 'GREGORIAN')
  const c = new ICAL.Component('vevent')
  c.addPropertyWithValue('uid', ctx.uid)
  c.addPropertyWithValue('created', ICAL.Time.now())
  root.addSubcomponent(c)
  apply(root, c, { ...input, title: input.title ?? '', reminders: input.reminders ?? [] }, { ...ctx, master: true, defaults: { start: input.start, end: input.end, allDay: input.allDay ?? false } })
  if (input.conferences === undefined && input.description) setConferences(c, [], input.description)
  touch(c, false)
  return root.toString()
}

function shiftWall(t: ICAL.Time, deltaMs: number, zone: ICAL.Timezone | null): ICAL.Time {
  if (t.isDate) {
    const n = t.clone()
    n.day += Math.round(deltaMs / 86_400_000)
    return n
  }
  const w: Wall = { year: t.year, month: t.month, day: t.day, hour: t.hour, minute: t.minute, second: t.second }
  const shifted = new Date(Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) + deltaMs)
  if (!zone) return ICAL.Time.fromJSDate(shifted, true)
  return new ICAL.Time({ year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate(), hour: shifted.getUTCHours(), minute: shifted.getUTCMinutes(), second: 0, isDate: false }, zone)
}

const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']

/** The clock time of an instant in the zone, as milliseconds to compare with others. */
function wallClock(instant: string, zone: ICAL.Timezone | null): number {
  if (!zone) return new Date(instant).getTime()
  const w = wallOf(new Date(instant), zone.tzid)
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute)
}

function zoneOf(t: ICAL.Time): ICAL.Timezone | null {
  return t.zone && t.zone !== ICAL.Timezone.utcTimezone && t.zone !== ICAL.Timezone.localTimezone ? t.zone : null
}

/** Moves the whole series by the change the person made to one occurrence. */
function shiftSeries(root: ICAL.Component, master: ICAL.Component, occurrence: { start: string; end: string; allDay: boolean }, input: EditInput, timeZone: string) {
  const start = startOf(master)
  const allDay = input.allDay ?? occurrence.allDay
  const newStart = input.start ?? occurrence.start
  const newEnd = input.end ?? occurrence.end
  if (allDay !== start.isDate) {
    for (const o of events(root).filter((c) => c !== master)) root.removeSubcomponent(o)
    master.removeAllProperties('exdate')
    const seriesDay = allDay ? iso(start).slice(0, 10) : null
    if (allDay) {
      const length = Math.max(1, Math.round((new Date(newEnd).getTime() - new Date(newStart).getTime()) / 86_400_000))
      const s = dayAt(seriesDay!)
      const e = s.clone()
      e.day += length
      setTime(master, 'dtstart', s)
      setTime(master, 'dtend', e)
    } else {
      const zone = zoneFor(root, timeZone)
      const wall = zone ? wallOf(new Date(newStart), zone.tzid) : null
      const day = start.toString().slice(0, 10).split('-').map(Number)
      const s = zone && wall ? new ICAL.Time({ year: day[0]!, month: day[1]!, day: day[2]!, hour: wall.hour, minute: wall.minute, second: 0, isDate: false }, zone) : timeAt(newStart, null)
      const e = ICAL.Time.fromJSDate(new Date(s.toJSDate().getTime() + (new Date(newEnd).getTime() - new Date(newStart).getTime())), true)
      setTime(master, 'dtstart', s)
      setTime(master, 'dtend', zone ? e.convertToZone(zone) : e)
    }
    master.removeAllProperties('duration')
    return
  }
  // The zone sent with every save is the device's; only `input.timeZone` is one the person chose.
  const before = zoneOf(start)
  const zone = !allDay && input.timeZone ? zoneFor(root, input.timeZone) : before
  const rezoned = zone?.tzid !== before?.tzid
  const delta = allDay ? Math.round((Date.parse(newStart.slice(0, 10)) - Date.parse(occurrence.start.slice(0, 10))) / 86_400_000) * 86_400_000 : wallClock(newStart, zone) - wallClock(occurrence.start, before)
  const length = allDay ? Math.max(1, Math.round((Date.parse(newEnd.slice(0, 10)) - Date.parse(newStart.slice(0, 10)) ) / 86_400_000)) : new Date(newEnd).getTime() - new Date(newStart).getTime()
  const s = shiftWall(start, delta, zone)
  setTime(master, 'dtstart', s)
  if (allDay) {
    const e = s.clone()
    e.day += length
    setTime(master, 'dtend', e)
  } else {
    const e = ICAL.Time.fromJSDate(new Date(s.toJSDate().getTime() + length), true)
    setTime(master, 'dtend', zone ? e.convertToZone(zone) : e)
  }
  master.removeAllProperties('duration')
  if (delta !== 0 || rezoned) {
    const exdates = master.getAllProperties('exdate').flatMap((p) => p.getValues().filter((v): v is ICAL.Time => v instanceof ICAL.Time))
    master.removeAllProperties('exdate')
    for (const x of exdates) setTime(master, 'exdate', rezoned && !x.isDate ? shiftWall(x.convertToZone(before ?? ICAL.Timezone.utcTimezone), delta, zone) : shiftWall(x, delta, zoneOf(x)), true)
    for (const o of events(root).filter((c) => c !== master)) root.removeSubcomponent(o)
    const rule = master.getFirstPropertyValue('rrule')
    if (input.rrule === undefined && rule instanceof ICAL.Recur && rule.freq === 'WEEKLY') {
      const days = rule.parts.BYDAY as string[] | undefined
      const from = DAY_CODES[start.dayOfWeek() - 1]
      const after = DAY_CODES[s.dayOfWeek() - 1]
      if (days?.length === 1 && days[0] === from && from !== after) {
        rule.parts.BYDAY = [after!]
        master.removeAllProperties('rrule')
        master.addPropertyWithValue('rrule', rule)
      }
    }
  }
}

function cloneForOccurrence(master: ICAL.Component, at: ICAL.Time, occurrence: { start: string; end: string; allDay: boolean }): ICAL.Component {
  const c = new ICAL.Component(ICAL.parse(master.toString()) as unknown as [string, unknown[], unknown[]])
  for (const n of ['rrule', 'rdate', 'exdate']) c.removeAllProperties(n)
  setTime(c, 'recurrence-id', at)
  const length = new Date(occurrence.end).getTime() - new Date(occurrence.start).getTime()
  const s = at.clone()
  setTime(c, 'dtstart', s)
  if (s.isDate) {
    const e = s.clone()
    e.day += Math.max(1, Math.round(length / 86_400_000))
    setTime(c, 'dtend', e)
  } else {
    const e = ICAL.Time.fromJSDate(new Date(s.toJSDate().getTime() + length), true)
    const zone = zoneOf(s)
    setTime(c, 'dtend', zone ? e.convertToZone(zone) : e)
  }
  c.removeAllProperties('duration')
  return c
}

function untilBefore(master: ICAL.Component, at: ICAL.Time): ICAL.Recur | null {
  const rule = master.getFirstPropertyValue('rrule')
  if (!(rule instanceof ICAL.Recur)) return null
  const r = rule.clone()
  if (at.isDate) {
    const u = at.clone()
    u.day -= 1
    r.until = u
  } else {
    r.until = ICAL.Time.fromJSDate(new Date(at.toJSDate().getTime() - 1000), true)
  }
  r.count = null
  return r
}

function isFirst(master: ICAL.Component, recurrenceId: string): boolean {
  return sameOccurrence(startOf(master), recurrenceId)
}

function occurrencesBefore(master: ICAL.Component, at: ICAL.Time): number {
  const ev = new ICAL.Event(master)
  const it = ev.iterator()
  let n = 0
  for (let next = it.next(); next && next.compare(at) < 0 && n < 5000; next = it.next()) n++
  return n
}

export type EditResult = { ics: string; split?: { uid: string; ics: string } }

export function editEvent(
  text: string,
  input: EditInput,
  ctx: { scope: Scope; recurrenceId: string | null; occurrence: { start: string; end: string; allDay: boolean }; timeZone: string; organizer: Organizer; newUid: () => string },
): EditResult {
  const root = parse(text)
  const master = masterOf(root)
  const recurring = Boolean(master?.hasProperty('rrule') || master?.hasProperty('rdate'))
  const bump = bumps(input)
  if (!master || !recurring || !ctx.recurrenceId || ctx.scope === 'all' || (ctx.scope === 'following' && isFirst(master, ctx.recurrenceId))) {
    const target = master ?? (ctx.recurrenceId ? overrideOf(root, ctx.recurrenceId) : events(root)[0]) ?? events(root)[0]
    if (!target) throw new IcsError('The event holds nothing to change')
    if (master && recurring && ctx.recurrenceId && movesTime(input)) {
      shiftSeries(root, master, ctx.occurrence, input, ctx.timeZone)
      apply(root, master, { ...input, start: undefined, end: undefined, allDay: undefined, timeZone: undefined }, { ...ctx, master: true, defaults: ctx.occurrence })
    } else {
      apply(root, target, input, { ...ctx, master: target === master, defaults: ctx.occurrence })
    }
    if (input.guests !== undefined || input.title !== undefined) {
      for (const o of events(root).filter((c) => c !== target)) {
        if (input.guests !== undefined) setGuests(o, input.guests, ctx.organizer)
        if (input.title !== undefined) setText(o, 'summary', input.title.trim())
      }
    }
    touch(target, bump)
    return { ics: root.toString() }
  }
  const at = occurrenceTime(master, ctx.recurrenceId)
  if (ctx.scope === 'one') {
    let o = overrideOf(root, ctx.recurrenceId)
    if (!o) {
      o = cloneForOccurrence(master, at, ctx.occurrence)
      root.addSubcomponent(o)
    }
    apply(root, o, { ...input, rrule: undefined }, { ...ctx, master: false, defaults: ctx.occurrence })
    touch(o, bump)
    touch(master, false)
    return { ics: root.toString() }
  }
  const rule = master.getFirstPropertyValue('rrule') as ICAL.Recur
  const before = rule.count ? occurrencesBefore(master, at) : 0
  const next = cloneForOccurrence(master, at, ctx.occurrence)
  next.removeAllProperties('recurrence-id')
  const uid = ctx.newUid()
  next.removeAllProperties('uid')
  next.addPropertyWithValue('uid', uid)
  next.removeAllProperties('sequence')
  const continued = rule.clone()
  if (rule.count) continued.count = Math.max(1, rule.count - before)
  next.addPropertyWithValue('rrule', continued)
  apply(root, next, input, { ...ctx, master: true, defaults: ctx.occurrence })
  touch(next, false)
  const splitRoot = new ICAL.Component(['vcalendar', [], []])
  splitRoot.addPropertyWithValue('version', '2.0')
  splitRoot.addPropertyWithValue('prodid', PRODID)
  for (const tz of root.getAllSubcomponents('vtimezone')) splitRoot.addSubcomponent(new ICAL.Component(ICAL.parse(tz.toString()) as unknown as [string, unknown[], unknown[]]))
  splitRoot.addSubcomponent(next)
  const until = untilBefore(master, at)!
  master.removeAllProperties('rrule')
  master.addPropertyWithValue('rrule', until)
  for (const o of events(root).filter((c) => c !== master)) {
    const r = o.getFirstPropertyValue('recurrence-id')
    if (r instanceof ICAL.Time && r.compare(at) >= 0) root.removeSubcomponent(o)
  }
  touch(master, true)
  return { ics: root.toString(), split: { uid, ics: splitRoot.toString() } }
}

/** Removes one occurrence or the ones from it on; null when nothing of the series would remain. */
export function removeOccurrences(text: string, recurrenceId: string, scope: 'one' | 'following'): string | null {
  const root = parse(text)
  const master = masterOf(root)
  if (!master) {
    const o = overrideOf(root, recurrenceId)
    if (o) root.removeSubcomponent(o)
    return events(root).length ? root.toString() : null
  }
  if (scope === 'following' && isFirst(master, recurrenceId)) return null
  const at = occurrenceTime(master, recurrenceId)
  if (scope === 'one') {
    const o = overrideOf(root, recurrenceId)
    if (o) root.removeSubcomponent(o)
    setTime(master, 'exdate', at, true)
    const ev = new ICAL.Event(master, { exceptions: events(root).filter((c) => c !== master) })
    const first = ev.iterator().next()
    if (!first) return null
  } else {
    const until = untilBefore(master, at)
    if (!until) return null
    master.removeAllProperties('rrule')
    master.addPropertyWithValue('rrule', until)
    for (const o of events(root).filter((c) => c !== master)) {
      const r = o.getFirstPropertyValue('recurrence-id')
      if (r instanceof ICAL.Time && r.compare(at) >= 0) root.removeSubcomponent(o)
    }
  }
  touch(master, true)
  return root.toString()
}

/** Only the person's own reminders change, e.g. on an invitation they did not organize. */
export function setOwnReminders(text: string, minutes: number[]): string {
  const root = parse(text)
  for (const c of events(root)) setReminders(c, minutes, str(c, 'summary'))
  return root.toString()
}

export function repeatOf(rule: ICAL.Recur | null): Repeat | null {
  if (!rule || !rule.freq) return null
  const freq = rule.freq as Repeat['freq']
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return null
  const raw = ((rule.parts.BYDAY as string[] | undefined) ?? []).map(String)
  let setpos: number | null = null
  let byDay = raw
  const pos = rule.parts.BYSETPOS as number[] | undefined
  if (freq === 'MONTHLY' && raw.length === 1) {
    const m = /^([+-]?\d+)?([A-Z]{2})$/.exec(raw[0]!)
    if (m) {
      setpos = m[1] ? Number(m[1]) : pos?.[0] ?? null
      byDay = [m[2]!]
    }
  }
  return {
    freq,
    interval: rule.interval || 1,
    byDay,
    setpos,
    until: rule.until ? (rule.until.isDate ? rule.until.toString().slice(0, 10) : iso(rule.until)) : null,
    count: rule.count ?? null,
  }
}

export function detailOf(text: string, base: { calendar: string; uid: string; etag: string; recurring: boolean; organizer: string | null; sequence: number }): EventDetail {
  const root = parse(text)
  const master = masterOf(root) ?? events(root)[0]
  if (!master) throw new IcsError('The event holds nothing')
  const rule = master.getFirstPropertyValue('rrule')
  const start = startOf(master)
  const organizer = master.getFirstProperty('organizer')
  return {
    ...base,
    repeat: repeatOf(rule instanceof ICAL.Recur ? rule : null),
    rrule: rule instanceof ICAL.Recur ? rule.toString() : null,
    reminders: remindersOf(master),
    seriesStart: start.isDate ? start.toString().slice(0, 10) : iso(start),
    seriesEnd: (() => {
      const e = endOf(master)
      return e.isDate ? e.toString().slice(0, 10) : iso(e)
    })(),
    timeZone: zoneOf(start)?.tzid ?? null,
    organizerName: organizer ? param(organizer, 'cn') : '',
  }
}

/** Next start of the event after `after`, for reminders of a series. */
export function nextStart(text: string, after: Date, recurrenceId?: string | null): { start: string; recurrenceId: string | null; title: string } | null {
  const root = parse(text)
  const master = masterOf(root)
  if (!master) {
    const o = recurrenceId ? overrideOf(root, recurrenceId) : events(root)[0]
    if (!o) return null
    const s = startOf(o)
    return s.toJSDate() > after ? { start: iso(s), recurrenceId: recurrenceId ?? null, title: str(o, 'summary') } : null
  }
  const ev = new ICAL.Event(master, { exceptions: events(root).filter((c) => c !== master) })
  if (!ev.isRecurring()) {
    const s = startOf(master)
    return s.toJSDate() > after ? { start: iso(s), recurrenceId: null, title: str(master, 'summary') } : null
  }
  const it = ev.iterator()
  for (let i = 0, n = it.next(); n && i < 2000; i++, n = it.next()) {
    const d = ev.getOccurrenceDetails(n)
    if (str(d.item.component, 'status').toUpperCase() === 'CANCELLED') continue
    if (d.startDate.toJSDate() > after) return { start: iso(d.startDate), recurrenceId: iso(d.recurrenceId), title: str(d.item.component, 'summary') }
  }
  return null
}

export function isAllDayText(text: string): boolean {
  const root = parse(text)
  const m = masterOf(root) ?? events(root)[0]
  return m ? startOf(m).isDate : false
}

export { instantOf }
