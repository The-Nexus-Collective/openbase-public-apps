import { createTestClient, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import type { ScriptedAiAnswer } from '@openbase/app-sdk'
import app from '../openbase.app'
import type { LandingModel } from '../shared/render'

export const client = createTestClient(app)
export const visitor = createTestClient(app, { as: 'visitor' })
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE

/** The opening of the designer's system prompt, so a scripted answer reaches it. */
export const DESIGNER = "You are the designer of an event's public page"

export const designerAnswer = (json: Record<string, unknown>): ScriptedAiAnswer => ({ match: DESIGNER, json })

/** A small page that passes the designer's checks: readable colours and more than one section. */
export function samplePage(heading = 'Night of Lights') {
  return {
    css: ':root{--ev-bg:#0b0b12;--ev-text:#f5f5f7;--ev-accent:#ffd166;--ev-accent-text:#111111}.hero{padding:96px 24px}',
    body: [
      { t: 'section', c: 'hero', k: [{ t: 'h1', k: [heading] }, { t: 'p', k: [{ s: 'fact', f: 'datetime' }] }] },
      { t: 'section', id: 'register', k: [{ s: 'tickets' }, { s: 'registration' }] },
    ],
    form: { title: 'Join us', questions: [{ id: 'diet', label: 'Diet', type: 'select', options: ['None', 'Vegetarian'] }] },
  }
}

export async function script(answers: ScriptedAiAnswer[]): Promise<void> {
  await client.ai.script(answers, { reset: true })
}

export async function settle(): Promise<void> {
  const res = await client.triggers.settle()
  if (!res.settled) throw new Error(`${res.open} trigger run(s) still open`)
}

let n = 0
const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString()

export type Made = { id: string; slug: string; ticket: string }

/** An event with one ticket, published unless asked otherwise. */
export async function makeEvent(opts: { capacity?: number; published?: boolean; waitlist?: boolean; maxSeats?: number; brief?: string; title?: string } = {}): Promise<Made> {
  if (!opts.brief) await script([])
  const made = await client.action<{ id: string; slug: string }>('createEvent', {
    title: opts.title ?? `Summer Evening ${++n}`,
    startsAt: inDays(14),
    endsAt: inDays(14.2),
    venue: 'Harbour Hall',
    address: 'Kai 1, Hamburg',
    language: 'en',
    capacity: opts.capacity ?? 10,
    organizer: 'OpenBase.one Events',
    ...(opts.brief ? { brief: opts.brief } : {}),
  })
  const patch: Record<string, unknown> = {}
  if (opts.waitlist === false) patch.waitlist = false
  if (opts.maxSeats) patch.maxSeats = opts.maxSeats
  if (Object.keys(patch).length) await client.collection('events').update(made.id, patch)
  if (opts.published !== false) await client.action('goLive', { event: made.id, published: true })
  await settle()
  const [ticket] = await client.collection('ticketTypes').list({ where: { event: made.id } })
  return { ...made, ticket: ticket!.id }
}

export type Reserved = { status: 'confirmed' | 'waitlisted'; code: string | null; token: string | null; again: boolean }

let guest = 0
export const email = () => `guest${++guest}.${Date.now().toString(36)}@example.com`

export function reserve(event: Made, input: { email?: string; name?: string; seats?: number; answers?: Record<string, unknown>; consent?: boolean } = {}, by = visitor) {
  return by.action<Reserved>('reserve', {
    event: event.id,
    ticket: event.ticket,
    name: input.name ?? 'Ada Lovelace',
    email: input.email ?? email(),
    seats: input.seats ?? 1,
    ...(input.answers ? { answers: input.answers } : {}),
    consent: input.consent ?? true,
  })
}

export async function reservationsOf(event: string) {
  return client.collection('reservations').list({ where: { event }, orderBy: { field: 'createdAt', direction: 'asc' }, limit: 500 })
}

export async function pageOf(slug: string, by = visitor): Promise<LandingModel> {
  return (await by.action<{ model: LandingModel }>('page', { slug })).model
}

export async function fetchPage(path: string): Promise<Response> {
  const base = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.OPENBASE_TEST_URL
  return fetch(new URL(path.replace(/^\//, ''), base))
}

export async function designsOf(event: string) {
  return client.collection('designs').list({ where: { event }, orderBy: { field: 'number', direction: 'asc' } })
}
