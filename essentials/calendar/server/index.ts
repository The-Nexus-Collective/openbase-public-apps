import { createWorker, defineAction, defineTrigger, OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import { f, type AppDefinition, type Language } from '@openbase/app-sdk'
import app from '../openbase.app'
import {
  MAX_REMINDER_MINUTES,
  isOwnVideo,
  MEET_LABEL,
  occurrenceKey,
  VIDEO_LABEL,
  type Busy,
  type CalendarSummary,
  type Conference,
  type EventDetail,
  type EventInput,
  type EventsPage,
  type Guest,
  type Occurrence,
  type PartStat,
  type Scope,
  type Suggestion,
} from '../shared/calendar'
import { conferencesOf, detailOf, editEvent, IcsError, newEvent, nextStart, parse, remindersOf, removeOccurrences, setOwnReminders, withConferences, type Organizer } from './ics'
import { validZone } from './tz'

type Ctx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>
type RawCalendar = Awaited<ReturnType<Ctx['calendars']['calendars']>>[number]
type RawEvent = Awaited<ReturnType<Ctx['calendars']['events']>>[number]

const REMINDER_TRIGGER = 'reminder'
const ADMIT_TRIGGER = 'admit'
const DAY = 86_400_000
const GUEST_LINK_DAYS = 90

function fail(err: unknown): never {
  if (err instanceof IcsError) throw new OpenBaseError(400, 'invalid', err.message)
  throw err
}

function text(value: unknown, max: number, what: string): string | undefined {
  if (value == null) return undefined
  if (typeof value !== 'string' || value.length > max) throw new OpenBaseError(400, 'invalid', `${what} must be a text of at most ${max} characters`)
  return value
}

const ADDRESS = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/

function timeOrDate(value: unknown, allDay: boolean, what: string): string {
  if (typeof value !== 'string') throw new OpenBaseError(400, 'invalid', `${what} is missing`)
  if (allDay) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(value)) throw new OpenBaseError(400, 'invalid', `${what} must be a date`)
    return value.slice(0, 10)
  }
  const d = new Date(value)
  if (Number.isNaN(d.getTime()) || !/T/.test(value)) throw new OpenBaseError(400, 'invalid', `${what} must be a time with date`)
  return d.toISOString()
}

/** Checks the event fields the screens send; unknown keys are refused. */
function eventInput(raw: unknown, isNew: boolean): EventInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new OpenBaseError(400, 'invalid', 'event must be an object')
  const r = raw as Record<string, unknown>
  const known = new Set(['title', 'start', 'end', 'allDay', 'location', 'description', 'transparent', 'guests', 'rrule', 'reminders', 'video', 'timeZone'])
  const extra = Object.keys(r).filter((k) => !known.has(k))
  if (extra.length) throw new OpenBaseError(400, 'invalid', `Unknown event fields: ${extra.join(', ')}`)
  const out: EventInput = {}
  if (r.title !== undefined) out.title = text(r.title, 1000, 'title') ?? ''
  if (r.timeZone !== undefined) out.timeZone = timeZoneOf(r.timeZone)
  if (r.location !== undefined) out.location = text(r.location, 1000, 'location') ?? ''
  if (r.description !== undefined) out.description = text(r.description, 20_000, 'description') ?? ''
  for (const k of ['allDay', 'transparent', 'video'] as const) {
    if (r[k] === undefined) continue
    if (typeof r[k] !== 'boolean') throw new OpenBaseError(400, 'invalid', `${k} must be true or false`)
    out[k] = r[k] as boolean
  }
  const allDay = out.allDay ?? false
  if (r.start !== undefined) out.start = timeOrDate(r.start, allDay, 'start')
  if (r.end !== undefined) out.end = timeOrDate(r.end, allDay, 'end')
  if (isNew && (!out.start || !out.end)) throw new OpenBaseError(400, 'invalid', 'A new event needs start and end')
  if (out.start && out.end && out.end < out.start) throw new OpenBaseError(400, 'invalid', 'The event ends before it starts')
  if (r.rrule !== undefined) {
    if (r.rrule !== null && (typeof r.rrule !== 'string' || r.rrule.length > 300 || !/^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;[A-Z]+=[A-Z0-9,+\-:TZ]+)*$/.test(r.rrule.replace(/^RRULE:/i, ''))))
      throw new OpenBaseError(400, 'invalid', 'rrule must be an iCalendar rule such as FREQ=WEEKLY;BYDAY=MO')
    out.rrule = (r.rrule as string | null)?.replace(/^RRULE:/i, '') ?? null
  }
  if (r.reminders !== undefined) {
    const list = r.reminders
    if (!Array.isArray(list) || list.length > 5 || list.some((m) => !Number.isInteger(m) || m < 0 || m > MAX_REMINDER_MINUTES))
      throw new OpenBaseError(400, 'invalid', `reminders must be up to 5 whole minute counts from 0 to ${MAX_REMINDER_MINUTES}`)
    out.reminders = list as number[]
  }
  if (r.guests !== undefined) {
    const list = r.guests
    if (!Array.isArray(list) || list.length > 200) throw new OpenBaseError(400, 'invalid', 'guests must be a list of at most 200')
    const seen = new Set<string>()
    out.guests = []
    for (const g of list) {
      const address = typeof g === 'object' && g && typeof (g as { address?: unknown }).address === 'string' ? (g as { address: string }).address.trim().toLowerCase() : ''
      if (!ADDRESS.test(address) || address.length > 320) throw new OpenBaseError(400, 'invalid', `Not a mail address: ${address || String((g as { address?: unknown })?.address ?? g)}`)
      if (seen.has(address)) continue
      seen.add(address)
      const name = text((g as { name?: unknown }).name, 200, 'guest name')
      out.guests.push({ address, ...(name ? { name } : {}), ...((g as { optional?: unknown }).optional === true ? { optional: true } : {}) })
    }
  }
  return out
}

