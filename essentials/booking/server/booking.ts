import type { CalendarEvent } from '@openbase/app-sdk/server'
import type { BookingAnswers, BookResult, CancelResult, RescheduleResult, SlotsResult } from '../shared/types'
import { mailStrings } from '../shared/mail-strings'
import {
  checkSlotAvailability,
  computeSlots,
  holdCellsForBooking,
  MAX_RANGE_DAYS,
  type CalendarBusyEvent,
} from '../shared/slots'
import { addCalendarDays, diffCalendarDays, instantOf, localDateOf, parseIsoDate, safeZone, validZone } from '../shared/tz'
import { buildCalendarDescription } from './mail'
import {
  ATTEMPTS,
  cleanAnswers,
  conflict,
  deleteHolds,
  EMAIL,
  eventTypeBySlug,
  holdsInRange,
  holdsOfBooking,
  hostByHandle,
  invalid,
  isUnique,
  newToken,
  normalizeDateParam,
  normalizeEmail,
  normalizeLocale,
  notFound,
  reminderKey,
  sha256Hex,
  siteUrl,
  slotConfigOf,
  slotTaken,
  toPublicBooking,
  unavailable,
  versionConflict,
  type BookingRecord,
  type Ctx,
  type EventTypeRecord,
  type HoldRecord,
  type HostRecord,
} from './model'

export type BookInput = {
  handle: string
  slug: string
  start: string
  name: string
  email: string
  message?: string | null
  intake?: string | null
  hostNote?: string | null
  answers?: BookingAnswers | null
  phone?: string | null
  timeZone: string
  locale?: string | null
  requestId: string
}

async function resolveActivePage(ctx: Ctx, handle: string, slug: string): Promise<{ host: HostRecord; eventType: EventTypeRecord }> {
  const host = await hostByHandle(ctx, handle)
  if (!host || !host.active) throw notFound('Booking page')
  const eventType = await eventTypeBySlug(ctx, host.id, slug)
  if (!eventType || !eventType.active) throw notFound('Event type')
  return { host, eventType }
}

async function requireLentCalendars(ctx: Ctx, host: HostRecord): Promise<{ target: string; busyIds: string[] }> {
  if (!host.calendar) throw unavailable('This booking page has no calendar connected yet')
  let lent: Awaited<ReturnType<Ctx['calendars']['app']['calendars']>>
  try {
    lent = await ctx.calendars.app.calendars()
  } catch {
    throw unavailable('Calendars are currently unavailable')
  }
  const byId = new Map(lent.map((c) => [c.id, c]))
  const target = byId.get(host.calendar)
  if (!target || target.access !== 'book' || target.readOnly) {
    throw unavailable('This booking page is temporarily unavailable')
  }
  const busyIds = Array.from(new Set([host.calendar, ...(host.busyCalendars ?? [])]))
  if (busyIds.some(id => !byId.has(id))) throw unavailable('A calendar used for availability is disconnected')
  return { target: host.calendar, busyIds }
}

async function fetchBusyEvents(ctx: Ctx, busyIds: string[], fromIso: string, toIso: string): Promise<CalendarBusyEvent[]> {
  try {
    const lists = await Promise.all(
      busyIds.map((calendar) => ctx.calendars.app.events({ calendar, from: fromIso, to: toIso, limit: 1_000 })),
    )
    return lists.flat().map((ev: CalendarEvent) => ({
      uid: ev.uid,
      start: ev.start,
      end: ev.end,
      allDay: ev.allDay,
      transparent: ev.transparent,
      status: ev.status,
    }))
  } catch {
    throw unavailable('Could not read calendar availability')
  }
}

function queryWindowUtc(fromDate: string, toDate: string, timeZone: string): { fromIso: string; toIso: string } {
  const padStart = parseIsoDate(addCalendarDays(fromDate, -1))!
  const padEnd = parseIsoDate(addCalendarDays(toDate, 2))!
  return {
    fromIso: instantOf({ year: padStart.year, month: padStart.month, day: padStart.day, hour: 0, minute: 0, second: 0 }, timeZone).toISOString(),
    toIso: instantOf({ year: padEnd.year, month: padEnd.month, day: padEnd.day, hour: 0, minute: 0, second: 0 }, timeZone).toISOString(),
  }
}

