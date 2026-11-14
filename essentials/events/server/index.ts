import { createWorker, defineAction, defineTrigger, OpenBaseError } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import type { FileRef } from '@openbase/app-sdk'
import app, { LOCALES } from '../openbase.app'
import { DESIGN_STALE_MS } from '../shared/doc'
import type { Answers } from '../shared/doc'
import { parseSenders } from '../shared/settings'
import { starterDoc } from '../shared/starter'
import { runDesign } from './designer'
import { sendReminder, syncMail } from './mail'
import { SLUG, TOKEN, availability, conflict, invalid, isUnique, requireOrganizer, landingModel, listAll, loadSettings, normalizeEmail, notFound, requireEvent, slugify } from './model'
import type { Ctx, EventRecord, ReservationRecord } from './model'
import { toCsv } from './csv'
import { pages } from './pages'
import { ATTEMPTS, byToken, cancelReservation, fillFromWaitlist, guestsOf, reserve, versionConflict } from './reserve'

const REMINDER_HOURS = 24
const REMINDER_BATCH = 50
const MAX_PICTURES = 6

async function publishedEvent(ctx: Ctx, id: string): Promise<EventRecord> {
  const event = await ctx.db.collection('events').get(id)
  if (!event || (ctx.user.role === 'visitor' && !event.published)) throw notFound('Event')
  return event
}

async function nextVersion(ctx: Ctx, event: string): Promise<number> {
  const [last] = await ctx.db.collection('designs').list({ where: { event }, orderBy: { field: 'number', direction: 'desc' }, limit: 1 })
  return (last?.number ?? 0) + 1
}

async function insertDesign(ctx: Ctx, data: { event: string; instruction: string; focus?: string | null; status: 'working' | 'ready'; doc?: EventRecord['page'] | null; reply?: string | null }) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const number = await nextVersion(ctx, data.event)
    try {
      return await ctx.db.collection('designs').insert({ ...data, number })
    } catch (err) {
      if (!isUnique(err) || attempt === 2) throw err
    }
  }
  throw conflict('Could not number the version')
}

// ---------------------------------------------------------------------------
// What visitors may do

const page = defineAction(
  app,
  { description: 'The page of a published event, with its tickets and seats left', effect: 'read', public: true, input: { slug: f.string({ required: true, maxLength: 80 }) } },
  async (input, ctx) => {
    const [event] = await ctx.db.collection('events').list({ where: { slug: input.slug, ...(ctx.user.role === 'visitor' ? { published: true } : {}) }, limit: 1 })
    if (!event) throw notFound('Event')
    return { model: await landingModel(ctx, event, new Date()) }
  },
)

const reserveAction = defineAction(
  app,
  {
    description: 'Reserves seats for a guest of an event, or puts them on the waiting list',
    effect: 'write',
    public: true,
    input: {
      event: f.string({ required: true, maxLength: 40 }),
      ticket: f.string({ required: true, maxLength: 40 }),
      name: f.string({ required: true, maxLength: 120 }),
      email: f.string({ required: true, maxLength: 254 }),
      seats: f.number({ integer: true, min: 1, max: 10 }),
      answers: f.json<Answers>({ description: 'Answers to the questions of the event\'s form, by question id (see the page action: doc.form.questions); text and choice answers are strings, checkboxes true, e.g. {"diet": "Vegetarian", "newsletter": true}.' }),
      consent: f.boolean(),
      locale: f.string({ maxLength: 20 }),
    },
  },
  async (input, ctx) => {
    const r = await reserve(ctx, input)
    return { status: r.status, code: r.code, token: r.token, again: r.again }
  },
)