function timeZoneOf(value: unknown): string {
  const tz = typeof value === 'string' && value ? value : 'UTC'
  if (!validZone(tz)) throw new OpenBaseError(400, 'invalid', `Unknown time zone ${tz}`)
  return tz
}

async function loadCalendars(ctx: Ctx): Promise<CalendarSummary[]> {
  const raw = await ctx.calendars.calendars()
  const defaults = raw.filter((c) => c.isDefault)
  const ownAccount = defaults.length === 1 ? defaults[0]!.account : (raw[0]?.account ?? null)
  return raw
    .map((c: RawCalendar) => ({
      id: c.id,
      name: c.name,
      account: c.account,
      accountName: c.accountName,
      color: c.color,
      description: c.description,
      isDefault: c.isDefault,
      addresses: c.addresses,
      canSend: c.canSend,
      own: c.account === ownAccount,
      readOnly: c.readOnly,
      subscription: c.subscription ? { refreshedAt: c.subscription.refreshedAt, error: c.subscription.error } : null,
    }))
    .sort((a, b) => Number(b.own) - Number(a.own) || Number(b.isDefault) - Number(a.isDefault) || a.accountName.localeCompare(b.accountName) || a.name.localeCompare(b.name))
}

async function calendarOf(ctx: Ctx, id: string): Promise<CalendarSummary> {
  const c = (await loadCalendars(ctx)).find((x) => x.id === id)
  if (!c) throw new OpenBaseError(404, 'not_found', 'No such calendar')
  return c
}

function organizerOf(calendar: CalendarSummary): Organizer {
  const address = calendar.addresses[0]
  if (!address) throw new OpenBaseError(403, 'forbidden', 'This calendar has no address to invite from')
  return { address, name: calendar.accountName }
}

function guestsOf(e: RawEvent, mine: string[]): Guest[] {
  return e.attendees
    .filter((a) => a.address !== e.organizer && !(mine.includes(a.address) && !e.organizer))
    .map((a) => ({ address: a.address, name: a.name, partstat: (['ACCEPTED', 'DECLINED', 'TENTATIVE'].includes(a.partstat) ? a.partstat : 'NEEDS-ACTION') as PartStat, optional: a.role === 'OPT-PARTICIPANT', room: a.cutype === 'ROOM' || a.cutype === 'RESOURCE' }))
}

function toOccurrence(e: RawEvent, calendar: CalendarSummary | undefined, calls: Map<string, string>): Occurrence {
  const mine = calendar?.addresses ?? []
  const editable = !calendar?.readOnly && (!e.organizer || mine.includes(e.organizer))
  const me = editable || calendar?.readOnly ? null : e.attendees.find((a) => mine.includes(a.address))
  return {
    key: occurrenceKey(e.calendar, e.uid, e.recurrenceId),
    calendar: e.calendar,
    uid: e.uid,
    etag: e.etag,
    recurrenceId: e.recurrenceId,
    start: e.start,
    end: e.end,
    allDay: e.allDay,
    title: e.summary,
    location: e.location,
    description: e.description,
    cancelled: e.status === 'CANCELLED',
    transparent: e.transparent,
    recurring: e.recurring,
    organizer: e.organizer,
    editable,
    response: me ? ((['ACCEPTED', 'DECLINED', 'TENTATIVE'].includes(me.partstat) ? me.partstat : 'NEEDS-ACTION') as PartStat) : null,
    guests: guestsOf(e, mine),
    conferences: e.conferences,
    call: hasOwnRoom(e) ? (calls.get(e.uid) ?? null) : null,
  }
}

/** Whether the event still carries a room of this app: once its video comes from the meetings app, an earlier room of the event is no longer where it meets. */
const hasOwnRoom = (e: RawEvent) => e.conferences.some((c) => c.label === VIDEO_LABEL)

async function callsFor(ctx: Ctx, uids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const unique = Array.from(new Set(uids)).slice(0, 100)
  const parts = Array.from({ length: Math.ceil(unique.length / 50) }, (_, i) => unique.slice(i * 50, i * 50 + 50))
  const found = await Promise.all(parts.map((part) => ctx.db.collection('calls').list({ where: { uid: { in: part } }, limit: 1000 }).catch(() => [])))
  for (const r of found.flat()) if (!out.has(r.uid as string)) out.set(r.uid as string, r.id)
  return out
}

