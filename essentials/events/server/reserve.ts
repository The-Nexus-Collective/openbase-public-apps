import { OpenBaseError } from '@openbase/app-sdk/server'
import { LOCALES } from '../openbase.app'
import type { Answers, Question } from '../shared/doc'
import { resolveForm } from '../shared/conditions'
import { publicStrings } from '../shared/strings'
import { registrationMode, response } from '../shared/rsvp'
import { admission } from './registration'
import { EMAIL, conflict, eventState, invalid, isUnique, listAll, newCode, newToken, normalizeEmail, notFound, seatsTaken, ticketOpen } from './model'
import type { Ctx, EventRecord, ReservationRecord, TicketRecord } from './model'
import { teamFor } from './team'

export const ATTEMPTS = 25

export type ReserveInput = {
  event: string
  ticket: string
  name?: string | null
  firstName?: string | null
  lastName?: string | null
  entry?: string | null
  proof?: string | null
  email?: string | null
  seats?: number | null
  answers?: Answers | null
  consent?: boolean | null
  locale?: string | null
}

/** `token` only for a reservation this call made: whoever made it may manage it; an existing one is mailed again instead. */
export type ReserveResult = { status: 'confirmed' | 'waitlisted' | 'declined'; code: string | null; token: string | null; again: boolean; reservation: string | null }

const closed = (message: string) => new OpenBaseError(409, 'closed', message)
const full = () => new OpenBaseError(409, 'full', 'Not enough seats left on this ticket')

function isVisitor(ctx: Ctx): boolean {
  return ctx.user.role === 'visitor'
}

export function versionConflict(err: unknown): boolean {
  return err instanceof OpenBaseError && !isUnique(err) && (err.code === 'conflict' || err.code === 'version_conflict' || err.status === 409) && err.code !== 'closed' && err.code !== 'full'
}

/** The answers to the page's questions, with unknown keys dropped and required ones checked. */
export function cleanAnswers(questions: Question[], raw: Answers | null | undefined, locale?: string): Answers {
  const { answers, rejected, missing } = resolveForm(questions, raw ?? {})
  const issues = [...rejected].map(id => `answers.${id}: unavailable option`)
  for (const q of missing) if (!rejected.has(q.id)) issues.push(`answers.${q.id}: required`)
  if (issues.length) throw invalid(rejected.size ? publicStrings(locale).errorOption : 'Some answers are missing', issues)
  return answers
}

function localeOf(v: string | null | undefined, fallback: EventRecord['language']): ReservationRecord['locale'] {
  const lang = (v ?? '').split('-')[0] as ReservationRecord['locale']
  return (LOCALES as readonly string[]).includes(lang) ? lang : fallback
}

async function readTicket(ctx: Ctx, event: EventRecord, id: string): Promise<TicketRecord> {
  const ticket = await ctx.db.collection('ticketTypes').get(id)
  if (!ticket || ticket.event !== event.id) throw notFound('Ticket')
  return ticket
}

// Pin the default before lastBookedAt changes. Concurrent first replies share the winning mode.
async function pinRegistrationMode(ctx: Ctx, event: EventRecord, now: Date) {
  const types = await ctx.db.collection('ticketTypes').list({ where: { event: event.id }, limit: 2 })
  let mode = registrationMode(event, types)
  if (mode === 'simple') {
    const previous = await ctx.db.collection('reservations').list({ where: { event: event.id, status: { in: ['confirmed', 'waitlisted'] } }, limit: 1 })
    if (previous.length) mode = 'ticket'
  }
  try {
    await ctx.db.collection('events').update(event.id, { registrationMode: mode }, { expectedVersion: event.version })
    return mode
  } catch (error) {
    if (!versionConflict(error)) throw error
    const current = await ctx.db.collection('events').get(event.id)
    if (!current?.registrationMode || eventState(current, now) !== 'open' || (isVisitor(ctx) && !current.published)) throw error
    return current.registrationMode
  }
}

/**
 * Reserves seats. A seat is confirmed only while the ticket has room: the
 * reservation commits together with a change of the ticket, against the
 * version it was counted on, so the last seat cannot go twice. A full ticket
 * puts the guest on the waiting list when the event keeps one.
 */