const lookup = defineAction(
  app,
  { description: "A guest's reservation, by the secret of their link", effect: 'read', public: true, input: { token: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const r = TOKEN.test(input.token) ? await byToken(ctx, input.token) : null
    if (!r) throw notFound('Reservation')
    const event = await requireEvent(ctx, r.event)
    const ticket = await ctx.db.collection('ticketTypes').get(r.ticketType)
    return {
      reservation: { name: r.name, seats: r.seats, status: r.status, code: r.status === 'cancelled' ? null : r.code, ticket: ticket?.name ?? null, checkedIn: !!r.checkedInAt, locale: r.locale },
      event: { title: event.title, slug: event.slug, startsAt: event.startsAt, endsAt: event.endsAt ?? null, timeZone: event.timeZone ?? null, venue: event.venue ?? null, address: event.address ?? null, language: event.language, past: new Date(event.endsAt ?? event.startsAt).getTime() < Date.now() },
    }
  },
)

const cancel = defineAction(
  app,
  { description: 'Cancels a reservation by the secret of the guest’s link; freed seats go to the waiting list', effect: 'write', public: true, input: { token: f.string({ required: true, maxLength: 64 }) } },
  async (input, ctx) => {
    const r = TOKEN.test(input.token) ? await byToken(ctx, input.token) : null
    if (!r) throw notFound('Reservation')
    if (r.checkedInAt) throw new OpenBaseError(409, 'checked_in', 'A checked-in reservation cannot be cancelled')
    const updated = await cancelReservation(ctx, r, 'guest')
    return { status: updated.status }
  },
)

const resendLink = defineAction(
  app,
  {
    description: 'Sends a guest their reservation link again; answers the same whether the address has a reservation or not',
    effect: 'write',
    public: true,
    input: { event: f.string({ required: true, maxLength: 40 }), email: f.string({ required: true, maxLength: 254 }) },
  },
  async (input, ctx) => {
    const event = await publishedEvent(ctx, input.event)
    const [r] = await ctx.db.collection('reservations').list({ where: { event: event.id, email: normalizeEmail(input.email) }, limit: 1 })
    if (r && r.status !== 'cancelled') await ctx.db.collection('reservations').update(r.id, { resentAt: new Date().toISOString() })
    return { ok: true }
  },
)

// ---------------------------------------------------------------------------
// What organizers do

const createEvent = defineAction(
  app,
  {
    description: 'Creates an event with one ticket and a first page; with a brief the designer agent starts on the page at once',
    effect: 'write',
    input: {
      title: f.string({ required: true, maxLength: 160 }),
      startsAt: f.datetime({ required: true }),
      endsAt: f.datetime(),
      timeZone: f.string({ maxLength: 60 }),
      venue: f.string({ maxLength: 160 }),
      address: f.text({ maxLength: 500 }),
      language: f.enum(LOCALES, { required: true }),
      capacity: f.number({ integer: true, min: 0, max: 100_000 }),
      organizer: f.string({ maxLength: 160 }),
      brief: f.text({ maxLength: 4_000 }),
    },
  },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    if (input.endsAt && new Date(input.endsAt).getTime() < new Date(input.startsAt).getTime()) throw invalid('The event ends before it starts', ['endsAt: after startsAt'])
    const base = slugify(input.title)
    let event: EventRecord | null = null
    for (let n = 1; !event && n < 50; n++) {
      const slug = n === 1 ? base : `${base.slice(0, 56)}-${n}`
      try {
        event = await ctx.db.collection('events').insert({
          title: input.title,
          slug,
          startsAt: input.startsAt,
          endsAt: input.endsAt ?? null,
          timeZone: input.timeZone ?? 'Europe/Berlin',
          venue: input.venue ?? null,
          address: input.address ?? null,
          language: input.language,
          organizer: input.organizer ?? null,
          registration: 'open',
          waitlist: true,
          maxSeats: 1,
          published: false,
          page: starterDoc(input.language),
          pageVersion: 1,
        })
      } catch (err) {
        if (!isUnique(err)) throw err
      }
    }
    if (!event) throw conflict('No free address for this title')
    await ctx.db.collection('ticketTypes').insert({ event: event.id, position: 0, name: { en: 'Admission', de: 'Eintritt', pl: 'Wstęp', nb: 'Inngang' }[input.language], capacity: input.capacity ?? 100 })
    await insertDesign(ctx, { event: event.id, instruction: '—', status: 'ready', doc: starterDoc(input.language), reply: null })
    const brief = input.brief?.trim()
    if (brief) await insertDesign(ctx, { event: event.id, instruction: brief, status: 'working' })
    return { id: event.id, slug: event.slug }
  },
)