const overview = defineAction(
  app,
  { description: "The person's calendars (own and those of shared accounts) with the addresses invitations reach them at", effect: 'read', input: {} },
  async (_input, ctx) => ({ calendars: await loadCalendars(ctx) }),
)

const events = defineAction(
  app,
  {
    description: 'Events of all the person’s calendars between two times, each occurrence of a series on its own, with public holidays of the workspace',
    effect: 'read',
    input: {
      from: f.datetime({ required: true, description: 'Start of the range (ISO time)' }),
      to: f.datetime({ required: true, description: 'End of the range (ISO time), at most 366 days after from' }),
      calendar: f.string({ maxLength: 200, description: 'Only this calendar' }),
    },
  },
  async (input, ctx): Promise<EventsPage> => {
    const from = new Date(input.from).toISOString()
    const to = new Date(input.to).toISOString()
    if (!(to > from)) throw new OpenBaseError(400, 'invalid', 'to lies before from')
    const years = new Set<number>()
    for (let y = new Date(from).getUTCFullYear(); y <= new Date(to).getUTCFullYear(); y++) years.add(y)
    const [calendars, raw, yearly] = await Promise.all([
      loadCalendars(ctx),
      ctx.calendars.events({ from, to, limit: 1000, ...(input.calendar ? { calendar: input.calendar } : {}) }),
      Promise.all([...years].map((y) => ctx.calendar.holidays(y).catch(() => []))),
    ])
    const byId = new Map(calendars.map((c) => [c.id, c]))
    const calls = await callsFor(ctx, raw.filter(hasOwnRoom).map((e) => e.uid))
    const items = raw.map((e) => toOccurrence(e, byId.get(e.calendar), calls))
    const holidays = yearly.flat().filter((h) => h.date >= from.slice(0, 10) && h.date < to.slice(0, 10))
    return { items, holidays: holidays.map((h) => ({ date: h.date, name: h.name })), from, to }
  },
)

async function stored(ctx: Ctx, calendar: string, uid: string) {
  return ctx.calendars.event(calendar, uid)
}

const event = defineAction(
  app,
  { description: 'One event with its repetition rule and the person’s reminders', effect: 'read', input: { calendar: f.string({ required: true, maxLength: 200 }), uid: f.string({ required: true, maxLength: 300 }) } },
  async (input, ctx): Promise<EventDetail> => {
    const s = await stored(ctx, input.calendar, input.uid)
    try {
      return detailOf(s.ics, { calendar: s.calendar, uid: s.uid, etag: s.etag, recurring: s.recurring, organizer: s.organizer, sequence: s.sequence })
    } catch (err) {
      fail(err)
    }
  },
)

/* ---------- Video meetings ---------- */

/** The event's video meeting: from the app keeping meeting@1 (such as Meet) when the workspace has one, so it opens there, else a room of this app. */
async function videoFor(ctx: Ctx, data: { title: string; calendar: string; uid: string; start: string; end: string; repeats: boolean }): Promise<Conference[]> {
  const x = TEXT[(await ctx.people.get(ctx.user.id).catch(() => null))?.locale ?? 'en']
  const title = data.title || x.event
  const timed = /T/.test(data.start) && /T/.test(data.end) ? { start: data.start, end: data.end } : {}
  const key = ctx.idempotencyKey ? { idempotencyKey: `${ctx.idempotencyKey}:meet:${data.uid}`.replace(/[^\w:./-]/g, '_').slice(0, 200) } : undefined
  const made = await ctx.formats.call('meeting@1', 'schedule', { title: title.slice(0, 200), ...timed, calendar: data.calendar, event: data.uid }, key)
  if (made.status === 'ok') {
    const { joinUrl, guestUrl } = made.result
    return [{ url: joinUrl, label: MEET_LABEL }, ...(guestUrl && guestUrl !== joinUrl ? [{ url: guestUrl, label: x.guestLink }] : [])]
  }
  const existing = (await ctx.db.collection('calls').list({ where: { uid: data.uid }, limit: 1 }))[0]
  const record = existing ?? (await ctx.db.collection('calls').insert({ title, calendar: data.calendar, uid: data.uid, start: data.start, end: data.end, organizer: ctx.user.id }))
  if (!existing) await ctx.meetings.configure({ collection: 'calls', record: record.id, moderators: [ctx.user.id], guests: true, lobby: false })
  // start and end are the first occurrence's: a series' guest link lives as long as a link may, not one day past its first meeting.
  const end = data.repeats ? Infinity : Math.max(new Date(data.end).getTime() + DAY, Date.now() + DAY)
  const expiresAt = new Date(Math.min(end, Date.now() + GUEST_LINK_DAYS * DAY - 60_000)).toISOString()
  const invite = await ctx.meetings.invite({ collection: 'calls', record: record.id, label: title.slice(0, 100), expiresAt })
  return [{ url: invite.url, label: VIDEO_LABEL }]
}

