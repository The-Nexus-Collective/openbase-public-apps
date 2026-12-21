import { createWorker, defineAction, defineTrigger, pageSize } from '@openbase/app-sdk/server'
import { f } from '@openbase/app-sdk'
import app, { LOCATIONS } from '../openbase.app'
import type {
  BookingAnswers,
  CalendarIdList,
  MyCalendarInfo,
  PageResult,
  PublicAddressResult,
  QuestionList,
  WeeklyHours,
} from '../shared/types'
import { validZone } from '../shared/tz'
import { bookSlot, cancelBookingRecord, listAvailableSlots, rescheduleBookingRecord } from './booking'
import { bookContractAnswer, slotsContractAnswer } from './contract-answer'
import { sendBookingReminder, syncBookingMail } from './mail'
import {
  bookingByToken,
  cleanQuestions,
  cleanStep,
  cleanWeeklyHours,
  conflict,
  eventTypeBySlug,
  forbidden,
  HANDLE,
  hostByHandle,
  hostByOwner,
  invalid,
  isUnique,
  MAX_BUSY_CALENDARS,
  MAX_TOTAL_SPAN_MINUTES,
  notFound,
  requireMember,
  siteUrl,
  SLUG,
  toEventTypeShape,
  toHostShape,
  toPublicBooking,
  toPublicHost,
  toPublicType,
  UUID,
} from './model'

// ---------------------------------------------------------------------------
// Public actions (visitors and members)

const page = defineAction(
  app,
  {
    description: 'Returns a host profile and their active booking event types (or one event type when slug is given)',
    effect: 'read',
    public: true,
    input: {
      handle: f.string({ required: true, maxLength: 40, description: "Host's public URL handle." }),
      slug: f.string({ maxLength: 60, description: 'Optional event type slug to load a single booking page.' }),
    },
  },
  async (input, ctx): Promise<PageResult> => {
    const host = await hostByHandle(ctx, input.handle)
    if (!host || !host.active) throw notFound('Booking page')
    if (input.slug) {
      const et = await eventTypeBySlug(ctx, host.id, input.slug)
      if (!et || !et.active) throw notFound('Event type')
      const pub = toPublicType(et)
      return { host: toPublicHost(host), type: pub, types: [pub] }
    }
    const list = await ctx.db.collection('eventTypes').list({
      where: { host: host.id, active: true },
      orderBy: { field: 'title', direction: 'asc' },
      limit: 100,
    })
    return { host: toPublicHost(host), types: list.map(toPublicType) }
  },
)

const slots = defineAction(
  app,
  {
    description: 'Computes live free booking slots for an event type over a date range of up to 45 days',
    effect: 'read',
    public: true,
    input: {
      handle: f.string({ required: true, maxLength: 40 }),
      slug: f.string({ required: true, maxLength: 60 }),
      from: f.string({ required: true, maxLength: 40, description: 'Start date in YYYY-MM-DD (host time zone).' }),
      to: f.string({ required: true, maxLength: 40, description: 'End date in YYYY-MM-DD (host time zone, at most 45 days after from).' }),
      token: f.string({ maxLength: 64, description: 'Optional manage token when rescheduling so the current booking does not block itself.' }),
    },
  },
  async (input, ctx) => {
    const excludeBooking = input.token ? await bookingByToken(ctx, input.token) : null
    return listAvailableSlots(ctx, { handle: input.handle, slug: input.slug, from: input.from, to: input.to, excludeBooking })
  },
)

const book = defineAction(
  app,
  {
    description: 'Books an available time slot on a host calendar, creating holds, video link if configured, and calendar invitation',
    title: 'Book time slot',
    effect: 'write',
    public: true,
    input: {
      handle: f.string({ required: true, maxLength: 40 }),
      slug: f.string({ required: true, maxLength: 60 }),
      start: f.datetime({ required: true }),
      name: f.string({ required: true, maxLength: 160 }),
      email: f.string({ required: true, maxLength: 254 }),
      message: f.text({ maxLength: 2_000 }),
      intake: f.text({ maxLength: 3000, description: 'Private context supplied by the visitor for host integrations.' }),
      hostNote: f.text({ maxLength: 1_000, description: 'Additional guest details for the host only. Omitted from the calendar and guest correspondence.' }),
      answers: f.json<BookingAnswers>({
        description: 'Answers to custom booking questions keyed by question id; strings for text/longtext/select and boolean for checkbox, e.g. {"topic":"Demo"}.',
      }),
      phone: f.string({ maxLength: 40 }),
      timeZone: f.string({ required: true, maxLength: 80 }),
      locale: f.string({ maxLength: 20 }),
      requestId: f.string({ required: true, minLength: 16, maxLength: 80, description: 'Client-generated random request id (at least 16 characters) making retries safe.' }),
    },
  },
  async (input, ctx) => bookSlot(ctx, input),
)