/** A guest link to the booking's call, valid until a week after it ends (the platform keeps links at most 89 days). */
async function videoLink(ctx: Ctx, bookingId: string, guestName: string, endIso: string): Promise<string> {
  const expires = Math.min(new Date(endIso).getTime() + 7 * 86_400_000, Date.now() + 89 * 86_400_000)
  const invite = await ctx.meetings.invite({ collection: 'bookings', record: bookingId, label: guestName.slice(0, 120), expiresAt: new Date(expires).toISOString() })
  return invite.url
}

async function scheduleReminder(ctx: Ctx, bookingId: string, startIso: string, reminderMinutes: number): Promise<void> {
  const key = reminderKey(bookingId)
  if (!reminderMinutes || reminderMinutes <= 0) {
    await ctx.timers.cancel({ trigger: 'remind', key }).catch(() => undefined)
    return
  }
  const atMs = new Date(startIso).getTime() - reminderMinutes * 60_000
  if (atMs <= Date.now()) {
    await ctx.timers.cancel({ trigger: 'remind', key }).catch(() => undefined)
    return
  }
  await ctx.timers.set({
    trigger: 'remind',
    key,
    at: new Date(atMs),
    data: { booking: bookingId, start: startIso },
  })
}

async function updateBookingRetried(
  ctx: Ctx,
  booking: BookingRecord,
  patchFor: (current: BookingRecord) => Record<string, unknown> | null,
): Promise<BookingRecord> {
  let current = booking
  for (let attempt = 0; ; attempt++) {
    const patch = patchFor(current)
    if (!patch) return current
    try {
      return await ctx.db.collection('bookings').update(current.id, patch as never, { expectedVersion: current.version })
    } catch (err) {
      if (!versionConflict(err) || attempt >= ATTEMPTS - 1) throw err
      const fresh = await ctx.db.collection('bookings').get(current.id)
      if (!fresh) throw notFound('Booking')
      current = fresh
    }
  }
}

export async function listAvailableSlots(
  ctx: Ctx,
  input: { handle: string; slug: string; from: string; to: string; excludeBooking?: BookingRecord | null },
): Promise<SlotsResult> {
  const from = normalizeDateParam(input.from)
  const to = normalizeDateParam(input.to)
  if (!from || !to) throw invalid('from and to must be ISO dates (YYYY-MM-DD)', ['from/to: YYYY-MM-DD'])
  const span = diffCalendarDays(from, to)
  if (span < 0 || span > MAX_RANGE_DAYS) {
    throw invalid(`Date range must be at most ${MAX_RANGE_DAYS} days`, [`to: within ${MAX_RANGE_DAYS} days of from`])
  }

  const { host, eventType } = await resolveActivePage(ctx, input.handle, input.slug)
  const config = slotConfigOf(host, eventType)
  const { busyIds } = await requireLentCalendars(ctx, host)
  const { fromIso, toIso } = queryWindowUtc(from, to, config.timeZone)

  const [busyEvents, holds] = await Promise.all([
    fetchBusyEvents(ctx, busyIds, fromIso, toIso),
    holdsInRange(ctx, host.id, fromIso, toIso),
  ])

  const excludeId = input.excludeBooking?.host === host.id ? input.excludeBooking.id : null
  const excludeUid = input.excludeBooking?.host === host.id ? (input.excludeBooking.calendarUid ?? null) : null
  const heldCells = holds.filter((h) => h.booking !== excludeId).map((h) => h.cell)

  const days = computeSlots({
    config,
    from,
    to,
    now: new Date(),
    busyEvents,
    heldCells,
    excludeUid,
  })
  return { timeZone: config.timeZone, days }
}