/** Ends the event's video meeting in the meetings app, or revokes the guest links of this app's own room. */
async function dropVideo(ctx: Ctx, calendar: string, uid: string, conferences: Conference[]) {
  if (conferences.some((c) => c.label === MEET_LABEL)) {
    const { items } = await ctx.formats.list('meeting@1', { where: { calendar, event: uid }, limit: 5 }).catch(() => ({ items: [] }))
    await Promise.all(items.map((m) => ctx.formats.call('meeting@1', 'cancel', { meeting: m.ref }).catch(() => undefined)))
  }
  if (!conferences.some((c) => c.label === VIDEO_LABEL)) return
  const record = (await ctx.db.collection('calls').list({ where: { uid }, limit: 1 }))[0]
  if (!record) return
  const invites = await ctx.meetings.invites({ collection: 'calls', record: record.id }).catch(() => [])
  for (const i of invites) if (!i.revokedAt) await ctx.meetings.revoke({ collection: 'calls', record: record.id, invite: i.id }).catch(() => undefined)
}

/* ---------- Reminders ---------- */

const reminderKey = (calendar: string, uid: string, minutes: number) => `r:${calendar}:${uid}:${minutes}`.slice(0, 200)

async function prefsRecord(ctx: Ctx) {
  const c = ctx.db.collection('prefs')
  const found = (await c.list({ where: { person: ctx.user.id }, limit: 1 }))[0]
  return found ?? (await c.insert({ person: ctx.user.id }))
}

async function scheduleReminders(ctx: Ctx, calendar: string, uid: string, ics: string, before: number[]) {
  let minutes: number[] = []
  try {
    const root = parse(ics)
    const master = root.getAllSubcomponents('vevent').find((c) => !c.hasProperty('recurrence-id')) ?? root.getFirstSubcomponent('vevent')
    minutes = master ? remindersOf(master) : []
  } catch {
    minutes = []
  }
  for (const m of before.filter((x) => !minutes.includes(x))) await ctx.timers.cancel({ trigger: REMINDER_TRIGGER, key: reminderKey(calendar, uid, m) }).catch(() => undefined)
  if (!minutes.length) return
  const now = new Date()
  for (const m of minutes) {
    const next = nextStart(ics, new Date(now.getTime() + m * 60_000))
    if (!next) continue
    await ctx.timers.set({ trigger: REMINDER_TRIGGER, key: reminderKey(calendar, uid, m), at: new Date(new Date(next.start).getTime() - m * 60_000), data: { calendar, uid, minutes: m, start: next.start } })
  }
}

const TEXT: Record<Language, { event: string; now: string; minutes: string; tomorrow: string; days: string; hour: string; hours: string; at: string; guestLink: string }> = {
  en: { event: 'Event', now: 'Now', minutes: 'In {n} minutes', tomorrow: 'Tomorrow', days: 'In {n} days', hour: 'In an hour', hours: 'In {n} hours', at: 'At {time} UTC', guestLink: 'Guest link' },
  de: { event: 'Termin', now: 'Jetzt', minutes: 'In {n} Minuten', tomorrow: 'Morgen', days: 'In {n} Tagen', hour: 'In einer Stunde', hours: 'In {n} Stunden', at: 'Um {time} UTC', guestLink: 'Gäste-Link' },
  pl: { event: 'Wydarzenie', now: 'Teraz', minutes: 'Za {n} min', tomorrow: 'Jutro', days: 'Za {n} dni', hour: 'Za godzinę', hours: 'Za {n} godz.', at: 'O {time} UTC', guestLink: 'Link dla gości' },
  nb: { event: 'Avtale', now: 'Nå', minutes: 'Om {n} minutter', tomorrow: 'I morgen', days: 'Om {n} dager', hour: 'Om en time', hours: 'Om {n} timer', at: 'Kl. {time} UTC', guestLink: 'Gjestelenke' },
}

function reminderBody(minutes: number, start: string, language: Language): string {
  const x = TEXT[language]
  if (minutes === 0) return x.now
  if (minutes < 60) return x.minutes.replace('{n}', String(minutes))
  if (minutes % 1440 === 0) return minutes === 1440 ? x.tomorrow : x.days.replace('{n}', String(minutes / 1440))
  if (minutes % 60 === 0) return minutes === 60 ? x.hour : x.hours.replace('{n}', String(minutes / 60))
  return x.at.replace('{time}', new Date(start).toISOString().slice(11, 16))
}

const reminder = defineTrigger(app, { on: { timer: true }, as: 'actor', description: 'Tells the person about an event shortly before it starts and sets the next reminder of a series' }, async (e, ctx) => {
  if (e.kind !== 'timer') return
  const data = (e as { data?: unknown }).data as { calendar?: string; uid?: string; minutes?: number; start?: string } | undefined
  if (!data?.calendar || !data.uid || typeof data.minutes !== 'number' || !data.start) return
  let s: Awaited<ReturnType<typeof stored>>
  try {
    s = await stored(ctx as unknown as Ctx, data.calendar, data.uid)
  } catch {
    return
  }
  const root = parse(s.ics)
  const master = root.getAllSubcomponents('vevent').find((c) => !c.hasProperty('recurrence-id')) ?? root.getFirstSubcomponent('vevent')
  if (!master || !remindersOf(master).includes(data.minutes)) return
  const due = nextStart(s.ics, new Date(new Date(data.start).getTime() - 1000))
  if (due && due.start === data.start) {
    const prefs = await prefsRecord(ctx as unknown as Ctx)
    const minutes = data.minutes
    const text = (language: Language) => ({ title: due.title || TEXT[language].event, body: reminderBody(minutes, due.start, language) })
    await ctx.notify({
      to: [ctx.user.id],
      record: { collection: 'prefs', id: prefs.id },
      ...text('en'),
      translations: { de: text('de'), pl: text('pl'), nb: text('nb') },
      path: `/e/${encodeURIComponent(data.calendar)}/${encodeURIComponent(data.uid)}/${encodeURIComponent(due.start)}`,
      key: `${data.calendar}:${data.uid}:${due.start}:${data.minutes}`.slice(0, 200),
      group: 'reminders',
    })
  }
  const next = nextStart(s.ics, new Date(Math.max(Date.now(), new Date(data.start).getTime()) + 1000))
  if (next) await ctx.timers.set({ trigger: REMINDER_TRIGGER, key: reminderKey(data.calendar, data.uid, data.minutes), at: new Date(new Date(next.start).getTime() - data.minutes * 60_000), data: { ...data, start: next.start } })
})