// Contract answers for booking@1. The page actions above keep the richer
// shapes the Booking screens read (`days`, and `token` with the booking).
const contractSlots = defineAction(
  app,
  {
    description: 'Returns free start times for a host handle and event-type slug in a range',
    effect: 'read',
    public: true,
    input: {
      handle: f.string({ required: true, maxLength: 40 }),
      slug: f.string({ required: true, maxLength: 60 }),
      from: f.datetime({ required: true }),
      to: f.datetime({ required: true }),
      token: f.string({ maxLength: 80, description: 'Optional manage token when rescheduling so the current booking does not block itself.' }),
    },
    output: {
      slots: f.list(f.datetime({ required: true })),
    },
  },
  async (input, ctx) => {
    const excludeBooking = input.token ? await bookingByToken(ctx, input.token) : null
    const result = await listAvailableSlots(ctx, { handle: input.handle, slug: input.slug, from: input.from, to: input.to, excludeBooking })
    return slotsContractAnswer(result)
  },
)

const contractBook = defineAction(
  app,
  {
    description: 'Books a free slot for a guest and puts the event on the host calendar',
    effect: 'write',
    public: true,
    input: {
      handle: f.string({ required: true, maxLength: 40 }),
      slug: f.string({ required: true, maxLength: 60 }),
      start: f.datetime({ required: true }),
      name: f.string({ required: true, maxLength: 160 }),
      email: f.string({ required: true, maxLength: 254 }),
      message: f.text({ maxLength: 2_000 }),
      phone: f.string({ maxLength: 40 }),
      timeZone: f.string({ required: true, maxLength: 80 }),
      locale: f.string({ maxLength: 20 }),
      requestId: f.string({ required: true, minLength: 16, maxLength: 80 }),
    },
    output: {
      id: f.string({ required: true }),
      manageUrl: f.string({ format: 'url', maxLength: 2000 }),
    },
  },
  async (input, ctx) => bookContractAnswer(ctx, await bookSlot(ctx, input)),
)

const intakePage = defineAction(app, {
  description: 'Lists submitted integration context and appointment status on one of the calling host’s own event types.',
  effect: 'read', api: true,
  input: {
    eventType: f.ref('eventTypes', { required: true }),
    offset: f.number({ min: 0, integer: true, required: true }),
    size: f.number({ min: 1, max: 80, integer: true }),
  },
}, async ({ eventType, offset, size }, ctx) => {
  requireMember(ctx)
  const host = await hostByOwner(ctx, ctx.user.id)
  if (!host) throw forbidden('Host access required')
  const type = await ctx.db.collection('eventTypes').get(eventType)
  if (type?.host !== host.id) throw forbidden('Host access required')
  const limit = pageSize(ctx, size ?? 80)
  const rows = await ctx.db.collection('bookings').list({
    where: { host: host.id, eventType }, orderBy: { field: 'createdAt', direction: 'asc' }, offset, limit,
  })
  const items = rows.filter(b => b.intake && b.status !== 'pending').map(b => ({
    id: b.id, start: b.start, end: b.end, status: b.status, name: b.guestName, email: b.guestEmail,
    language: b.locale, createdAt: b.createdAt, updatedAt: b.updatedAt, intake: b.intake,
  }))
  return { items, next: rows.length < limit ? null : offset + rows.length }
})

const lookup = defineAction(
  app,
  {
    description: 'Looks up a booking by its secret manage token',
    effect: 'read',
    public: true,
    input: {
      token: f.string({ required: true, maxLength: 64 }),
    },
  },
  async (input, ctx) => {
    const booking = await bookingByToken(ctx, input.token)
    if (!booking) throw notFound('Booking')
    const [eventType, host] = await Promise.all([
      ctx.db.collection('eventTypes').get(booking.eventType),
      ctx.db.collection('hosts').get(booking.host),
    ])
    if (!eventType || !host) throw notFound('Booking')
    return toPublicBooking(booking, eventType, host)
  },
)

