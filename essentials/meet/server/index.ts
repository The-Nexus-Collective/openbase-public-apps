import { createWorker, defineAction, defineTrigger, OpenBaseError, type ActionContext, type MeetingAttendance } from '@openbase/app-sdk/server'
import { f, type AppDefinition, type Language, type TriggerEvent } from '@openbase/app-sdk'
import app from '../openbase.app'
import {
  ADDRESS,
  codeFrom,
  guestUrlFrom,
  type Attendee,
  GUEST_LINK_DAYS,
  MAX_ATTENDEES,
  newCode,
  type CalendarChoice,
  type Enter,
  type InCall,
  type Joined,
  type Person,
  type Role,
  type RoomDetail,
  type RoomRow,
  type SessionRow,
  type Suggestion,
  type Upcoming,
} from '../shared/meet'
import {
  allowTranscriber,
  captureMeeting,
  latestRoomCaptures,
  meetingOccurrence,
  participantSession,
  purgeOldSound,
  roomAddonFlags,
  saveCaptureSettings,
  transcribed,
  transcribers,
  transcribersCreated,
  transcribersUpdated,
  transcriberSettings,
  type CaptureRecord,
} from './captures'

type Ctx = ActionContext<typeof app extends AppDefinition<infer C> ? C : never>
type Room = {
  id: string
  version: number
  createdAt: string
  updatedAt: string
  title: string
  code: string
  host: string
  cohosts?: string[] | null
  access?: 'workspace' | 'invited' | null
  lobby?: boolean | null
  guests?: boolean | null
  recordable?: boolean | null
  start?: string | null
  end?: string | null
  calendar?: string | null
  uid?: string | null
  link?: string | null
  guestUrl?: string | null
  guestInvite?: string | null
  notes?: string | null
  lastUsed?: string | null
  inCall?: number | null
  phase?: 'new' | 'idle' | 'live' | null
  plugins?: string[] | null
  optOutSession?: string | null
  recording?: { id: string; name: string; size: number; contentType: string } | null
  recordedAt?: string | null
}

const ENTER_TRIGGER = 'enter'
const DAY = 86_400_000
const MEET_LABEL = 'OpenBase.one Meet'
const DEFAULT_ORIGIN = 'https://app.openbase.one'

const target = (id: string) => ({ collection: 'rooms', record: id })
const cohostsOf = (r: Room) => r.cohosts ?? []
const moderatorsOf = (r: Room) => [r.host, ...cohostsOf(r).filter((p) => p !== r.host)]

function roleOf(r: Room, me: string): Role {
  if (r.host === me) return 'host'
  return cohostsOf(r).includes(me) ? 'cohost' : 'member'
}

function originOf(r: Room): string {
  try {
    return r.guestUrl ? new URL(r.guestUrl).origin : DEFAULT_ORIGIN
  } catch {
    return DEFAULT_ORIGIN
  }
}