export async function bookSlot(ctx: Ctx, input: BookInput): Promise<BookResult> {
  const guestName = input.name.trim().slice(0, 160)
  const guestEmail = normalizeEmail(input.email)
  const requestId = input.requestId.trim()
  const issues: string[] = []
  if (!guestName) issues.push('name: required')
  if (!EMAIL.test(guestEmail)) issues.push('email: a valid address')
  if (!validZone(input.timeZone)) issues.push('timeZone: a valid IANA time zone')
  if (requestId.length < 16 || requestId.length > 80) issues.push('requestId: a random id of 16..80 characters')
  const startDate = new Date(input.start)
  if (Number.isNaN(startDate.getTime())) issues.push('start: a valid ISO datetime')
  if (issues.length) throw invalid('Please check your booking details', issues)

  const [existingByReq] = await ctx.db.collection('bookings').list({ where: { requestId }, limit: 1 })
  // A retry answers with the booking it made, only for the same guest and time: the id alone never hands out a token.
  if (existingByReq && (existingByReq.guestEmail !== guestEmail || existingByReq.start !== startDate.toISOString())) {
    throw invalid('This request id was already used for another booking', ['requestId: new for every booking'])
  }
  if (existingByReq) {
    const [et, h] = await Promise.all([
      ctx.db.collection('eventTypes').get(existingByReq.eventType),
      ctx.db.collection('hosts').get(existingByReq.host),
    ])
    if (et && h) {
      return { token: existingByReq.manageToken ?? '', booking: toPublicBooking(existingByReq, et, h) }
    }
  }

  const { host, eventType } = await resolveActivePage(ctx, input.handle, input.slug)
  const answers = cleanAnswers(eventType.questions ?? [], input.answers)
  const locale = normalizeLocale(input.locale)
  const message = input.message?.trim().slice(0, 2_000) || null
  const phone = input.phone?.trim().slice(0, 40) || null
  const startIso = startDate.toISOString()
  const endIso = new Date(startDate.getTime() + eventType.duration * 60_000).toISOString()

  const config = slotConfigOf(host, eventType)
  const { target, busyIds } = await requireLentCalendars(ctx, host)
  const slotDay = localDateOf(startDate, config.timeZone)
  const { fromIso, toIso } = queryWindowUtc(slotDay, slotDay, config.timeZone)

  const [busyEvents, existingHolds] = await Promise.all([
    fetchBusyEvents(ctx, busyIds, fromIso, toIso),
    holdsInRange(ctx, host.id, fromIso, toIso),
  ])

  const check = checkSlotAvailability({
    startIso,
    config,
    now: new Date(),
    busyEvents,
    heldCells: existingHolds.map((h) => h.cell),
  })
  if (check === 'invalid') throw invalid('The chosen time is outside available hours', ['start: not an available slot'])
  if (check === 'taken') throw slotTaken()

  const token = newToken()
  const tokenHash = await sha256Hex(token)
  const cells = holdCellsForBooking(startIso, eventType.duration, config.bufferBefore, config.bufferAfter)
  if (!cells.length || cells.length > 99) throw invalid('Booking duration and buffers exceed the hold limit')

  let booking: BookingRecord
  let insertedHolds: HoldRecord[]
  try {
    const { results } = await ctx.db.atomic({
      operations: [
        {
          op: 'insert',
          collection: 'bookings',
          as: 'booking',
          data: {
            eventType: eventType.id,
            host: host.id,
            start: startIso,
            end: endIso,
            guestName,
            guestEmail,
            guestTimeZone: safeZone(input.timeZone),
            intake: input.intake ?? null,
            hostNote: input.hostNote?.trim() || null,
            hostMailState: 'pending',
            locale,
            message,
            answers,
            phone,
            status: 'pending',
            cancelledBy: null,
            cancelReason: null,
            calendar: target,
            calendarUid: null,
            etag: null,
            meetingUrl: null,
            tokenHash,
            manageToken: token,
            requestId,
            mailState: 'pending',
            mailedKey: null,
            remindedFor: null,
          },
        },
        ...cells.map((cell) => ({
          op: 'insert' as const,
          collection: 'holds' as const,
          data: { host: host.id, cell, booking: { result: 'booking' } },
        })),
      ],
    })
    booking = results[0] as BookingRecord
    insertedHolds = results.slice(1) as HoldRecord[]
  } catch (err) {
    if (isUnique(err)) {
      const [other] = await ctx.db.collection('bookings').list({ where: { requestId }, limit: 1 })
      if (other && other.guestEmail === guestEmail && other.start === startIso) {
        return { token: other.manageToken ?? '', booking: toPublicBooking(other, eventType, host) }
      }
      throw slotTaken()
    }
    throw err
  }

  let meetingUrl: string | null = null
  let putResult: { uid: string; etag: string }
  try {
    if (eventType.location === 'video') {
      await ctx.meetings.configure({ collection: 'bookings', record: booking.id, moderators: [host.owner], guests: true }).catch(() => undefined)
      meetingUrl = await videoLink(ctx, booking.id, guestName, endIso)
    }

    const base = await siteUrl(ctx)
    const manageUrl = base ? `${base}/m/${token}` : null
    const description = buildCalendarDescription({ message, answers, phone, locale }, eventType, manageUrl)
    const summary = `${eventType.title} · ${guestName}`
    const location = eventType.location === 'place' ? (eventType.place ?? undefined) : eventType.location === 'phone' ? (phone ?? eventType.place ?? undefined) : undefined
    const conferences = meetingUrl ? [{ url: meetingUrl, label: mailStrings(locale).calVideoLabel }] : undefined

    putResult = await ctx.calendars.app.put({
      calendar: target,
      event: {
        start: startIso,
        end: endIso,
        summary,
        ...(location ? { location } : {}),
        ...(description ? { description } : {}),
        attendees: [{ address: guestEmail, name: guestName }],
        ...(conferences ? { conferences } : {}),
      },
    })
  } catch {
    await deleteHolds(ctx, insertedHolds)
    await ctx.db.collection('bookings').delete(booking.id).catch(() => false)
    throw unavailable('Could not confirm the booking on the calendar; please try again')
  }

  const confirmed = await updateBookingRetried(ctx, booking, (cur) =>
    cur.status !== 'pending'
      ? null
      : {
          status: 'confirmed',
          calendar: target,
          calendarUid: putResult.uid,
          etag: putResult.etag,
          meetingUrl,
        },
  )
  if (confirmed.status !== 'confirmed') {
    await ctx.calendars.app.remove(target, putResult.uid).catch(() => undefined)
    throw conflict('cannot_change', 'The booking changed while it was being confirmed')
  }

  await scheduleReminder(ctx, confirmed.id, startIso, eventType.reminder ?? 60).catch(() => undefined)
  return { token, booking: toPublicBooking(confirmed, eventType, host) }
}