/* ---------- Changing ---------- */

function scopeOf(value: unknown): Scope {
  if (value == null) return 'all'
  if (value === 'one' || value === 'following' || value === 'all') return value
  throw new OpenBaseError(400, 'invalid', 'scope is one, following or all')
}

function occurrenceOf(value: unknown): { start: string; end: string; allDay: boolean } | null {
  if (value == null) return null
  const v = value as { start?: unknown; end?: unknown; allDay?: unknown }
  if (typeof v !== 'object' || typeof v.start !== 'string' || typeof v.end !== 'string') throw new OpenBaseError(400, 'invalid', 'occurrence needs start and end')
  const allDay = v.allDay === true
  return { start: allDay ? v.start.slice(0, 10) : new Date(v.start).toISOString(), end: allDay ? v.end.slice(0, 10) : new Date(v.end).toISOString(), allDay }
}

const save = defineAction(
  app,
  {
    description: 'Creates an event or changes one, a single occurrence or the following ones of a series; guests are invited and told about changes',
    effect: 'write',
    input: {
      calendar: f.string({ required: true, maxLength: 200, description: 'Calendar id from the overview' }),
      uid: f.string({ maxLength: 300, description: 'The event to change; without it a new event' }),
      event: f.json({ required: true, description: 'Fields to set: title, start, end (ISO times, or dates with allDay; end exclusive), allDay, location, description, transparent, guests [{address, name, optional}], rrule (null removes), reminders (minutes before), video, timeZone (only to move the event to another zone)' }),
      scope: f.enum(['one', 'following', 'all'] as const, { description: 'For a series: only this occurrence, this and the following, or all' }),
      recurrenceId: f.string({ maxLength: 40, description: 'The occurrence of a series being changed, as listed by events' }),
      occurrence: f.json({ description: 'Start, end and allDay of that occurrence as listed by events' }),
      timeZone: f.string({ maxLength: 64, description: 'IANA time zone the person plans in, e.g. Europe/Berlin' }),
      moveTo: f.string({ maxLength: 200, description: 'Another calendar to move the event to (events without guests)' }),
      etag: f.string({ maxLength: 200, description: 'Version the person changed; a newer one is not overwritten' }),
    },
  },
  async (input, ctx) => {
    const isNew = !input.uid
    const change = eventInput(input.event, isNew)
    const timeZone = change.timeZone ?? timeZoneOf(input.timeZone)
    const calendar = await calendarOf(ctx, input.calendar)
    try {
      if (isNew) {
        const uid = crypto.randomUUID()
        const organizer = change.guests?.length ? organizerOf(calendar) : { address: calendar.addresses[0] ?? '', name: calendar.accountName }
        const conferences = change.video ? await videoFor(ctx, { title: change.title ?? '', calendar: calendar.id, uid, start: change.start!, end: change.end!, repeats: Boolean(change.rrule) }) : undefined
        const ics = newEvent({ ...change, start: change.start!, end: change.end!, ...(conferences ? { conferences } : {}) }, { uid, timeZone, organizer })
        const r = await ctx.calendars.put({ calendar: calendar.id, uid, ics })
        await scheduleReminders(ctx, calendar.id, uid, ics, [])
        return { calendar: calendar.id, uid: r.uid, etag: r.etag }
      }
      const s = await stored(ctx, calendar.id, input.uid!)
      if (input.etag && s.etag !== input.etag) throw new OpenBaseError(409, 'conflict', 'The event changed in the meantime; open it again')
      const editable = !s.organizer || calendar.addresses.includes(s.organizer)
      const root = parse(s.ics)
      const master = root.getAllSubcomponents('vevent').find((c) => !c.hasProperty('recurrence-id')) ?? root.getFirstSubcomponent('vevent')
      const before = master ? remindersOf(master) : []
      if (!editable) {
        const keys = Object.keys(change).filter((k) => k !== 'reminders')
        if (keys.length) throw new OpenBaseError(403, 'forbidden', 'Only the organizer changes this event; you can answer it and set your reminders')
        const ics = setOwnReminders(s.ics, change.reminders ?? [])
        const r = await ctx.calendars.put({ calendar: calendar.id, uid: s.uid, ics, ifMatch: s.etag })
        await scheduleReminders(ctx, calendar.id, s.uid, ics, before)
        return { calendar: calendar.id, uid: s.uid, etag: r.etag }
      }
      const scope = scopeOf(input.scope)
      const occurrence = occurrenceOf(input.occurrence)
      const fallback = occurrence ?? (() => {
        const d = detailOf(s.ics, { calendar: s.calendar, uid: s.uid, etag: s.etag, recurring: s.recurring, organizer: s.organizer, sequence: s.sequence })
        return { start: d.seriesStart, end: d.seriesEnd, allDay: /^\d{4}-\d{2}-\d{2}$/.test(d.seriesStart) }
      })()
      const hadGuests = s.attendees.some((a) => !calendar.addresses.includes(a.address))
      const guestsAfter = change.guests ?? s.attendees.filter((a) => a.address !== s.organizer).map((a) => ({ address: a.address, name: a.name }))
      const organizer = guestsAfter.some((g) => !calendar.addresses.includes(g.address)) || hadGuests ? organizerOf(calendar) : { address: calendar.addresses[0] ?? '', name: calendar.accountName }
      const repeats = change.rrule !== undefined ? Boolean(change.rrule) : Boolean(master?.hasProperty('rrule'))
      let conferences: { url: string; label: string }[] | undefined
      if (change.video !== undefined) {
        const list = master ? conferencesOf(master) : []
        const ours = list.filter(isOwnVideo)
        if (change.video && !ours.length) {
          conferences = [...list, ...(await videoFor(ctx, { title: change.title ?? String(master?.getFirstPropertyValue('summary') ?? ''), calendar: calendar.id, uid: s.uid, start: change.start ?? fallback.start, end: change.end ?? fallback.end, repeats }))]
        } else if (!change.video && ours.length) {
          await dropVideo(ctx, calendar.id, s.uid, ours)
          conferences = list.filter((c) => !isOwnVideo(c))
        }
      }
      const { video: _video, ...fields } = change
      const result = editEvent(s.ics, { ...fields, ...(conferences ? { conferences } : {}) }, { scope, recurrenceId: input.recurrenceId ?? null, occurrence: fallback, timeZone, organizer, newUid: () => crypto.randomUUID() })
      if (input.moveTo && input.moveTo !== calendar.id) {
        if (hadGuests || change.guests?.length) throw new OpenBaseError(400, 'invalid', 'An event with guests stays in its calendar')
        const target = await calendarOf(ctx, input.moveTo)
        const r = await ctx.calendars.put({ calendar: target.id, uid: s.uid, ics: result.ics })
        await ctx.calendars.remove(calendar.id, s.uid, { ifMatch: s.etag })
        for (const m of before) await ctx.timers.cancel({ trigger: REMINDER_TRIGGER, key: reminderKey(calendar.id, s.uid, m) }).catch(() => undefined)
        await scheduleReminders(ctx, target.id, s.uid, result.ics, [])
        return { calendar: target.id, uid: s.uid, etag: r.etag }
      }
      const r = await ctx.calendars.put({ calendar: calendar.id, uid: s.uid, ics: result.ics, ifMatch: s.etag })
      await scheduleReminders(ctx, calendar.id, s.uid, result.ics, before)
      if (result.split) {
        const split = result.split
        const carried = conferencesOf(parse(split.ics).getFirstSubcomponent('vevent')!)
        if (carried.some(isOwnVideo)) {
          const video = await videoFor(ctx, { title: change.title ?? String(master?.getFirstPropertyValue('summary') ?? ''), calendar: calendar.id, uid: split.uid, start: change.start ?? fallback.start, end: change.end ?? fallback.end, repeats })
          split.ics = withConferences(split.ics, [...carried.filter((c) => !isOwnVideo(c)), ...video])
        }
        await ctx.calendars.put({ calendar: calendar.id, uid: split.uid, ics: split.ics })
        await scheduleReminders(ctx, calendar.id, split.uid, split.ics, [])
      }
      return { calendar: calendar.id, uid: s.uid, etag: r.etag, ...(result.split ? { split: result.split.uid } : {}) }
    } catch (err) {
      fail(err)
    }
  },
)