const memberLink = (r: Room) => `${originOf(r)}/apps/meet/j/${r.code}`
/** A guest link of a meeting on OpenBase.one, which `ctx.meetings.invite` hands out. */
const GUEST_LINK = /^https?:\/\/[^/]+\/meet\/g\/[^/?#]+/i

/**
 * The address people share and open. While guests may join it is the public
 * page: its own browser tab, and no OpenBase account. Otherwise colleagues
 * open the meeting inside the app.
 */
function sharedLink(r: Room): string {
  return r.guests !== false && r.guestUrl ? r.guestUrl : memberLink(r)
}

function text(value: unknown, max: number, what: string): string {
  if (value == null) return ''
  if (typeof value !== 'string' || value.length > max) throw new OpenBaseError(400, 'invalid', `${what} must be a text of at most ${max} characters`)
  return value.trim()
}

function time(value: unknown, what: string): string {
  const d = typeof value === 'string' ? new Date(value) : null
  if (!d || Number.isNaN(d.getTime())) throw new OpenBaseError(400, 'invalid', `${what} must be a time with date`)
  return d.toISOString()
}

async function roomOf(ctx: Ctx, id: string): Promise<Room> {
  const r = (await ctx.db.collection('rooms').get(id).catch(() => null)) as unknown as Room | null
  if (!r) throw new OpenBaseError(404, 'not_found', 'No such meeting, or it is not shared with you')
  return r
}

async function writableRoom(ctx: Ctx, id: string): Promise<Room> {
  const r = await roomOf(ctx, id)
  if (!(await ctx.db.collection('rooms').can(id)).write) throw new OpenBaseError(403, 'forbidden', 'Only the hosts of the meeting may change it')
  return r
}

const TEXT: Record<Language, {
  meeting: string
  someone: string
  videoMeeting: string
  guestLink: string
  phone: (pin: string) => string
  invites: (who: string, title: string) => string
  wantsIn: (who: string, title: string) => string
  wantsInBody: string
  recordingFailed: (title: string) => string
  recordingDone: (title: string) => string
  recordingDoneBody: string
  mailSubject: (title: string) => string
  mailIntro: (who: string, title: string) => string
  mailBrowser: string
  mailPhone: string
  mailWait: string
  foreignEvent: string
}> = {
  en: {
    meeting: 'Meeting',
    someone: 'Someone',
    videoMeeting: 'Video meeting',
    guestLink: 'Guest link',
    phone: (pin) => `Phone, PIN ${pin}`,
    invites: (who, title) => `${who} invites you to “${title}”`,
    wantsIn: (who, title) => `${who} wants to join “${title}”`,
    wantsInBody: 'Let them in or decline.',
    recordingFailed: (title) => `The recording of “${title}” could not be saved`,
    recordingDone: (title) => `The recording of “${title}” is ready`,
    recordingDoneBody: 'You find it under Recordings.',
    mailSubject: (title) => `Invitation: ${title}`,
    mailIntro: (who, title) => (who ? `${who} invites you to a video meeting: ${title}` : `You are invited to a video meeting: ${title}`),
    mailBrowser: 'Join in the browser:',
    mailPhone: 'Dial in by phone:',
    mailWait: 'You wait briefly until you are let in.',
    foreignEvent: 'This event is in a calendar you cannot open. Only someone with access to that calendar can change it.',
  },
  de: {
    meeting: 'Besprechung',
    someone: 'Jemand',
    videoMeeting: 'Videobesprechung',
    guestLink: 'Gäste-Link',
    phone: (pin) => `Telefon, PIN ${pin}`,
    invites: (who, title) => `${who} lädt dich zu „${title}“ ein`,
    wantsIn: (who, title) => `${who} möchte an „${title}“ teilnehmen`,
    wantsInBody: 'Lass die Person herein oder lehne ab.',
    recordingFailed: (title) => `Die Aufnahme von „${title}“ konnte nicht gespeichert werden`,
    recordingDone: (title) => `Die Aufnahme von „${title}“ ist fertig`,
    recordingDoneBody: 'Du findest sie unter Aufnahmen.',
    mailSubject: (title) => `Einladung: ${title}`,
    mailIntro: (who, title) => (who ? `${who} lädt Sie zu einer Videobesprechung ein: ${title}` : `Sie sind zu einer Videobesprechung eingeladen: ${title}`),
    mailBrowser: 'Teilnehmen im Browser:',
    mailPhone: 'Einwahl per Telefon:',
    mailWait: 'Sie warten kurz, bis Sie hereingelassen werden.',
    foreignEvent: 'Dieser Termin liegt in einem Kalender, den du nicht öffnen kannst. Nur wer Zugriff auf den Kalender hat, kann ihn ändern.',
  },
  pl: {
    meeting: 'Spotkanie',
    someone: 'Ktoś',
    videoMeeting: 'Spotkanie wideo',
    guestLink: 'Link dla gości',
    phone: (pin) => `Telefon, PIN ${pin}`,
    invites: (who, title) => `${who} zaprasza cię na „${title}”`,
    wantsIn: (who, title) => `${who} chce dołączyć do „${title}”`,
    wantsInBody: 'Wpuść tę osobę albo odrzuć prośbę.',
    recordingFailed: (title) => `Nie udało się zapisać nagrania „${title}”`,
    recordingDone: (title) => `Nagranie „${title}” jest gotowe`,
    recordingDoneBody: 'Znajdziesz je w Nagraniach.',
    mailSubject: (title) => `Zaproszenie: ${title}`,
    mailIntro: (who, title) => (who ? `${who} zaprasza na spotkanie wideo: ${title}` : `Zaproszenie na spotkanie wideo: ${title}`),
    mailBrowser: 'Dołącz w przeglądarce:',
    mailPhone: 'Połączenie telefoniczne:',
    mailWait: 'Poczekasz chwilę, aż ktoś cię wpuści.',
    foreignEvent: 'To wydarzenie jest w kalendarzu, którego nie możesz otworzyć. Zmienić je może tylko osoba z dostępem do tego kalendarza.',
  },
  nb: {
    meeting: 'Møte',
    someone: 'Noen',
    videoMeeting: 'Videomøte',
    guestLink: 'Gjestelenke',
    phone: (pin) => `Telefon, PIN ${pin}`,
    invites: (who, title) => `${who} inviterer deg til «${title}»`,
    wantsIn: (who, title) => `${who} vil bli med i «${title}»`,
    wantsInBody: 'Slipp personen inn eller avvis.',
    recordingFailed: (title) => `Opptaket av «${title}» kunne ikke lagres`,
    recordingDone: (title) => `Opptaket av «${title}» er klart`,
    recordingDoneBody: 'Du finner det under Opptak.',
    mailSubject: (title) => `Invitasjon: ${title}`,
    mailIntro: (who, title) => (who ? `${who} inviterer deg til et videomøte: ${title}` : `Du er invitert til et videomøte: ${title}`),
    mailBrowser: 'Bli med i nettleseren:',
    mailPhone: 'Ring inn per telefon:',
    mailWait: 'Du venter litt til du blir sluppet inn.',
    foreignEvent: 'Denne hendelsen ligger i en kalender du ikke kan åpne. Bare de som har tilgang til kalenderen, kan endre den.',
  },
}

const DATE_LOCALE: Record<Language, string> = { en: 'en-GB', de: 'de-DE', pl: 'pl-PL', nb: 'nb-NO' }

const clip = (s: string) => (s.length > 200 ? `${s.slice(0, 199)}…` : s)

function inEveryLanguage(text: (language: Language) => { title: string; body?: string }) {
  const at = (language: Language) => {
    const t = text(language)
    return { ...t, title: clip(t.title) }
  }
  return { ...at('en'), translations: { de: at('de'), pl: at('pl'), nb: at('nb') } }
}

async function languageOfPerson(ctx: Ctx): Promise<Language> {
  return (await ctx.people.get(ctx.user.id).catch(() => null))?.locale ?? 'en'
}

async function names(ctx: Ctx, ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter(Boolean))]
  if (!unique.length) return new Map()
  const people = await ctx.people.list({ ids: unique, limit: unique.length }).catch(() => [])
  return new Map(people.map((p) => [p.id, p.name]))
}

const personOf = (id: string, byId: Map<string, string>): Person => ({ id, name: byId.get(id) ?? '' })

function guestExpiry(r: { end?: string | null }): string {
  const max = Date.now() + GUEST_LINK_DAYS * DAY - 60_000
  return new Date(max).toISOString()
}

async function newGuestLink(ctx: Ctx, r: Room): Promise<Room> {
  if (r.guestInvite) await ctx.meetings.revoke({ ...target(r.id), invite: r.guestInvite }).catch(() => undefined)
  const invite = await ctx.meetings.invite({ ...target(r.id), label: r.title.slice(0, 100), expiresAt: guestExpiry(r) })
  return (await ctx.db.collection('rooms').update(r.id, { guestUrl: invite.url, guestInvite: invite.id, link: invite.url })) as unknown as Room
}

async function createRoom(ctx: Ctx, data: { title: string; start?: string; end?: string; notes?: string }): Promise<Room> {
  const rooms = ctx.db.collection('rooms')
  const { apps: plugins } = await transcriberSettings(ctx).catch(() => ({ apps: [] as string[] }))
  let created: Room | null = null
  for (let attempt = 0; attempt < 4 && !created; attempt++) {
    const code = newCode((n) => crypto.getRandomValues(new Uint8Array(n)))
    created = (await rooms
      .insert({
        title: data.title,
        code,
        host: ctx.user.id,
        access: 'workspace',
        lobby: false,
        guests: true,
        recordable: true,
        ...(plugins.length ? { plugins } : {}),
        ...(data.start ? { start: data.start } : {}),
        ...(data.end ? { end: data.end } : {}),
        ...(data.notes ? { notes: data.notes } : {}),
      })
      .catch((err: unknown) => {
        if (err instanceof OpenBaseError && err.code === 'conflict') return null
        throw err
      })) as unknown as Room | null
  }
  if (!created) throw new OpenBaseError(409, 'conflict', 'No free meeting code was found; try again')
  await ctx.meetings.configure({ ...target(created.id), moderators: [ctx.user.id], lobby: false, guests: true, recording: true })
  return newGuestLink(ctx, created)
}