export async function reserve(ctx: Ctx, input: ReserveInput): Promise<ReserveResult> {
  const event = await ctx.db.collection('events').get(input.event)
  if (!event || (isVisitor(ctx) && !event.published)) throw notFound('Event')
  const now = new Date()
  const state = eventState(event, now)
  if (state !== 'open') throw closed(state === 'past' ? 'The event has ended' : 'Reservations are closed')
  if (isVisitor(ctx) && input.consent !== true) throw invalid('Consent is required', ['consent: required'])
  const grant = await admission(ctx, event, input)
  if (!grant) throw invalid('Verify the invited email address', ['email: verification required'])
  const { questions, splitName } = grant.doc.form
  const firstName = splitName ? input.firstName?.trim() : null
  const lastName = splitName ? input.lastName?.trim() : null
  const name = splitName ? [firstName, lastName].join(' ') : input.name?.trim() ?? ''
  const email = grant.doc.form.noEmail ? null : normalizeEmail(input.email ?? '')
  const issues: string[] = []
  if (splitName && !firstName) issues.push('firstName: required')
  if (splitName && !lastName) issues.push('lastName: required')
  if (!name) issues.push('name: required')
  if (email !== null && !EMAIL.test(email)) issues.push('email: a valid address')
  const locale = localeOf(input.locale, event.language)
  const answers = cleanAnswers(questions, input.answers, locale)
  const reply = response(questions, answers)
  const seats = reply.declined ? 0 : reply.hasCompanion ? (reply.companion ? 2 : 1) : input.seats ?? 1
  if (!reply.declined && !reply.hasCompanion && (!Number.isInteger(seats) || seats < 1 || seats > grant.maxSeats)) issues.push(`seats: 1 to ${grant.maxSeats}`)
  if (issues.length) throw invalid('Please check the reservation', issues)

  const [[existing], team] = await Promise.all([
    email ? ctx.db.collection('reservations').list({ where: { event: event.id, email }, limit: 1 }) : [],
    teamFor(ctx, event.id),
  ])
  if (existing && existing.status !== 'cancelled' && existing.status !== 'declined') {
    await ctx.db.collection('reservations').update(existing.id, { resentAt: now.toISOString() })
    return { status: existing.status === 'confirmed' ? 'confirmed' : 'waitlisted', code: null, token: null, again: true, reservation: isVisitor(ctx) ? null : existing.id }
  }

  let mode = event.registrationMode
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const ticket = await readTicket(ctx, event, input.ticket)
    if (!ticketOpen(ticket, now)) throw closed('This ticket is no longer available')
    const free = reply.declined ? 0 : ticket.capacity - (await seatsTaken(ctx, ticket.id))
    const status = reply.declined ? 'declined' : free >= seats ? 'confirmed' : event.waitlist ? 'waitlisted' : null
    if (!status) throw full()
    if (!mode && reply.hasAttendance) mode = await pinRegistrationMode(ctx, event, now)
    const data = {
      team: team.id,
      ticketType: ticket.id,
      name: name.slice(0, 120),
      firstName, lastName, variantId: grant.variant?.id ?? null, variantLabel: grant.variant?.label ?? null,
      email,
      seats,
      status,
      code: newCode(),
      token: newToken(),
      answers,
      locale,
      cancelledAt: null,
      cancelledBy: null,
      checkedInAt: null,
      resentAt: null,
      mailState: email ? 'pending' as const : null,
    }
    const reservation = existing
      ? { op: 'update' as const, collection: 'reservations' as const, id: existing.id, patch: data, expectedVersion: existing.version }
      : { op: 'insert' as const, collection: 'reservations' as const, data: { event: event.id, ...data } }
    // A seat is claimed against the ticket's version; a place on the waiting list claims nothing,
    // and seats freed meanwhile reach it through the waiting list.
    const claim = { op: 'update' as const, collection: 'ticketTypes' as const, id: ticket.id, patch: { lastBookedAt: now.toISOString() }, expectedVersion: ticket.version }
    // Events contain files, so they cannot participate in the atomic ticket claim.
    // Revalidate restricted access after counting seats, including on contention retries.
    if (input.entry) {
      const current = await ctx.db.collection('events').get(event.id)
      if (!current?.published || current.pageVersion !== event.pageVersion || !await admission(ctx, current, input)) {
        throw invalid('Verify the invited email address', ['email: verification required'])
      }
    }
    try {
      const { results } = await ctx.db.atomic({ operations: status === 'confirmed' ? [reservation, claim] : [reservation] })
      const saved = results[0] as ReservationRecord
      if (status === 'waitlisted') await fillFromWaitlist(ctx, ticket.id)
      return { status, code: reply.declined || mode === 'simple' ? null : data.code, token: reply.declined ? null : data.token, again: false, reservation: saved.id }
    } catch (err) {
      if (versionConflict(err) && attempt < ATTEMPTS - 1) {
        await new Promise((ok) => setTimeout(ok, 5 + Math.random() * 20 * (attempt + 1)))
        continue
      }
      if (email && isUnique(err)) {
        // The same address reserved at the same moment: answer like a second try.
        const [other] = await ctx.db.collection('reservations').list({ where: { event: event.id, email }, limit: 1 })
        if (other && other.status !== 'cancelled') return { status: other.status, code: null, token: null, again: true, reservation: isVisitor(ctx) ? null : other.id }
        throw conflict('This address already has a reservation')
      }
      throw err
    }
  }
  throw conflict('Too many reservations at once; please try again')
}