const remove = defineAction(
  app,
  {
    description: 'Deletes an event, one occurrence or the following ones of a series; guests are told. For an invitation it declines',
    effect: 'write',
    input: {
      calendar: f.string({ required: true, maxLength: 200 }),
      uid: f.string({ required: true, maxLength: 300 }),
      scope: f.enum(['one', 'following', 'all'] as const),
      recurrenceId: f.string({ maxLength: 40 }),
    },
  },
  async (input, ctx) => {
    const calendar = await calendarOf(ctx, input.calendar)
    const s = await stored(ctx, calendar.id, input.uid)
    const scope = scopeOf(input.scope)
    const root = parse(s.ics)
    const master = root.getAllSubcomponents('vevent').find((c) => !c.hasProperty('recurrence-id')) ?? root.getFirstSubcomponent('vevent')
    const before = master ? remindersOf(master) : []
    const editable = !s.organizer || calendar.addresses.includes(s.organizer)
    try {
      if (scope !== 'all' && input.recurrenceId && s.recurring && editable) {
        const ics = removeOccurrences(s.ics, input.recurrenceId, scope)
        if (ics) {
          const r = await ctx.calendars.put({ calendar: calendar.id, uid: s.uid, ics, ifMatch: s.etag })
          await scheduleReminders(ctx, calendar.id, s.uid, ics, before)
          return { removed: true, etag: r.etag }
        }
      }
    } catch (err) {
      fail(err)
    }
    await ctx.calendars.remove(calendar.id, s.uid, { ifMatch: s.etag })
    for (const m of before) await ctx.timers.cancel({ trigger: REMINDER_TRIGGER, key: reminderKey(calendar.id, s.uid, m) }).catch(() => undefined)
    if (editable) await dropVideo(ctx, calendar.id, s.uid, root.getAllSubcomponents('vevent').flatMap(conferencesOf))
    return { removed: true }
  },
)