/* ---------- Start page ---------- */

const home = defineAction(
  app,
  { description: 'The person’s meetings, newest first, with who is in them now, and the video meetings in their calendar for the next two weeks', effect: 'read', input: {} },
  async (_input, ctx): Promise<{ rooms: RoomRow[]; upcoming: Upcoming[]; calendar: boolean }> => {
    const me = ctx.user.id
    const now = Date.now()
    const reading = ctx.calendars.events({ from: new Date(now - 3 * 3_600_000).toISOString(), to: new Date(now + 14 * DAY).toISOString(), limit: 500 })
    reading.catch(() => undefined)
    const all = ((await ctx.db.collection('rooms').list({ limit: 500 })) as unknown as Room[]).sort((a, b) => recent(b).localeCompare(recent(a)))
    const rooms: RoomRow[] = all.map((r) => {
      const inCall = Math.max(0, Number(r.inCall ?? 0))
      return {
        id: r.id,
        title: r.title,
        code: r.code,
        role: roleOf(r, me),
        host: r.host,
        start: r.start ?? null,
        end: r.end ?? null,
        lastUsed: r.lastUsed ?? null,
        createdAt: r.createdAt,
        live: inCall > 0,
        inCall,
        hasRecording: Boolean(r.recording),
        recordedAt: r.recordedAt ?? null,
        recordingSize: r.recording?.size ?? null,
        link: sharedLink(r),
      }
    })
    let upcoming: Upcoming[] = []
    let calendar = true
    try {
      const events = await reading
      const byUid = new Map(all.filter((r) => r.uid).map((r) => [r.uid!, r]))
      const byCode = new Map(all.map((r) => [r.code, r]))
      upcoming = events
        .filter((e) => new Date(e.end).getTime() > now && e.status !== 'CANCELLED')
        .map((e): Upcoming | null => {
          const own = byUid.get(e.uid) ?? e.conferences.map((c) => codeFrom(c.url)).map((c) => (c ? byCode.get(c) : undefined)).find(Boolean)
          const guestConference = e.conferences.find((c) => GUEST_LINK.test(c.url))
          const meetCode = e.conferences.map((c) => (/\/apps\/meet\/j\//.test(c.url) ? codeFrom(c.url) : null)).find(Boolean) ?? null
          const other = e.conferences.find((c) => /^https?:/i.test(c.url) && !/\/apps\/meet\/j\//.test(c.url) && !GUEST_LINK.test(c.url))
          if (!own && !meetCode && !other && !guestConference) return null
          return {
            key: `${e.calendar}|${e.uid}|${e.recurrenceId ?? ''}`,
            title: e.summary || '',
            start: e.start,
            end: e.end,
            allDay: e.allDay,
            room: own ? own.id : null,
            code: own ? own.code : meetCode,
            // A meeting of Meet joins here by its code; any other opens at its link, a room of Calendar through Calendar.
            url: own || meetCode ? null : (guestConference?.url ?? other?.url ?? null),
            // A meeting of Meet known only by its guest link (planned before its colleague link went on events) is entered here by that link, not through Calendar.
            calendarCall: !own && !meetCode && guestConference && guestConference.label !== MEET_LABEL ? { calendar: e.calendar, uid: e.uid } : null,
            label: guestConference?.label ?? other?.label ?? null,
            attendees: e.attendees.length,
          }
        })
        .filter((x): x is Upcoming => x !== null)
        .slice(0, 30)
    } catch {
      calendar = false
    }
    return { rooms, upcoming, calendar }
  },
)

function recent(r: Room): string {
  return [r.lastUsed, r.start, r.createdAt].filter(Boolean).sort().pop() ?? ''
}

const create = defineAction(
  app,
  { description: 'Creates a meeting with its own code and guest link, for now or for later; the person hosts it', effect: 'write', input: { title: f.string({ maxLength: 200 }) } },
  async (input, ctx) => {
    const r = await createRoom(ctx, { title: text(input.title, 200, 'title') || TEXT[await languageOfPerson(ctx)].meeting })
    return { id: r.id, code: r.code, link: sharedLink(r) }
  },
)

/* ---------- meeting@1 for other apps ---------- */

const scheduleMeeting = defineAction(
  app,
  {
    description: 'Creates a meeting the person hosts for another app, e.g. a channel or an appointment, and returns its links',
    effect: 'write',
    input: {
      title: f.string({ required: true, maxLength: 200 }),
      start: f.datetime(),
      end: f.datetime(),
      calendar: f.string({ maxLength: 200 }),
      event: f.string({ maxLength: 500 }),
    },
  },
  async (input, ctx) => {
    const start = input.start ? time(input.start, 'start') : undefined
    const end = input.end ? time(input.end, 'end') : undefined
    if (start && end && end < start) throw new OpenBaseError(400, 'invalid', 'The meeting must not end before it starts')
    let r = await createRoom(ctx, { title: text(input.title, 200, 'title') || TEXT[await languageOfPerson(ctx)].meeting, start, end })
    if (input.calendar && input.event) r = (await ctx.db.collection('rooms').update(r.id, { calendar: input.calendar, uid: input.event })) as unknown as Room
    // Colleagues join through the app that asked, or in Meet's own apps by the code in this link; guests use the public page.
    return { id: r.id, joinUrl: memberLink(r), guestUrl: r.guests !== false ? (r.guestUrl ?? null) : null }
  },
)

const rescheduleMeeting = defineAction(
  app,
  {
    description: 'Changes the title or planned time of a meeting another app asked for',
    effect: 'write',
    input: { meeting: f.string({ required: true, maxLength: 64 }), title: f.string({ maxLength: 200 }), start: f.datetime(), end: f.datetime() },
  },
  async (input, ctx) => {
    if (input.title === undefined && input.start === undefined && input.end === undefined) throw new OpenBaseError(400, 'invalid', 'Change the title, start or end')
    const r = await writableRoom(ctx, input.meeting)
    const patch: Record<string, string> = {}
    if (input.title !== undefined) patch.title = text(input.title, 200, 'title') || r.title
    if (input.start !== undefined) patch.start = time(input.start, 'start')
    if (input.end !== undefined) patch.end = time(input.end, 'end')
    const start = patch.start ?? r.start
    const end = patch.end ?? r.end
    if (start && end && end < start) throw new OpenBaseError(400, 'invalid', 'The meeting must not end before it starts')
    await ctx.db.collection('rooms').update(r.id, patch)
    return { id: r.id }
  },
)

const cancelMeeting = defineAction(
  app,
  { description: 'Ends a meeting another app asked for and stops its links; the appointment stays with whoever keeps it', effect: 'write', input: { meeting: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const r = await writableRoom(ctx, input.meeting)
    await ctx.meetings.end(target(r.id)).catch(() => undefined)
    if (r.guestInvite) await ctx.meetings.revoke({ ...target(r.id), invite: r.guestInvite }).catch(() => undefined)
    await ctx.meetings.closeDialIn(target(r.id)).catch(() => undefined)
    await ctx.db.collection('rooms').update(r.id, { guestInvite: '', guestUrl: '' })
    await ctx.db.collection('rooms').delete(r.id)
    return { id: r.id }
  },
)

/* ---------- One meeting ---------- */

const room = defineAction(
  app,
  { description: 'One meeting: hosts, invited colleagues, requests to join, settings, links, dial-in, who is in it now and the latest recording', effect: 'read', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx): Promise<RoomDetail> => {
    const r = await roomOf(ctx, input.id)
    const me = ctx.user.id
    // One platform call at a time: access checks hold a database connection while they resolve the person.
    const can = await ctx.db.collection('rooms').can(r.id)
    const status = await ctx.meetings.status(target(r.id)).catch(() => null)
    const memberRows = await ctx.db.collection('members').list({ where: { room: r.id }, limit: 500 })
    const requestRows = await ctx.db.collection('requests').list({ where: { room: r.id }, limit: 200 })
    const invites = await ctx.meetings.invites(target(r.id)).catch(() => [])
    const captures = await latestRoomCaptures(ctx, r.id)
    const { isAdmin, addons } = await roomAddonFlags(ctx)
    const byId = await names(ctx, [r.host, ...cohostsOf(r), ...memberRows.map((m) => m.person as string), ...requestRows.map((q) => q.person as string)])
    const invite = invites.find((i) => i.id === r.guestInvite && !i.revokedAt) ?? null
    const inCall: InCall[] = (status?.participants ?? []).map((p) => ({ ...p }))
    const guestUrl = r.guests !== false && invite ? (r.guestUrl ?? null) : null
    const link = guestUrl ?? memberLink(r)
    if (can.write && r.link !== link) await ctx.db.collection('rooms').update(r.id, { link }).catch(() => undefined)
    return {
      id: r.id,
      title: r.title,
      code: r.code,
      role: roleOf(r, me),
      canEdit: can.write,
      moderator: status?.moderator ?? can.write,
      host: personOf(r.host, byId),
      cohosts: cohostsOf(r).map((p) => personOf(p, byId)),
      members: memberRows.map((m) => personOf(m.person as string, byId)),
      requests: can.write
        ? requestRows
            .map((q) => ({ id: q.id, person: personOf(q.person as string, byId), status: q.status as 'pending' | 'declined', since: q.updatedAt }))
            .sort((a, b) => a.since.localeCompare(b.since))
        : [],
      access: r.access ?? 'workspace',
      lobby: Boolean(r.lobby),
      guests: r.guests !== false,
      recordable: r.recordable !== false,
      start: r.start ?? null,
      end: r.end ?? null,
      calendar: r.calendar ?? null,
      uid: r.uid ?? null,
      notes: r.notes ?? '',
      link,
      guestUrl,
      guestExpires: invite?.expiresAt ?? null,
      live: status?.live ?? false,
      inCall,
      recordingNow: Boolean(status?.recording && ['starting', 'recording'].includes(status.recording.status)),
      dialIn: status?.dialIn ? { numbers: status.dialIn.numbers, pin: status.dialIn.pin } : null,
      recording: r.recording ? { file: r.recording, at: r.recordedAt ?? null } : null,
      captures,
      isAdmin,
      addons,
    }
  },
)

const update = defineAction(
  app,
  {
    description: 'Changes a meeting’s title, description or settings: who joins without asking, the waiting room for colleagues, guests, recording, co-hosts',
    effect: 'write',
    input: {
      id: f.string({ required: true, maxLength: 64 }),
      title: f.string({ maxLength: 200 }),
      notes: f.string({ maxLength: 5000 }),
      access: f.enum(['workspace', 'invited'] as const),
      lobby: f.boolean(),
      guests: f.boolean(),
      recordable: f.boolean(),
      cohosts: f.people(),
    },
  },
  async (input, ctx) => {
    const r = await writableRoom(ctx, input.id)
    const patch: Record<string, unknown> = {}
    if (input.title != null) {
      const title = text(input.title, 200, 'title')
      if (!title) throw new OpenBaseError(400, 'invalid', 'The meeting needs a title')
      patch.title = title
    }
    if (input.notes != null) patch.notes = text(input.notes, 5000, 'notes')
    if (input.access != null) patch.access = input.access
    if (input.lobby != null) patch.lobby = input.lobby
    if (input.guests != null) patch.guests = input.guests
    if (input.recordable != null) patch.recordable = input.recordable
    if (input.guests === false) patch.link = memberLink(r)
    if (input.guests === true && r.guestUrl && r.guestInvite) patch.link = r.guestUrl
    if (input.cohosts != null) {
      if (r.host !== ctx.user.id && !cohostsOf(r).includes(ctx.user.id)) throw new OpenBaseError(403, 'forbidden', 'Only hosts choose co-hosts')
      patch.cohosts = (input.cohosts as string[]).filter((p) => p !== r.host)
    }
    const next = (await ctx.db.collection('rooms').update(r.id, patch)) as unknown as Room
    await ctx.meetings.configure({ ...target(r.id), moderators: moderatorsOf(next), lobby: Boolean(next.lobby), guests: next.guests !== false, recording: next.recordable !== false })
    if (next.guests !== false && !next.guestInvite) await newGuestLink(ctx, next)
    return { id: r.id }
  },
)

const invite = defineAction(
  app,
  { description: 'Invites colleagues to a meeting: they see it on their start page, may join without asking and are notified', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }), people: f.people({ required: true }) } },
  async (input, ctx) => {
    const r = await writableRoom(ctx, input.id)
    const existing = new Set((await ctx.db.collection('members').list({ where: { room: r.id }, limit: 500 })).map((m) => m.person as string))
    const fresh = (input.people as string[]).filter((p) => p !== r.host && !cohostsOf(r).includes(p) && !existing.has(p))
    for (const person of fresh) await ctx.db.collection('members').insert({ room: r.id, person })
    const pending = await ctx.db.collection('requests').list({ where: { room: r.id }, limit: 200 })
    for (const q of pending) if (fresh.includes(q.person as string)) await ctx.db.collection('requests').delete(q.id)
    if (fresh.length) {
      const me = (await names(ctx, [ctx.user.id])).get(ctx.user.id)
      await ctx.notify({ to: fresh, record: { collection: 'rooms', id: r.id }, ...inEveryLanguage((l) => ({ title: TEXT[l].invites(me || TEXT[l].someone, r.title), body: r.start ? whenText(r.start, l) : TEXT[l].videoMeeting })), path: `/r/${r.id}`, key: `invite:${r.id}:${Date.now()}`, group: `room:${r.id}` })
    }
    return { added: fresh.length }
  },
)

function whenText(iso: string, language: Language): string {
  return new Intl.DateTimeFormat(DATE_LOCALE[language], { dateStyle: 'full', timeStyle: 'short', timeZone: 'Europe/Berlin' }).format(new Date(iso))
}

const uninvite = defineAction(
  app,
  { description: 'Takes a colleague off a meeting’s invitation list', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }), person: f.person({ required: true }) } },
  async (input, ctx) => {
    const r = await writableRoom(ctx, input.id)
    const rows = await ctx.db.collection('members').list({ where: { room: r.id, person: input.person }, limit: 1 })
    for (const m of rows) await ctx.db.collection('members').delete(m.id)
    return { removed: rows.length }
  },
)