/**
 * Gives freed seats to the waiting list, first come first served: the first
 * guest in line who fits gets confirmed, again committed with the ticket's
 * version.
 */
export async function fillFromWaitlist(ctx: Ctx, ticketTypeId: string): Promise<number> {
  let promoted = 0
  for (let round = 0; round < 200; round++) {
    // The ticket is read before the seats are counted: a seat confirmed in between moves its version, and the claim fails.
    const ticket = await ctx.db.collection('ticketTypes').get(ticketTypeId)
    if (!ticket) return promoted
    const [event, taken] = await Promise.all([ctx.db.collection('events').get(ticket.event), seatsTaken(ctx, ticket.id)])
    if (!event || eventState(event, new Date()) === 'past') return promoted
    const free = ticket.capacity - taken
    if (free <= 0) return promoted
    const waiting = await ctx.db.collection('reservations').list({ where: { ticketType: ticket.id, status: 'waitlisted' }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 1 })
    const next = waiting[0]
    if (!next || next.seats > free) return promoted
    try {
      await ctx.db.atomic({
        operations: [
          { op: 'update', collection: 'reservations', id: next.id, patch: { status: 'confirmed' }, expectedVersion: next.version },
          { op: 'update', collection: 'ticketTypes', id: ticket.id, patch: { lastBookedAt: new Date().toISOString() }, expectedVersion: ticket.version },
        ],
      })
      promoted++
    } catch (err) {
      if (!versionConflict(err)) throw err
    }
  }
  return promoted
}

/** Triggers write the mail state of a fresh reservation, so a cancel right after it reads again and retries. */
export async function cancelReservation(ctx: Ctx, r: ReservationRecord, by: 'guest' | 'organizer'): Promise<ReservationRecord> {
  let current = r
  for (let attempt = 0; ; attempt++) {
    if (current.status === 'cancelled' || current.status === 'declined') return current
    if (by === 'guest' && current.checkedInAt) throw new OpenBaseError(409, 'checked_in', 'A checked-in reservation cannot be cancelled')
    const wasConfirmed = current.status === 'confirmed'
    try {
      const updated = await ctx.db.collection('reservations').update(current.id, { status: 'cancelled', cancelledAt: new Date().toISOString(), cancelledBy: by }, { expectedVersion: current.version })
      if (wasConfirmed) await fillFromWaitlist(ctx, current.ticketType)
      return updated
    } catch (err) {
      if (!versionConflict(err) || attempt >= ATTEMPTS - 1) throw err
      const fresh = await ctx.db.collection('reservations').get(current.id)
      if (!fresh) throw notFound('Reservation')
      current = fresh
    }
  }
}

export async function byToken(ctx: Ctx, token: string): Promise<ReservationRecord | null> {
  const [r] = await ctx.db.collection('reservations').list({ where: { token }, limit: 1 })
  return r ?? null
}

export async function guestsOf(ctx: Ctx, event: string): Promise<ReservationRecord[]> {
  return listAll(ctx, 'reservations', { event })
}