const cancel = defineAction(
  app,
  {
    description: 'Cancels a booking using the guest manage token, removes the calendar event, and releases its slot holds',
    title: 'Cancel booking',
    effect: 'write',
    public: true,
    input: {
      token: f.string({ required: true, maxLength: 64 }),
      reason: f.text({ maxLength: 1_000 }),
    },
  },
  async (input, ctx) => {
    const booking = await bookingByToken(ctx, input.token)
    if (!booking) throw notFound('Booking')
    return cancelBookingRecord(ctx, booking, 'guest', input.reason)
  },
)

const reschedule = defineAction(
  app,
  {
    description: 'Moves a confirmed booking to a new available start time using the guest manage token',
    title: 'Reschedule booking',
    effect: 'write',
    public: true,
    input: {
      token: f.string({ required: true, maxLength: 64 }),
      start: f.datetime({ required: true }),
    },
  },
  async (input, ctx) => {
    const booking = await bookingByToken(ctx, input.token)
    if (!booking) throw notFound('Booking')
    return rescheduleBookingRecord(ctx, booking, input.token, input.start)
  },
)

// ---------------------------------------------------------------------------
// Member actions

const myCalendars = defineAction(
  app,
  {
    description: 'Lists the signed-in member own calendars, subscribed ones included, together with which ones are lent to Booking',
    effect: 'read',
    input: {},
  },
  async (_input, ctx): Promise<MyCalendarInfo[]> => {
    requireMember(ctx)
    const [mine, lent] = await Promise.all([ctx.calendars.calendars(), ctx.calendars.app.calendars()])
    const lentById = new Map(lent.map((c) => [c.id, c.access]))
    return mine
      .filter((c) => c.access === 'owner')
      .map((c) => ({
        id: c.id,
        account: c.account,
        accountName: c.accountName,
        name: c.name,
        color: c.color,
        isDefault: c.isDefault,
        addresses: c.addresses,
        canSend: c.canSend,
        readOnly: c.readOnly,
        subscribed: Boolean(c.subscription),
        lent: lentById.get(c.id) ?? null,
      }))
  },
)

const saveHost = defineAction(
  app,
  {
    description: 'Creates or updates the signed-in member booking host profile (handle, display name, time zone, calendars, active state)',
    title: 'Save host profile',
    effect: 'write',
    input: {
      handle: f.string({ required: true, maxLength: 40 }),
      name: f.string({ required: true, maxLength: 120 }),
      timeZone: f.string({ required: true, maxLength: 80 }),
      calendar: f.string({ maxLength: 64 }),
      busyCalendars: f.json<CalendarIdList>({
        description: 'Array of additional calendar UUIDs lent at busy level whose events block slots, e.g. ["uuid-1"].',
      }),
      active: f.boolean(),
    },
  },
  async (input, ctx) => {
    requireMember(ctx)
    const handle = input.handle.trim().toLowerCase()
    const name = input.name.trim().slice(0, 120)
    const timeZone = input.timeZone.trim()
    const calendar = input.calendar?.trim() || null
    const issues: string[] = []
    if (!HANDLE.test(handle)) issues.push('handle: 3 to 40 lowercase letters, digits and hyphens')
    if (!name) issues.push('name: required')
    if (!validZone(timeZone)) issues.push('timeZone: valid IANA time zone')
    if (calendar && !UUID.test(calendar)) issues.push('calendar: valid calendar UUID')

    let busyCalendars: string[] = []
    if (input.busyCalendars !== undefined && input.busyCalendars !== null) {
      if (!Array.isArray(input.busyCalendars)) {
        issues.push('busyCalendars: array of calendar UUIDs')
      } else {
        const seen = new Set<string>()
        for (const id of input.busyCalendars) {
          if (typeof id !== 'string' || !UUID.test(id.trim())) {
            issues.push('busyCalendars: every entry must be a calendar UUID')
            break
          }
          const clean = id.trim()
          if (!seen.has(clean)) {
            seen.add(clean)
            busyCalendars.push(clean)
          }
        }
        if (busyCalendars.length > MAX_BUSY_CALENDARS) issues.push(`busyCalendars: at most ${MAX_BUSY_CALENDARS} calendars`)
      }
    }
    if (issues.length) throw invalid('Please check the host settings', issues)

    // Only calendars the member owns: grants of colleagues lend their calendars to the same app.
    const wanted = [...(calendar ? [calendar] : []), ...busyCalendars]
    if (wanted.length) {
      const own = new Map((await ctx.calendars.calendars()).filter((c) => c.access === 'owner').map((c) => [c.id, c]))
      if (wanted.some((id) => !own.has(id))) throw invalid('Please check the host settings', ['calendar: one of your own calendars'])
      // A subscribed calendar is written by its feed: it can block times, never receive bookings.
      if (calendar && own.get(calendar)!.readOnly) throw invalid('Please check the host settings', ['calendar: a calendar bookings can be written into'])
    }

    const existing = await hostByOwner(ctx, ctx.user.id)
    const data = {
      handle,
      name,
      timeZone,
      calendar,
      busyCalendars,
      active: input.active ?? existing?.active ?? true,
    }

    try {
      const saved = existing
        ? await ctx.db.collection('hosts').update(existing.id, data)
        : await ctx.db.collection('hosts').insert({ owner: ctx.user.id, ...data })
      return { host: toHostShape(saved) }
    } catch (err) {
      if (isUnique(err)) throw conflict('handle_taken', 'This booking handle is already taken')
      throw err
    }
  },
)