const restore = defineAction(
  app,
  { description: 'Puts back an event exactly as it was, e.g. to undo a change or a deletion', effect: 'write', input: { calendar: f.string({ required: true, maxLength: 200 }), uid: f.string({ required: true, maxLength: 300 }), ics: f.text({ required: true, maxLength: 100_000, description: 'The iCalendar the event had' }) } },
  async (input, ctx) => {
    const calendar = await calendarOf(ctx, input.calendar)
    try {
      const root = parse(input.ics)
      const uids = new Set(root.getAllSubcomponents('vevent').map((c) => String(c.getFirstPropertyValue('uid') ?? '')))
      if (uids.size !== 1 || !uids.has(input.uid)) throw new OpenBaseError(400, 'invalid', 'The iCalendar belongs to another event')
      const r = await ctx.calendars.put({ calendar: calendar.id, uid: input.uid, ics: input.ics })
      await scheduleReminders(ctx, calendar.id, input.uid, input.ics, [])
      return { etag: r.etag }
    } catch (err) {
      fail(err)
    }
  },
)

const source = defineAction(
  app,
  { description: 'The stored iCalendar of an event, to undo a change', effect: 'read', input: { calendar: f.string({ required: true, maxLength: 200 }), uid: f.string({ required: true, maxLength: 300 }) } },
  async (input, ctx) => {
    const s = await stored(ctx, input.calendar, input.uid)
    return { ics: s.ics, etag: s.etag }
  },
)

const respond = defineAction(
  app,
  {
    description: 'Answers an invitation: yes, maybe or no; the organizer is told',
    effect: 'write',
    input: { calendar: f.string({ required: true, maxLength: 200 }), uid: f.string({ required: true, maxLength: 300 }), answer: f.enum(['ACCEPTED', 'TENTATIVE', 'DECLINED'] as const, { required: true }) },
  },
  async (input, ctx) => ctx.calendars.respond(input.calendar, input.uid, input.answer),
)

const freeBusy = defineAction(
  app,
  {
    description: 'Busy times of people in the workspace, to find a time; addresses outside it answer nothing',
    effect: 'read',
    input: {
      addresses: f.json({ required: true, description: 'Mail addresses, e.g. ["ada@example.com"], at most 50' }),
      from: f.datetime({ required: true }),
      to: f.datetime({ required: true, description: 'At most 120 days after from' }),
    },
  },
  async (input, ctx): Promise<{ items: { address: string; busy: Busy[] | null }[] }> => {
    const list = input.addresses
    if (!Array.isArray(list) || !list.length || list.length > 50 || list.some((a) => typeof a !== 'string' || !ADDRESS.test(a.trim()))) throw new OpenBaseError(400, 'invalid', 'addresses must be 1 to 50 mail addresses')
    const items = await ctx.calendars.freeBusy({ addresses: (list as string[]).map((a) => a.trim().toLowerCase()), from: new Date(input.from).toISOString(), to: new Date(input.to).toISOString() })
    return { items }
  },
)

const suggest = defineAction(
  app,
  { description: 'People to invite: colleagues from the workspace directory and the person’s contacts matching what they typed', effect: 'read', input: { query: f.string({ required: true, maxLength: 200 }) } },
  async (input, ctx): Promise<{ items: Suggestion[] }> => {
    const q = input.query.trim()
    if (!q) return { items: [] }
    const [books, contacts] = await Promise.all([ctx.contacts.addressbooks(), ctx.contacts.list({ query: q, limit: 40 })])
    const directory = new Set(books.filter((b) => b.readOnly).map((b) => b.id))
    const seen = new Set<string>()
    const items: Suggestion[] = []
    for (const c of contacts.sort((a, b) => Number(directory.has(b.addressbook)) - Number(directory.has(a.addressbook)))) {
      for (const e of c.emails) {
        const address = e.value.trim().toLowerCase()
        if (!address || seen.has(address)) continue
        seen.add(address)
        items.push({ name: c.name, address, source: directory.has(c.addressbook) ? 'directory' : 'contacts' })
      }
    }
    return { items: items.slice(0, 8) }
  },
)