const ask = defineAction(
  app,
  {
    description: 'Tells the designer agent what the page should look like or say; it answers with a new version of the page',
    effect: 'write',
    input: {
      event: f.string({ required: true, maxLength: 40 }),
      instruction: f.text({ required: true, maxLength: 4_000 }),
      focus: f.string({ maxLength: 300 }),
      pictures: f.json<FileRef[]>({ description: 'Pictures the organizer attached; they become pictures of the event, described by the instruction.' }),
    },
  },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const event = await requireEvent(ctx, input.event)
    const instruction = input.instruction.trim()
    if (!instruction) throw invalid('Say what the page should be like', ['instruction: required'])
    const working = await ctx.db.collection('designs').list({ where: { event: event.id, status: 'working' }, limit: 20 })
    const stale = working.filter((d) => Date.now() - new Date(d.createdAt).getTime() > DESIGN_STALE_MS)
    for (const d of stale) await ctx.db.collection('designs').update(d.id, { status: 'failed', error: 'timeout' })
    if (working.length > stale.length) throw new OpenBaseError(409, 'busy', 'The designer is still working on the last request')
    const pictures = Array.isArray(input.pictures) ? input.pictures.slice(0, MAX_PICTURES) : []
    for (const file of pictures) {
      if (!file || typeof file.id !== 'string' || !/^image\//.test(String(file.contentType))) throw invalid('Only pictures can be attached', ['pictures: images'])
      await ctx.db.collection('assets').insert({ event: event.id, file, note: instruction.slice(0, 300), source: 'upload' })
    }
    const focus = input.focus && /^\d+(\.\d+){0,40}$/.test(input.focus) ? input.focus : null
    const design = await insertDesign(ctx, { event: event.id, instruction, focus, status: 'working' })
    return { design: design.id, version: design.number }
  },
)

const restore = defineAction(
  app,
  { description: 'Makes an earlier version of the page the newest one again', effect: 'write', input: { event: f.string({ required: true, maxLength: 40 }), version: f.number({ required: true, integer: true, min: 1 }) } },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const [old] = await ctx.db.collection('designs').list({ where: { event: input.event, number: input.version }, limit: 1 })
    if (!old?.doc || old.status !== 'ready') throw notFound('Version')
    const event = await requireEvent(ctx, input.event)
    const design = await insertDesign(ctx, { event: event.id, instruction: `↺ ${input.version}`, status: 'ready', doc: old.doc, reply: null })
    if (!event.published) await ctx.db.collection('events').update(event.id, { page: old.doc, pageVersion: design.number })
    return { design: design.id, version: design.number }
  },
)

const goLive = defineAction(
  app,
  {
    description: 'Puts a version of the page live and publishes the event, or takes the event offline',
    effect: 'write',
    input: { event: f.string({ required: true, maxLength: 40 }), version: f.number({ integer: true, min: 1 }), published: f.boolean({ required: true }) },
  },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const event = await requireEvent(ctx, input.event)
    if (!input.published) {
      await ctx.db.collection('events').update(event.id, { published: false })
      return { published: false, version: event.pageVersion ?? null }
    }
    let patch: Partial<EventRecord> = { published: true }
    if (input.version) {
      const [d] = await ctx.db.collection('designs').list({ where: { event: event.id, number: input.version }, limit: 1 })
      if (!d?.doc || d.status !== 'ready') throw notFound('Version')
      patch = { ...patch, page: d.doc, pageVersion: d.number }
    }
    if (!SLUG.test(event.slug)) throw invalid('The address of the event is not valid', ['slug: lowercase letters, digits and hyphens'])
    await ctx.db.collection('events').update(event.id, patch)
    return { published: true, version: patch.pageVersion ?? event.pageVersion ?? null }
  },
)

const preview = defineAction(
  app,
  { description: 'The page of an event as a version of it would look now, for the editor', effect: 'read', input: { event: f.string({ required: true, maxLength: 40 }), version: f.number({ integer: true, min: 1 }) } },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const event = await requireEvent(ctx, input.event)
    let doc = event.page ?? null
    if (input.version) {
      const [d] = await ctx.db.collection('designs').list({ where: { event: event.id, number: input.version }, limit: 1 })
      if (d?.doc) doc = d.doc
    }
    return { model: await landingModel(ctx, event, new Date(), { doc }) }
  },
)