const saveEventType = defineAction(
  app,
  {
    description: 'Creates or updates one of the signed-in member booking event types',
    title: 'Save event type',
    effect: 'write',
    input: {
      id: f.string({ maxLength: 40, description: 'Existing event type id to update; omit to create a new one.' }),
      title: f.string({ required: true, maxLength: 120 }),
      slug: f.string({ required: true, maxLength: 60 }),
      description: f.text({ maxLength: 2_000 }),
      duration: f.number({ required: true, integer: true, min: 5, max: 480 }),
      bufferBefore: f.number({ integer: true, min: 0, max: 240 }),
      bufferAfter: f.number({ integer: true, min: 0, max: 240 }),
      notice: f.number({ integer: true, min: 0, max: 43_200 }),
      horizon: f.number({ integer: true, min: 1, max: 365 }),
      step: f.number({ integer: true, min: 5, max: 60 }),
      hours: f.json<WeeklyHours>({
        description: 'Weekly availability windows keyed by weekday 0 (Sunday) to 6 (Saturday) in host time zone, e.g. {"1":[{"start":"09:00","end":"17:00"}]}.',
      }),
      location: f.enum(LOCATIONS),
      place: f.text({ maxLength: 500 }),
      questions: f.json<QuestionList>({
        description: 'Up to 10 custom form questions: [{ id, label, type: "text"|"longtext"|"select"|"checkbox", required, options? }].',
      }),
      reminder: f.number({ integer: true, min: 0, max: 43_200 }),
      color: f.string({ maxLength: 32 }),
      active: f.boolean(),
    },
  },
  async (input, ctx) => {
    requireMember(ctx)
    const title = input.title.trim().slice(0, 120)
    const slug = input.slug.trim().toLowerCase()
    const issues: string[] = []
    if (!title) issues.push('title: required')
    if (!SLUG.test(slug)) issues.push('slug: lowercase letters, digits and hyphens (1 to 60 characters)')

    const bufferBefore = input.bufferBefore ?? 0
    const bufferAfter = input.bufferAfter ?? 0
    if (input.duration + bufferBefore + bufferAfter > MAX_TOTAL_SPAN_MINUTES) {
      issues.push(`duration + bufferBefore + bufferAfter: at most ${MAX_TOTAL_SPAN_MINUTES} minutes`)
    }
    if (issues.length) throw invalid('Please check the event type settings', issues)

    const step = cleanStep(input.step)
    const hours = cleanWeeklyHours(input.hours)
    const questions = cleanQuestions(input.questions)

    const patch = {
      title,
      slug,
      description: input.description?.trim().slice(0, 2_000) || null,
      duration: input.duration,
      bufferBefore,
      bufferAfter,
      notice: input.notice ?? 60,
      horizon: input.horizon ?? 60,
      step,
      hours,
      location: input.location ?? 'video',
      place: input.place?.trim().slice(0, 500) || null,
      questions,
      reminder: input.reminder ?? 60,
      color: input.color?.trim().slice(0, 32) || null,
      active: input.active ?? true,
    }

    if (input.id) {
      const existing = await ctx.db.collection('eventTypes').get(input.id)
      if (!existing) throw notFound('Event type')
      const access = await ctx.db.collection('eventTypes').can(existing.id)
      if (!access.write) throw forbidden('You cannot edit this event type')
      try {
        const saved = await ctx.db.collection('eventTypes').update(existing.id, patch)
        return { eventType: toEventTypeShape(saved) }
      } catch (err) {
        if (isUnique(err)) throw conflict('slug_taken', 'Another event type already uses this slug')
        throw err
      }
    }

    const host = await hostByOwner(ctx, ctx.user.id)
    if (!host) throw invalid('Set up your host profile first before creating an event type', ['host: required'])
    try {
      const saved = await ctx.db.collection('eventTypes').insert({ host: host.id, ...patch })
      return { eventType: toEventTypeShape(saved) }
    } catch (err) {
      if (isUnique(err)) throw conflict('slug_taken', 'Another event type already uses this slug')
      throw err
    }
  },
)