export async function cancelBookingRecord(
  ctx: Ctx,
  booking: BookingRecord,
  by: 'guest' | 'host',
  reason?: string | null,
): Promise<CancelResult> {
  const [eventType, host] = await Promise.all([
    ctx.db.collection('eventTypes').get(booking.eventType),
    ctx.db.collection('hosts').get(booking.host),
  ])
  if (!eventType || !host) throw notFound('Booking')

  if (booking.status === 'cancelled') {
    return { status: 'cancelled', booking: toPublicBooking(booking, eventType, host) }
  }
  // A booking still being confirmed has no calendar event to remove yet; its confirmation decides.
  if (booking.status === 'pending') throw conflict('cannot_change', 'This booking is still being confirmed; try again in a moment')

  let calendarCancelled = false
  if (booking.calendar && booking.calendarUid) {
    try {
      await ctx.calendars.app.remove(booking.calendar, booking.calendarUid)
      calendarCancelled = true
    } catch (err) {
      // If the event was already removed from the calendar externally, continue cancelling the booking.
      if (!(err instanceof Error && 'code' in err && (err as { code?: string }).code === 'not_found')) {
        throw unavailable('Could not remove the calendar event; please try again')
      }
    }
  }

  const existingHolds = await holdsOfBooking(ctx, booking.id)
  await deleteHolds(ctx, existingHolds)
  await ctx.timers.cancel({ trigger: 'remind', key: reminderKey(booking.id) }).catch(() => undefined)

  const cleanReason = reason?.trim().slice(0, 1_000) || null
  // The calendar already cancels for attendees. It cannot carry a personal note from the host.
  const guestMail = !calendarCancelled || (by === 'host' && !!cleanReason)
  const updated = await updateBookingRetried(ctx, booking, (cur) =>
    cur.status !== 'confirmed'
      ? null
      : {
          status: 'cancelled',
          cancelledBy: by,
          hostMailState: by === 'guest' ? 'pending' : null,
          cancelReason: cleanReason,
          manageToken: null,
          mailState: guestMail ? 'pending' : null,
        },
  )

  return { status: 'cancelled', booking: toPublicBooking(updated, eventType, host) }
}