const answer = defineAction(
  app,
  { description: 'Lets a colleague who asked to join a meeting in, or declines', effect: 'write', input: { request: f.string({ required: true, maxLength: 64 }), admit: f.boolean({ required: true }) } },
  async (input, ctx) => {
    const q = await ctx.db.collection('requests').get(input.request)
    if (!q) throw new OpenBaseError(404, 'not_found', 'No such request')
    const r = await writableRoom(ctx, q.room as string)
    if (input.admit) {
      const known = await ctx.db.collection('members').list({ where: { room: r.id, person: q.person as string }, limit: 1 })
      if (!known.length) await ctx.db.collection('members').insert({ room: r.id, person: q.person as string })
      await ctx.db.collection('requests').delete(q.id)
    } else {
      await ctx.db.collection('requests').update(q.id, { status: 'declined' })
    }
    return { ok: true }
  },
)

const guestLink = defineAction(
  app,
  { description: 'Replaces a meeting’s guest link with a new one; the old link stops working and guests who came through it are removed', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const r = await writableRoom(ctx, input.id)
    if (r.guests === false) throw new OpenBaseError(409, 'conflict', 'Guests are turned off for this meeting')
    const next = await newGuestLink(ctx, r)
    return { url: next.guestUrl }
  },
)

const dialIn = defineAction(
  app,
  { description: 'Opens or closes dial-in by phone for a meeting, or gives it a new PIN', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }), open: f.boolean({ required: true }), renew: f.boolean() } },
  async (input, ctx) => {
    const r = await writableRoom(ctx, input.id)
    if (!input.open) {
      await ctx.meetings.closeDialIn(target(r.id))
      return { numbers: [], pin: null }
    }
    const d = await ctx.meetings.dialIn({ ...target(r.id), ...(input.renew ? { renew: true } : {}) })
    return { numbers: d.numbers, pin: d.pin }
  },
)