function guestRow(r: ReservationRecord, tickets: Map<string, string>) {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    seats: r.seats,
    status: r.status,
    code: r.code,
    ticket: tickets.get(r.ticketType) ?? '',
    answers: r.answers ?? {},
    checkedInAt: r.checkedInAt ?? null,
    mailState: r.mailState ?? null,
    createdAt: r.createdAt,
  }
}

const guests = defineAction(
  app,
  { description: 'The guests of an event with the seats booked, waiting and checked in', effect: 'read', input: { event: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const event = await requireEvent(ctx, input.event)
    const all = await guestsOf(ctx, event.id)
    const ticketList = await ctx.db.collection('ticketTypes').list({ where: { event: event.id }, limit: 50 })
    const tickets = new Map(ticketList.map((t) => [t.id, t.name]))
    const { tickets: avail } = await availability(ctx, event, new Date())
    const seats = (status: ReservationRecord['status']) => all.filter((r) => r.status === status).reduce((n, r) => n + r.seats, 0)
    return {
      guests: all.map((r) => guestRow(r, tickets)),
      totals: {
        confirmed: seats('confirmed'),
        waitlisted: seats('waitlisted'),
        cancelled: seats('cancelled'),
        checkedIn: all.filter((r) => r.status === 'confirmed' && r.checkedInAt).reduce((n, r) => n + r.seats, 0),
        capacity: ticketList.filter((t) => !t.hidden).reduce((n, t) => n + t.capacity, 0),
        notMailed: all.filter((r) => r.mailState && r.mailState !== 'sent' && r.mailState !== 'pending').length,
      },
      tickets: ticketList.map((t) => ({ id: t.id, name: t.name, capacity: t.capacity, hidden: !!t.hidden, available: avail.find((a) => a.id === t.id)?.available ?? null })),
      questions: (event.page ?? starterDoc(event.language)).form.questions.map((q) => ({ id: q.id, label: q.label })),
    }
  },
)

async function organizerReservation(ctx: Ctx, id: string): Promise<ReservationRecord> {
  const r = await ctx.db.collection('reservations').get(id)
  if (!r) throw notFound('Reservation')
  return r
}

const organizerCancel = defineAction(
  app,
  { description: "Cancels a guest's reservation for them; the guest is told by mail", effect: 'write', input: { reservation: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const r = await cancelReservation(ctx, await organizerReservation(ctx, input.reservation), 'organizer')
    return { status: r.status }
  },
)

const resendConfirmation = defineAction(
  app,
  { description: 'Sends a guest the mail of their reservation again', effect: 'write', input: { reservation: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const r = await organizerReservation(ctx, input.reservation)
    if (r.status === 'cancelled') throw invalid('The reservation is cancelled')
    await ctx.db.collection('reservations').update(r.id, { resentAt: new Date().toISOString() })
    return { ok: true }
  },
)

const checkIn = defineAction(
  app,
  {
    description: 'Checks a guest in at the entrance by the code of their reservation',
    effect: 'write',
    input: { event: f.string({ required: true, maxLength: 40 }), code: f.string({ required: true, maxLength: 20 }) },
  },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const raw = input.code.toUpperCase().replace(/[^A-Z0-9]/g, '')
    const code = raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : input.code.trim().toUpperCase()
    for (let attempt = 0; ; attempt++) {
      const [r] = await ctx.db.collection('reservations').list({ where: { code }, limit: 1 })
      if (!r || r.event !== input.event) return { result: 'not_found' as const, name: null, seats: null, ticket: null, checkedInAt: null, reservation: null }
      const ticket = await ctx.db.collection('ticketTypes').get(r.ticketType)
      const base = { name: r.name, seats: r.seats, ticket: ticket?.name ?? null, reservation: r.id }
      if (r.status !== 'confirmed') return { result: r.status, ...base, checkedInAt: null }
      if (r.checkedInAt) return { result: 'already' as const, ...base, checkedInAt: r.checkedInAt }
      const at = new Date().toISOString()
      try {
        await ctx.db.collection('reservations').update(r.id, { checkedInAt: at }, { expectedVersion: r.version })
        return { result: 'ok' as const, ...base, checkedInAt: at }
      } catch (err) {
        // The mail triggers write the same reservation; read it again rather than refuse the guest at the door.
        if (!versionConflict(err) || attempt >= ATTEMPTS - 1) throw err
      }
    }
  },
)

const undoCheckIn = defineAction(
  app,
  { description: 'Takes back a check-in made by mistake', effect: 'write', input: { reservation: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const r = await organizerReservation(ctx, input.reservation)
    await ctx.db.collection('reservations').update(r.id, { checkedInAt: null })
    return { ok: true }
  },
)


const exportGuests = defineAction(
  app,
  { description: 'Exports the guest list of an event as a CSV file for the person asking', effect: 'write', input: { event: f.string({ required: true, maxLength: 40 }) } },
  async (input, ctx) => {
    await requireOrganizer(ctx)
    const event = await requireEvent(ctx, input.event)
    const all = await guestsOf(ctx, event.id)
    const ticketList = await ctx.db.collection('ticketTypes').list({ where: { event: event.id }, limit: 50 })
    const tickets = new Map(ticketList.map((t) => [t.id, t.name]))
    const questions = (event.page ?? starterDoc(event.language)).form.questions
    const header = ['Name', 'Email', 'Ticket', 'Seats', 'Status', 'Code', 'Checked in', 'Reserved', ...questions.map((q) => q.label)]
    const rows = all.map((r) => [r.name, r.email, tickets.get(r.ticketType) ?? '', r.seats, r.status, r.code, r.checkedInAt ?? '', r.createdAt, ...questions.map((q) => r.answers?.[q.id] ?? '')])
    const csv = toCsv([header, ...rows])
    const file = await ctx.files.upload({ collection: 'exports', field: 'file', name: `${event.slug}-guests.csv`, contentType: 'text/csv' }, new TextEncoder().encode(csv))
    const record = await ctx.db.collection('exports').insert({ event: event.id, file, requestedBy: ctx.user.id })
    return { id: record.id, file }
  },
)

const settingsAction = defineAction(
  app,
  { description: 'The settings of the app and the shared mailboxes it found it can send from', effect: 'read' },
  async (_input, ctx) => {
    const settings = await loadSettings(ctx)
    return { settings, mailboxes: parseSenders(settings?.senders), checkedAt: settings?.checkedAt ?? null }
  },
)

const checkMail = defineAction(
  app,
  { description: 'Has the app check again which shared mailboxes it can send from', effect: 'write' },
  async (_input, ctx) => {
    await requireOrganizer(ctx)
    const settings = await loadSettings(ctx)
    if (settings) await ctx.db.collection('settings').update(settings.id, { checkedAt: null })
    else await ctx.db.collection('settings').insert({ scope: 'site', checkedAt: null })
    return { checking: true }
  },
)

// ---------------------------------------------------------------------------
// What the app does on its own

/** Only the app sees the shared mailboxes it is a member of, so it looks itself when a check is due. */
async function checkSenders(ctx: Ctx, id: string): Promise<void> {
  const settings = await ctx.db.collection('settings').get(id)
  if (!settings || settings.checkedAt) return
  let senders: string[] = []
  try {
    senders = (await ctx.mailboxes.accounts()).filter((a) => a.kind === 'shared' && a.canSend).map((a) => `${a.name.replace(/[:\n]/g, ' ')}: ${a.addresses.join(', ')}`)
  } catch {
    senders = []
  }
  await ctx.db.collection('settings').update(settings.id, { senders: senders.join('\n') || null, checkedAt: new Date().toISOString() })
}

const sendersOnCreate = defineTrigger(app, { on: { collection: 'settings', event: 'created' }, as: 'app', description: 'Notes which shared mailboxes the app can send from' }, async (event, ctx) => {
  if (event.kind === 'record') await checkSenders(ctx, event.recordId)
})

const sendersOnUpdate = defineTrigger(app, { on: { collection: 'settings', event: 'updated' }, as: 'app', description: 'Checks the shared mailboxes again when a check is due' }, async (event, ctx) => {
  if (event.kind === 'record') await checkSenders(ctx, event.recordId)
})

const design = defineTrigger(app, { on: { collection: 'designs', event: 'created' }, as: 'app', description: 'The designer agent works on a new request' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  await runDesign(ctx, event.recordId)
})

const mailOnCreate = defineTrigger(app, { on: { collection: 'reservations', event: 'created' }, as: 'app', description: 'Mails a new reservation and tells the organizers' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  await syncMail(ctx, event.recordId)
  const r = await ctx.db.collection('reservations').get(event.recordId)
  const settings = await loadSettings(ctx)
  if (!r || !settings?.notify?.length) return
  const e = await ctx.db.collection('events').get(r.event)
  if (!e) return
  await ctx.notify({
    to: settings.notify,
    record: { collection: 'events', id: e.id },
    title: e.title,
    body: `${r.status === 'confirmed' ? '+' : '…'} ${r.seats} · ${r.name}`,
    path: `/events/${e.id}?view=guests`,
    key: `reservation:${r.id}`,
    group: `event:${e.id}`,
    quiet: true,
  })
})

const mailOnUpdate = defineTrigger(app, { on: { collection: 'reservations', event: 'updated' }, as: 'app', description: 'Mails a guest when their reservation changes' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  await syncMail(ctx, event.recordId)
})

const waitlist = defineTrigger(app, { on: { collection: 'ticketTypes', event: 'updated' }, as: 'app', description: 'Gives seats added to a ticket to the waiting list' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  await fillFromWaitlist(ctx, event.recordId)
})

const schedule = defineTrigger(app, { on: { collection: 'events', event: 'updated' }, as: 'app', description: 'Plans the reminder mail a day before the event' }, async (event, ctx) => {
  if (event.kind !== 'record') return
  const e = await ctx.db.collection('events').get(event.recordId)
  const key = `remind:${event.recordId}`
  if (!e || !e.published) {
    await ctx.timers.cancel({ trigger: 'remind', key })
    return
  }
  const at = new Date(new Date(e.startsAt).getTime() - REMINDER_HOURS * 3_600_000)
  if (at.getTime() <= Date.now()) return
  await ctx.timers.set({ trigger: 'remind', key, at, data: { event: e.id, startsAt: e.startsAt } })
})

const remind = defineTrigger(app, { on: { timer: true }, as: 'app', description: 'Reminds confirmed guests a day before the event' }, async (event, ctx) => {
  if (event.kind !== 'timer') return
  const data = event.data as { event?: string; startsAt?: string; round?: number } | null
  if (!data?.event || !data.startsAt) return
  const e = await ctx.db.collection('events').get(data.event)
  if (!e || !e.published || e.startsAt !== data.startsAt || new Date(e.startsAt).getTime() < Date.now()) return
  const due = (await listAll(ctx, 'reservations', { event: e.id, status: 'confirmed' })).filter((r) => r.remindedFor !== e.startsAt)
  for (const r of due.slice(0, REMINDER_BATCH)) {
    const state = await sendReminder(ctx, r, e.startsAt)
    if (state === 'sent' || state === 'suppressed') await ctx.db.collection('reservations').update(r.id, { remindedFor: e.startsAt })
  }
  const round = (data.round ?? 0) + 1
  if (due.length > REMINDER_BATCH && round < 100) {
    await ctx.timers.set({ trigger: 'remind', key: `remind:${e.id}:${round}`, at: new Date(Date.now() + 60_000), data: { ...data, round } })
  }
})

export default createWorker(app, {
  actions: {
    page,
    reserve: reserveAction,
    lookup,
    cancel,
    resendLink,
    createEvent,
    ask,
    restore,
    goLive,
    preview,
    guests,
    organizerCancel,
    resendConfirmation,
    checkIn,
    undoCheckIn,
    exportGuests,
    settings: settingsAction,
    checkMail,
  },
  triggers: { sendersOnCreate, sendersOnUpdate, design, mailOnCreate, mailOnUpdate, waitlist, schedule, remind },
  pages,
})