const deleteEventType = defineAction(
  app,
  {
    description: 'Deletes an event type owned by the signed-in member if it has no bookings',
    title: 'Delete event type',
    effect: 'write',
    input: {
      id: f.string({ required: true, maxLength: 40 }),
    },
  },
  async (input, ctx) => {
    requireMember(ctx)
    const existing = await ctx.db.collection('eventTypes').get(input.id)
    if (!existing) throw notFound('Event type')
    const access = await ctx.db.collection('eventTypes').can(existing.id)
    if (!access.write) throw forbidden('You cannot delete this event type')
    const count = await ctx.db.collection('bookings').count({ eventType: existing.id })
    if (count > 0) throw conflict('has_bookings', 'This event type has bookings; deactivate it instead of deleting')
    await ctx.db.collection('eventTypes').delete(existing.id)
    return { deleted: true }
  },
)

const cancelBooking = defineAction(
  app,
  {
    description: 'Cancels a guest booking on behalf of the host, removes the calendar event, releases holds, and notifies the guest',
    title: 'Cancel guest booking',
    effect: 'write',
    input: {
      booking: f.string({ required: true, maxLength: 40 }),
      reason: f.text({ maxLength: 1_000 }),
    },
  },
  async (input, ctx) => {
    requireMember(ctx)
    const booking = await ctx.db.collection('bookings').get(input.booking)
    if (!booking) throw notFound('Booking')
    const access = await ctx.db.collection('bookings').can(booking.id)
    if (!access.write) throw forbidden('You cannot cancel this booking')
    return cancelBookingRecord(ctx, booking, 'host', input.reason)
  },
)

const publicAddress = defineAction(
  app,
  {
    description: 'Returns the workspace public base URL configured for Booking links',
    effect: 'read',
    input: {},
  },
  async (_input, ctx): Promise<PublicAddressResult> => {
    requireMember(ctx)
    return { url: await siteUrl(ctx) }
  },
)

// ---------------------------------------------------------------------------
// Triggers and reminder timer

const bookingOnCreate = defineTrigger(
  app,
  { on: { collection: 'bookings', event: 'created' }, as: 'app', description: 'Mails a guest when a confirmed booking is created' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    await syncBookingMail(ctx, event.recordId)
  },
)

const bookingOnUpdate = defineTrigger(
  app,
  { on: { collection: 'bookings', event: 'updated' }, as: 'app', description: 'Mails a guest and notifies the host when a booking is confirmed, rescheduled or cancelled' },
  async (event, ctx) => {
    if (event.kind !== 'record') return
    await syncBookingMail(ctx, event.recordId)
  },
)

const remind = defineTrigger(
  app,
  { on: { timer: true }, as: 'app', description: 'Sends a reminder mail to the guest before their confirmed booking starts' },
  async (event, ctx) => {
    if (event.kind !== 'timer') return
    const data = event.data as { booking?: string; start?: string } | null
    if (!data?.booking || !data.start) return
    await sendBookingReminder(ctx, data.booking, data.start)
  },
)

export default createWorker(app, {
  actions: {
    page,
    slots,
    book,
    contractSlots,
    contractBook,
    intakePage,
    lookup,
    cancel,
    reschedule,
    myCalendars,
    saveHost,
    saveEventType,
    deleteEventType,
    cancelBooking,
    publicAddress,
  },
  triggers: {
    bookingOnCreate,
    bookingOnUpdate,
    remind,
  },
})