const end = defineAction(
  app,
  { description: 'Ends a running meeting for everyone in it', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const r = await roomOf(ctx, input.id)
    await ctx.meetings.end(target(r.id))
    return { ok: true }
  },
)

const sendInvites = defineAction(
  app,
  { description: 'Mails the guest link and dial-in of a meeting from the person’s mailbox to people outside the workspace', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }), addresses: f.json({ required: true, description: 'Mail addresses, e.g. ["anna@example.com", "ben@example.org"]' }), note: f.string({ maxLength: 2000 }) } },
  async (input, ctx) => {
    const r = await writableRoom(ctx, input.id)
    const list = Array.isArray(input.addresses) ? (input.addresses as unknown[]).map((a) => (typeof a === 'string' ? a.trim().toLowerCase() : '')) : []
    if (!list.length || list.length > 50 || list.some((a) => !ADDRESS.test(a))) throw new OpenBaseError(400, 'invalid', 'addresses must be 1 to 50 mail addresses')
    if (r.guests === false || !r.guestUrl) throw new OpenBaseError(409, 'conflict', 'Turn guests on for this meeting first')
    const account = (await ctx.mailboxes.accounts()).find((a) => a.kind === 'person' && a.canSend) ?? null
    if (!account) throw new OpenBaseError(409, 'conflict', 'Your mailbox cannot send mail')
    const status = await ctx.meetings.status(target(r.id)).catch(() => null)
    const me = (await names(ctx, [ctx.user.id])).get(ctx.user.id) || ''
    const note = text(input.note, 2000, 'note')
    const language = await languageOfPerson(ctx)
    const x = TEXT[language]
    const lines = [
      x.mailIntro(me, r.title),
      ...(r.start ? [whenText(r.start, language)] : []),
      '',
      ...(note ? [note, ''] : []),
      x.mailBrowser,
      r.guestUrl,
      '',
      ...(status?.dialIn ? [x.mailPhone, ...status.dialIn.numbers, `PIN: ${status.dialIn.pin}#`, ''] : []),
      x.mailWait,
    ]
    const sent = await ctx.mailboxes.send({ account: account.id, to: list, subject: x.mailSubject(r.title), text: lines.join('\n'), idempotencyKey: `meet:${r.id}:${list.join(',')}`.slice(0, 120) })
    return { sent: sent.recipients.length, suppressed: sent.suppressed }
  },
)