const createCalendar = defineAction(
  app,
  {
    description: 'Creates another calendar in the person’s account or a shared account they belong to',
    effect: 'write',
    input: {
      name: f.string({ required: true, maxLength: 200 }),
      color: f.string({ maxLength: 9, description: 'Hex colour such as #039be5' }),
      description: f.string({ maxLength: 1000 }),
      account: f.string({ maxLength: 200, description: 'Account id of a shared account; default the person’s own' }),
    },
  },
  async (input, ctx) => {
    const name = input.name.trim()
    if (!name) throw new OpenBaseError(400, 'invalid', 'The calendar needs a name')
    if (input.color && !/^#[0-9a-f]{6}$/i.test(input.color)) throw new OpenBaseError(400, 'invalid', 'color must be a hex colour such as #039be5')
    const c = await ctx.calendars.create({ name, ...(input.color ? { color: input.color } : {}), ...(input.description ? { description: input.description } : {}), ...(input.account ? { account: input.account } : {}) })
    return { id: c.id }
  },
)

const subscribeCalendar = defineAction(
  app,
  {
    description: 'Subscribes the person to a calendar published under an https or webcal address, such as the secret iCal address of a Google calendar; the copy is read-only and fetched again when older than 30 minutes',
    effect: 'write',
    input: {
      url: f.string({ required: true, maxLength: 2000, description: 'The https:// or webcal:// address of the calendar' }),
      name: f.string({ maxLength: 200, description: 'Name to show; default the name the feed carries' }),
      color: f.string({ maxLength: 9, description: 'Hex colour such as #039be5' }),
    },
  },
  async (input, ctx) => {
    const url = input.url.trim()
    if (!url) throw new OpenBaseError(400, 'invalid', 'The calendar needs an address')
    if (input.color && !/^#[0-9a-f]{6}$/i.test(input.color)) throw new OpenBaseError(400, 'invalid', 'color must be a hex colour such as #039be5')
    const name = input.name?.trim()
    const c = await ctx.calendars.subscribe({ url, ...(name ? { name } : {}), ...(input.color ? { color: input.color } : {}) })
    return { id: c.id }
  },
)

const unsubscribeCalendar = defineAction(
  app,
  {
    description: 'Ends a subscription to a calendar published under an address and removes its copy; calendars that are not subscriptions are refused',
    effect: 'write',
    input: { calendar: f.string({ required: true, maxLength: 200 }) },
  },
  async (input, ctx) => {
    const c = await calendarOf(ctx, input.calendar)
    if (!c.subscription) throw new OpenBaseError(400, 'invalid', 'This calendar is not a subscription')
    await ctx.calendars.delete(c.id)
    return { ok: true }
  },
)

const join = defineAction(
  app,
  {
    description: 'Lets an invited colleague into the video meeting of an event in their calendar; returns the meeting once they may join, null while being let in',
    effect: 'write',
    input: { calendar: f.string({ required: true, maxLength: 200 }), uid: f.string({ required: true, maxLength: 300 }) },
  },
  async (input, ctx) => {
    const found = (await ctx.db.collection('calls').list({ where: { uid: input.uid }, limit: 1 }))[0]
    if (found) return { id: found.id }
    await calendarOf(ctx, input.calendar)
    const s = await stored(ctx, input.calendar, input.uid)
    const root = parse(s.ics)
    const hasVideo = root.getAllSubcomponents('vevent').some((c) => conferencesOf(c).some((x) => x.label === VIDEO_LABEL))
    if (!hasVideo) throw new OpenBaseError(404, 'not_found', 'This event has no video meeting')
    await ctx.timers.set({ trigger: ADMIT_TRIGGER, key: `admit:${input.uid}:${ctx.user.id}`.slice(0, 200), at: new Date(), data: { uid: input.uid, person: ctx.user.id } })
    return { id: null }
  },
)

const admit = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Adds a colleague whose calendar holds the invitation to the members of the event’s video meeting' }, async (e, ctx) => {
  if (e.kind !== 'timer') return
  const data = e.data as { uid?: string; person?: string } | undefined
  if (!data?.uid || !data.person) return
  const record = (await ctx.db.collection('calls').list({ where: { uid: data.uid }, limit: 1 }))[0]
  if (!record) return
  const members = record.members ?? []
  if (members.includes(data.person) || record.organizer === data.person) return
  await ctx.db.collection('calls').update(record.id, { members: [...members, data.person].slice(-500) })
})

const call = defineAction(
  app,
  { description: 'The video meeting of an event: title, time and whether the person moderates it', effect: 'read', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const record = await ctx.db.collection('calls').get(input.id).catch(() => null)
    if (!record) throw new OpenBaseError(404, 'not_found', 'No such meeting')
    const status = await ctx.meetings.status({ collection: 'calls', record: record.id }).catch(() => null)
    return { id: record.id, title: record.title, start: record.start, end: record.end, organizer: record.organizer, moderator: status?.moderator ?? false, live: status?.live ?? false, participants: status?.participants.length ?? 0 }
  },
)

export default createWorker(app, {
  actions: { overview, events, event, save, remove, restore, source, respond, freeBusy, suggest, createCalendar, subscribeCalendar, unsubscribeCalendar, join, call },
  triggers: { [REMINDER_TRIGGER]: reminder, [ADMIT_TRIGGER]: admit },
})