export async function rescheduleBookingRecord(ctx: Ctx, booking: BookingRecord, token: string, newStartInput: string): Promise<RescheduleResult> {
  if (booking.status !== 'confirmed') throw conflict('cannot_change', 'Only confirmed bookings can be rescheduled')
  if (new Date(booking.start).getTime() <= Date.now()) throw conflict('cannot_change', 'Past bookings cannot be rescheduled')

  const startDate = new Date(newStartInput)
  if (Number.isNaN(startDate.getTime())) throw invalid('start must be a valid ISO datetime', ['start: ISO datetime'])

  const [eventType, host] = await Promise.all([
    ctx.db.collection('eventTypes').get(booking.eventType),
    ctx.db.collection('hosts').get(booking.host),
  ])
  if (!eventType || !host || !host.active || !eventType.active) throw notFound('Booking page')

  const newStartIso = startDate.toISOString()
  if (newStartIso === booking.start) {
    return { booking: toPublicBooking(booking, eventType, host) }
  }
  const newEndIso = new Date(startDate.getTime() + eventType.duration * 60_000).toISOString()

  const config = slotConfigOf(host, eventType)
  const { target, busyIds } = await requireLentCalendars(ctx, host)
  const slotDay = localDateOf(startDate, config.timeZone)
  const { fromIso, toIso } = queryWindowUtc(slotDay, slotDay, config.timeZone)

  const [busyEvents, rangeHolds, oldHolds] = await Promise.all([
    fetchBusyEvents(ctx, busyIds, fromIso, toIso),
    holdsInRange(ctx, host.id, fromIso, toIso),
    holdsOfBooking(ctx, booking.id),
  ])

  const otherHeldCells = rangeHolds.filter((h) => h.booking !== booking.id).map((h) => h.cell)
  const check = checkSlotAvailability({
    startIso: newStartIso,
    config,
    now: new Date(),
    busyEvents,
    heldCells: otherHeldCells,
    excludeUid: booking.calendarUid ?? null,
  })
  if (check === 'invalid') throw invalid('The chosen time is outside available hours', ['start: not an available slot'])
  if (check === 'taken') throw slotTaken()

  const newCells = holdCellsForBooking(newStartIso, eventType.duration, config.bufferBefore, config.bufferAfter)
  if (!newCells.length || newCells.length > 99) throw invalid('Booking duration and buffers exceed the hold limit')

  const oldCellSet = new Set(oldHolds.map((h) => new Date(h.cell).toISOString()))
  const newCellSet = new Set(newCells)
  const cellsToAdd = newCells.filter((c) => !oldCellSet.has(c))
  const holdsToRemove = oldHolds.filter((h) => !newCellSet.has(new Date(h.cell).toISOString()))

  let addedHolds: HoldRecord[] = []
  if (cellsToAdd.length) {
    try {
      const { results } = await ctx.db.atomic({
        operations: cellsToAdd.map((cell) => ({
          op: 'insert' as const,
          collection: 'holds' as const,
          data: { host: host.id, cell, booking: booking.id },
        })),
      })
      addedHolds = results as HoldRecord[]
    } catch (err) {
      if (isUnique(err)) throw slotTaken()
      throw err
    }
  }

  let putResult: { uid: string; etag: string }
  let meetingUrl = booking.meetingUrl
  try {
    const base = await siteUrl(ctx)
    const manageUrl = base ? `${base}/m/${token}` : null
    const description = buildCalendarDescription(booking, eventType, manageUrl)
    const summary = `${eventType.title} · ${booking.guestName}`
    const location =
      eventType.location === 'place'
        ? (eventType.place ?? undefined)
        : eventType.location === 'phone'
          ? (booking.phone ?? eventType.place ?? undefined)
          : undefined
    if (eventType.location === 'video') meetingUrl = await videoLink(ctx, booking.id, booking.guestName, newEndIso).catch(() => booking.meetingUrl)
    const conferences = meetingUrl ? [{ url: meetingUrl, label: mailStrings(booking.locale).calVideoLabel }] : undefined

    // No ifMatch: the guest's answer to the invitation changes the event's etag, and only this app writes its events.
    putResult = await ctx.calendars.app.put({
      calendar: booking.calendar || target,
      ...(booking.calendarUid ? { uid: booking.calendarUid } : {}),
      event: {
        start: newStartIso,
        end: newEndIso,
        summary,
        ...(location ? { location } : {}),
        ...(description ? { description } : {}),
        attendees: [{ address: booking.guestEmail, name: booking.guestName }],
        ...(conferences ? { conferences } : {}),
      },
    })
  } catch {
    await deleteHolds(ctx, addedHolds)
    throw unavailable('Could not update the calendar event; your original booking is unchanged')
  }

  await deleteHolds(ctx, holdsToRemove)
  const updated = await updateBookingRetried(ctx, booking, () => ({
    start: newStartIso,
    end: newEndIso,
    calendarUid: putResult.uid,
    etag: putResult.etag,
    meetingUrl,
    hostMailState: 'pending',
    rescheduledAt: new Date().toISOString(),
    mailState: 'pending',
    remindedFor: null,
  }))

  await scheduleReminder(ctx, updated.id, newStartIso, eventType.reminder ?? 60).catch(() => undefined)
  return { booking: toPublicBooking(updated, eventType, host) }
}