/* ---------- Planning ---------- */

async function loadCalendars(ctx: Ctx): Promise<CalendarChoice[]> {
  const raw = await ctx.calendars.calendars()
  const defaults = raw.filter((c) => c.isDefault)
  const ownAccount = defaults.length === 1 ? defaults[0]!.account : (raw[0]?.account ?? null)
  return raw
    .map((c) => ({ id: c.id, name: c.name, accountName: c.accountName, canSend: c.canSend, isDefault: c.isDefault, own: c.account === ownAccount }))
    .sort((a, b) => Number(b.own) - Number(a.own) || Number(b.isDefault) - Number(a.isDefault) || a.accountName.localeCompare(b.accountName) || a.name.localeCompare(b.name))
}

/** An event in a calendar the person cannot reach is neither read nor moved: saving it elsewhere would leave the original behind. */
async function requireOwnEvent(ctx: Ctx, r: Room, cals: CalendarChoice[]): Promise<void> {
  if (r.calendar && r.uid && !cals.some((c) => c.id === r.calendar)) throw new OpenBaseError(409, 'conflict', TEXT[await languageOfPerson(ctx)].foreignEvent)
}

const calendars = defineAction(app, { description: 'The calendars a meeting can be planned in', effect: 'read', input: {} }, async (_input, ctx) => {
  try {
    return { items: await loadCalendars(ctx) }
  } catch {
    return { items: [] as CalendarChoice[] }
  }
})

const plan = defineAction(
  app,
  {
    description: 'Plans a meeting in the person’s calendar with its meeting link and dial-in, inviting the attendees; with id, changes a planned meeting',
    effect: 'write',
    input: {
      id: f.string({ maxLength: 64 }),
      title: f.string({ required: true, maxLength: 200 }),
      start: f.string({ required: true, maxLength: 40 }),
      end: f.string({ required: true, maxLength: 40 }),
      calendar: f.string({ required: true, maxLength: 200 }),
      attendees: f.json({ description: 'People to invite, e.g. [{ "address": "anna@example.com", "name": "Anna Berg" }]' }),
      notes: f.string({ maxLength: 5000 }),
      rrule: f.string({ maxLength: 300 }),
    },
  },
  async (input, ctx) => {
    const title = text(input.title, 200, 'title')
    if (!title) throw new OpenBaseError(400, 'invalid', 'The meeting needs a title')
    const start = time(input.start, 'start')
    const end = time(input.end, 'end')
    if (end <= start) throw new OpenBaseError(400, 'invalid', 'The meeting must end after it starts')
    const notes = text(input.notes, 5000, 'notes')
    const raw = input.attendees == null ? [] : input.attendees
    if (!Array.isArray(raw) || raw.length > MAX_ATTENDEES) throw new OpenBaseError(400, 'invalid', `attendees must be a list of at most ${MAX_ATTENDEES} people`)
    const attendees = (raw as unknown[]).map((a) => {
      const o = (a ?? {}) as { address?: unknown; name?: unknown }
      const address = typeof o.address === 'string' ? o.address.trim().toLowerCase() : ''
      if (!ADDRESS.test(address)) throw new OpenBaseError(400, 'invalid', `${address || 'An attendee'} is not a mail address`)
      return { address, ...(typeof o.name === 'string' && o.name.trim() ? { name: o.name.trim().slice(0, 200) } : {}) }
    })
    const rrule = text(input.rrule, 300, 'rrule')
    if (rrule && !/^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;[A-Z]+=[A-Z0-9,+-]+)*$/.test(rrule)) throw new OpenBaseError(400, 'invalid', 'rrule must be an iCalendar repetition rule such as FREQ=WEEKLY;BYDAY=MO')
    const cals = await loadCalendars(ctx)
    const cal = cals.find((c) => c.id === input.calendar)
    if (!cal) throw new OpenBaseError(404, 'not_found', 'No such calendar')
    if (attendees.length && !cal.canSend) throw new OpenBaseError(409, 'conflict', 'Invitations cannot be sent from this calendar')

    let r: Room
    if (input.id) {
      r = await writableRoom(ctx, input.id)
      await requireOwnEvent(ctx, r, cals)
      r = (await ctx.db.collection('rooms').update(r.id, { title, start, end, notes })) as unknown as Room
      if (!r.guestInvite && r.guests !== false) r = await newGuestLink(ctx, r)
    } else {
      r = await createRoom(ctx, { title, start, end, notes })
    }
    const status = await ctx.meetings.status(target(r.id)).catch(() => null)
    const x = TEXT[await languageOfPerson(ctx)]
    // Meet for iPhone and Mac knows a meeting by the code in the colleague link; guests from outside take the public page.
    const conferences = [
      { url: memberLink(r), label: MEET_LABEL },
      ...(r.guests !== false && r.guestUrl ? [{ url: r.guestUrl, label: x.guestLink }] : []),
      ...(status?.dialIn?.numbers[0] ? [{ url: `tel:${status.dialIn.numbers[0].replace(/\s+/g, '')},,${status.dialIn.pin}#`, label: x.phone(status.dialIn.pin) }] : []),
    ]
    const sameCalendar = r.calendar === cal.id && r.uid
    if (r.calendar && r.uid && !sameCalendar) await ctx.calendars.remove(r.calendar, r.uid).catch(() => undefined)
    const put = await ctx.calendars.put({
      calendar: cal.id,
      ...(sameCalendar ? { uid: r.uid! } : {}),
      event: { start, end, summary: title, ...(notes ? { description: notes } : {}), ...(rrule ? { rrule } : {}), attendees, conferences },
    })
    await ctx.db.collection('rooms').update(r.id, { calendar: cal.id, uid: put.uid })
    return { id: r.id, code: r.code, uid: put.uid }
  },
)

const planned = defineAction(
  app,
  { description: 'The calendar event of a planned meeting: its calendar, attendees and repetition, to change it', effect: 'read', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const r = await roomOf(ctx, input.id)
    if (!r.calendar || !r.uid) return { calendar: null, attendees: [] as Attendee[], rrule: null }
    await requireOwnEvent(ctx, r, await loadCalendars(ctx))
    try {
      const e = await ctx.calendars.event(r.calendar, r.uid)
      const organizer = (e.organizer ?? '').replace(/^mailto:/i, '').toLowerCase()
      const attendees: Attendee[] = e.attendees.filter((a) => a.address.toLowerCase() !== organizer).map((a) => ({ address: a.address, ...(a.name ? { name: a.name } : {}) }))
      const rrule = /\r?\nRRULE:([^\r\n]+)/.exec(e.ics)?.[1] ?? null
      return { calendar: r.calendar, attendees, rrule }
    } catch (err) {
      // Deleted in the calendar itself: planning puts it back. Any other failure must not look like an event without guests.
      if (!(err instanceof OpenBaseError) || err.status !== 404) throw err
      return { calendar: r.calendar, attendees: [] as Attendee[], rrule: null }
    }
  },
)

const suggest = defineAction(
  app,
  { description: 'People to invite: colleagues from the workspace directory and the person’s contacts matching what they typed', effect: 'read', input: { query: f.string({ required: true, maxLength: 200 }) } },
  async (input, ctx): Promise<{ items: Suggestion[] }> => {
    const q = input.query.trim()
    if (!q) return { items: [] }
    try {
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
    } catch {
      return { items: [] }
    }
  },
)

/* ---------- Deleting ---------- */

const remove = defineAction(
  app,
  { description: 'Deletes a meeting: its links stop working and a planned event is cancelled for the attendees', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const r = await writableRoom(ctx, input.id)
    if (r.host !== ctx.user.id && !cohostsOf(r).includes(ctx.user.id)) throw new OpenBaseError(403, 'forbidden', 'Only hosts delete a meeting')
    await ctx.meetings.end(target(r.id)).catch(() => undefined)
    if (r.guestInvite) await ctx.meetings.revoke({ ...target(r.id), invite: r.guestInvite }).catch(() => undefined)
    await ctx.meetings.closeDialIn(target(r.id)).catch(() => undefined)
    const cancelled = Boolean(r.calendar && r.uid)
    if (r.calendar && r.uid) await ctx.calendars.remove(r.calendar, r.uid).catch(() => undefined)
    await ctx.db.collection('rooms').update(r.id, { guestInvite: '', guestUrl: '', calendar: '', uid: '' })
    await ctx.db.collection('rooms').delete(r.id)
    return { deleted: true, cancelled }
  },
)

const restore = defineAction(
  app,
  { description: 'Brings back a deleted meeting with a new guest link', effect: 'write', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const r = (await ctx.db.collection('rooms').restore(input.id)) as unknown as Room
    if (r.guests !== false) await newGuestLink(ctx, r)
    return { id: r.id }
  },
)

/* ---------- Joining by code ---------- */

const enter = defineAction(
  app,
  {
    description: 'Opens a meeting by its code, colleague link or guest link. Returns it when the person may join; otherwise asks the app to let them in (everyone in the workspace for open meetings) or to ask the hosts',
    effect: 'write',
    input: { code: f.string({ required: true, maxLength: 500 }), ask: f.boolean() },
  },
  async (input, ctx): Promise<Enter> => {
    const code = codeFrom(input.code)
    const link = code ? null : guestUrlFrom(input.code)
    const entry: { code: string } | { link: string } | null = code ? { code } : link ? { link } : null
    if (!entry) throw new OpenBaseError(400, 'invalid', 'This is not a meeting code. It looks like abc-defg-hij.')
    const room: Record<string, string> = 'code' in entry ? { code: entry.code } : { guestUrl: entry.link }
    const found = (await ctx.db.collection('rooms').list({ where: room, limit: 1 }))[0]
    if (found) return { state: 'ready', id: found.id }
    const mine = (await ctx.db.collection('requests').list({ where: { person: ctx.user.id, ...entry }, limit: 1 }))[0]
    if (mine?.status === 'pending' && !input.ask) return { state: 'waiting' }
    if (mine?.status === 'declined' && !input.ask) return { state: 'declined' }
    const key = 'code' in entry ? entry.code : entry.link
    if (input.ask) await ctx.timers.set({ trigger: ENTER_TRIGGER, key: `enter:${key}:${ctx.user.id}`.slice(0, 200), at: new Date(), data: { ...entry, person: ctx.user.id } })
    return { state: 'asking' }
  },
)

const joinMeeting = defineAction(
  app,
  {
    description: 'Lets the person into a meeting another app keeps, e.g. one posted in a channel, for a program that runs the call itself: ready when they may join, otherwise asks like opening its link',
    effect: 'write',
    input: { meeting: f.string({ required: true, maxLength: 64 }), ask: f.boolean() },
  },
  async (input, ctx): Promise<Joined> => {
    const id = input.meeting
    const found = await ctx.db.collection('rooms').get(id).catch(() => null)
    if (found) return { id, state: 'ready', collection: 'rooms', record: found.id }
    const mine = (await ctx.db.collection('requests').list({ where: { person: ctx.user.id, room: id }, limit: 1 }))[0]
    if (mine?.status === 'pending' && !input.ask) return { id, state: 'waiting' }
    if (mine?.status === 'declined' && !input.ask) return { id, state: 'declined' }
    if (input.ask) await ctx.timers.set({ trigger: ENTER_TRIGGER, key: `enter:${id}:${ctx.user.id}`.slice(0, 200), at: new Date(), data: { room: id, person: ctx.user.id } })
    return { id, state: 'asking' }
  },
)

const enterTrigger = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Lets a colleague with the link into an open meeting, or puts their request to the hosts of a closed one' }, async (e, ctx) => {
  if (e.kind !== 'timer') return
  const data = e.data as { code?: string; link?: string; room?: string; person?: string } | undefined
  if (!data?.person) return
  const by: Record<string, string> | null = data.code ? { code: data.code } : data.link ? { guestUrl: data.link } : null
  const r = (
    data.room ? await ctx.db.collection('rooms').get(data.room).catch(() => null) : by ? (await ctx.db.collection('rooms').list({ where: by, limit: 1 }))[0] : null
  ) as unknown as Room | null | undefined
  if (!r) return
  if (r.host === data.person || cohostsOf(r).includes(data.person)) return
  const known = await ctx.db.collection('members').list({ where: { room: r.id, person: data.person }, limit: 1 })
  if (known.length) return
  if ((r.access ?? 'workspace') === 'workspace') {
    await ctx.db.collection('members').insert({ room: r.id, person: data.person }).catch(() => undefined)
    return
  }
  const asked = (await ctx.db.collection('requests').list({ where: { room: r.id, person: data.person }, limit: 1 }))[0]
  // The link the person came with, so their next look by that link finds this request.
  const link = data.link ? { link: data.link } : {}
  const req = asked
    ? await ctx.db.collection('requests').update(asked.id, { status: 'pending', ...link })
    : await ctx.db.collection('requests').insert({ room: r.id, person: data.person, code: r.code, status: 'pending', ...link })
  const who = (await names(ctx, [data.person])).get(data.person)
  await ctx.notify({ to: moderatorsOf(r), record: { collection: 'rooms', id: r.id }, ...inEveryLanguage((l) => ({ title: TEXT[l].wantsIn(who || TEXT[l].someone, r.title), body: TEXT[l].wantsInBody })), path: `/r/${r.id}`, key: `request:${req.id}:${req.version}`, group: `room:${r.id}` })
})

/* ---------- What happened ---------- */

const history = defineAction(
  app,
  { description: 'The past meetings in a room, newest first, with who took part and when', effect: 'read', input: { id: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx): Promise<{ items: SessionRow[] }> => {
    const r = await roomOf(ctx, input.id)
    const sessions = await ctx.meetings.sessions(target(r.id), { limit: 10 }).catch(() => [])
    const attendance: MeetingAttendance[][] = []
    for (const s of sessions) attendance.push(await ctx.meetings.attendance({ ...target(r.id), session: s.id }).catch(() => []))
    const byId = await names(ctx, attendance.flat().filter((a) => a.kind === 'member' && a.personId).map((a) => a.personId!))
    return {
      items: sessions.map((s, i) => ({
        id: s.id,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        peak: s.peak,
        people: (attendance[i] ?? []).map((a) => ({ personId: a.kind === 'member' ? a.personId ?? null : null, kind: a.kind, name: a.kind === 'member' && a.personId ? (byId.get(a.personId) ?? '') : '', joinedAt: a.joinedAt, leftAt: a.leftAt })),
      })),
    }
  },
)

async function keepOccupancy(e: TriggerEvent, ctx: Ctx) {
  if (e.kind !== 'meeting') return
  const status = e.event === 'ended' ? null : await ctx.meetings.status(target(e.recordId)).catch(() => null)
  const inCall = status?.participants.length ?? 0
  if (e.event === 'started') {
    const r = (await ctx.db.collection('rooms').get(e.recordId).catch(() => null)) as unknown as Room | null
    if (!r) return
    if (r.phase === 'live') {
      await ctx.db.collection('rooms').update(e.recordId, { inCall, lastUsed: e.at }).catch(() => undefined)
    } else {
      await ctx.db.collection('rooms').transition(e.recordId, 'goLive', { data: { inCall, lastUsed: e.at } }).catch(() => undefined)
    }
    return
  }
  if (e.event === 'ended') {
    const r = (await ctx.db.collection('rooms').get(e.recordId).catch(() => null)) as unknown as Room | null
    if (!r) return
    if (r.phase === 'live') {
      await ctx.db.collection('rooms').transition(e.recordId, 'goIdle', { data: { inCall: 0 } }).catch(() => undefined)
    } else {
      await ctx.db.collection('rooms').update(e.recordId, { inCall: 0 }).catch(() => undefined)
    }
    const liveCaps = (await ctx.db.collection('captures').list({ where: { room: r.id, status: 'live' }, limit: 20 }).catch(() => [])) as unknown as CaptureRecord[]
    for (const cap of liveCaps) {
      if (e.session && cap.session !== e.session) continue
      await ctx.db
        .collection('captures')
        .update(cap.id, {
          status: 'ended',
          endedAt: e.at,
          ...(cap.transcriptStatus === 'recording' ? { transcriptStatus: 'processing' } : {}),
        })
        .catch(() => undefined)
    }
    return
  }
  await ctx.db.collection('rooms').update(e.recordId, { inCall }).catch(() => undefined)
}

const occupancy = (event: 'started' | 'joined' | 'left' | 'ended') =>
  defineTrigger(app, { on: { meeting: { collection: 'rooms', event } }, as: 'app', description: 'Keeps how many people are in a meeting and when it was last used, for the start page' }, keepOccupancy)

const recorded = defineTrigger(
  app,
  { on: { meeting: { collection: 'rooms', event: 'recorded', into: 'recording' } }, as: 'app', description: 'Keeps a finished recording with its meeting and tells the hosts and whoever started it' },
  async (e, ctx) => {
    if (e.kind !== 'meeting' || !e.recording) return
    const r = (await ctx.db.collection('rooms').get(e.recordId)) as unknown as Room | null
    if (!r) return
    const to = [...new Set([...moderatorsOf(r), e.recording.startedBy].filter(Boolean))]
    if (e.recording.status !== 'done' || !e.recording.file) {
      const error = e.recording.error ?? ''
      await ctx.notify({ to, record: { collection: 'rooms', id: r.id }, ...inEveryLanguage((l) => ({ title: TEXT[l].recordingFailed(r.title), body: error })), path: `/r/${r.id}`, key: `recorded:${e.recording.id}` })
      return
    }
    await ctx.db.collection('rooms').update(r.id, { recording: e.recording.file, recordedAt: e.recording.endedAt ?? e.at })
    await ctx.notify({ to, record: { collection: 'rooms', id: r.id }, ...inEveryLanguage((l) => ({ title: TEXT[l].recordingDone(r.title), body: TEXT[l].recordingDoneBody })), path: `/recordings/${r.id}`, key: `recorded:${e.recording.id}` })
  },
)

export default createWorker(app, {
  actions: {
    home,
    create,
    scheduleMeeting,
    rescheduleMeeting,
    cancelMeeting,
    joinMeeting,
    captureMeeting,
    meetingOccurrence,
    participantSession,
    transcribers,
    allowTranscriber,
    saveCaptureSettings,
    room,
    update,
    invite,
    uninvite,
    answer,
    guestLink,
    dialIn,
    end,
    sendInvites,
    calendars,
    plan,
    planned,
    suggest,
    remove,
    restore,
    enter,
    history,
  },
  triggers: {
    [ENTER_TRIGGER]: enterTrigger,
    started: occupancy('started'),
    joined: occupancy('joined'),
    left: occupancy('left'),
    ended: occupancy('ended'),
    recorded,
    transcribed,
    transcribersCreated,
    transcribersUpdated,
    purgeOldSound,
  },
})
