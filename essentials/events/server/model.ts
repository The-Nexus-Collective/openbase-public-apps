import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import type { RecordOf } from '@openbase/app-sdk'
import type app from '../openbase.app'
import type { LandingModel, PageState, PublicTicket } from '../shared/render'
import { currentRows } from '../shared/languages'
import { registrationMode, response, type RegistrationMode } from '../shared/rsvp'
import { starterDoc } from '../shared/starter'
import type { PageDoc } from '../shared/doc'

export type Ctx = ActionContext<(typeof app)['collections']>
type C = (typeof app)['collections']
export type EventRecord = RecordOf<C['events']>
export type TicketRecord = RecordOf<C['ticketTypes']>
export type ReservationRecord = RecordOf<C['reservations']>
export type DesignRecord = RecordOf<C['designs']>
export type SettingsRecord = RecordOf<C['settings']>

export const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)
export const notFound = (what: string) => new OpenBaseError(404, 'not_found', `${what} not found`)
export const conflict = (message: string) => new OpenBaseError(409, 'conflict', message)

/** Organizer actions: workspace admins and people with the organizer role; members and visitors are refused. */
export async function requireOrganizer(ctx: Ctx): Promise<void> {
  if (ctx.user.role === 'visitor') throw new OpenBaseError(403, 'forbidden', 'Only organizers may do this')
  const me = await ctx.access.me()
  if (!me.isAdmin && !me.roles.includes('organizer')) throw new OpenBaseError(403, 'forbidden', 'Only organizers may do this')
}

/** The platform refused a second record with the same values in a unique key. */
export const isUnique = (err: unknown): boolean => err instanceof OpenBaseError && err.code === 'conflict' && !!err.issues?.some((i) => i.startsWith('unique'))

const PAGE = 500

/** Every record matching `where`, page by page. */
export async function listAll<K extends keyof C & string>(ctx: Pick<Ctx, 'db'>, collection: K, where: Record<string, unknown>): Promise<RecordOf<C[K]>[]> {
  const out: RecordOf<C[K]>[] = []
  for (let offset = 0; ; offset += PAGE) {
    const page = (await ctx.db.collection(collection).list({ where: where as never, limit: PAGE, offset, orderBy: { field: 'createdAt', direction: 'asc' } })) as RecordOf<C[K]>[]
    out.push(...page)
    if (page.length < PAGE) return out
  }
}

export async function loadSettings(ctx: Pick<Ctx, 'db'>): Promise<SettingsRecord | null> {
  const [s] = await ctx.db.collection('settings').list({ where: { scope: 'site' }, limit: 1 })
  return s ?? null
}

export async function requireEvent(ctx: Pick<Ctx, 'db'>, id: string): Promise<EventRecord> {
  const event = await ctx.db.collection('events').get(id)
  if (!event) throw notFound('Event')
  return event
}

export function slugify(title: string): string {
  const base = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[æÆ]/g, 'ae')
    .replace(/[øØ]/g, 'o')
    .replace(/[łŁ]/g, 'l')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return base || 'event'
}

export const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

function randomFrom(alphabet: string, length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length))
  let out = ''
  for (const b of bytes) out += alphabet[b % alphabet.length]
  return out
}

/** The code a guest shows at the entrance: eight characters without look-alikes, e.g. `K7PM-Q4XA`. */
export function newCode(): string {
  const c = randomFrom(CODE_ALPHABET, 8)
  return `${c.slice(0, 4)}-${c.slice(4)}`
}

/** The secret of a guest's link: 32 random bytes, URL-safe. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export const TOKEN = /^[A-Za-z0-9_-]{43}$/

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/

/** Seats taken on a ticket: the confirmed reservations, summed now, never kept as a counter. */
export async function seatsTaken(ctx: Pick<Ctx, 'db'>, ticketType: string): Promise<number> {
  const confirmed = await listAll(ctx, 'reservations', { ticketType, status: 'confirmed' })
  return confirmed.reduce((sum, r) => sum + r.seats, 0)
}

export async function waitingFor(ctx: Pick<Ctx, 'db'>, ticketType: string): Promise<number> {
  return ctx.db.collection('reservations').count({ ticketType, status: 'waitlisted' })
}

export function eventState(event: EventRecord, now: Date): 'open' | 'closed' | 'past' {
  const end = new Date(event.endsAt ?? event.startsAt).getTime()
  if (end < now.getTime()) return 'past'
  return event.registration === 'open' ? 'open' : 'closed'
}

export function ticketOpen(t: TicketRecord, now: Date): boolean {
  return !t.hidden && (!t.salesEnd || new Date(t.salesEnd).getTime() > now.getTime())
}

/** The tickets of an event as visitors see them, and whether the page takes reservations. */
export async function availability(ctx: Pick<Ctx, 'db'>, event: EventRecord, now: Date, counted = true): Promise<{ mode: RegistrationMode; tickets: PublicTicket[]; state: PageState; seatsLeft: number | null }> {
  const all = await ctx.db.collection('ticketTypes').list({ where: { event: event.id }, orderBy: { field: 'position', direction: 'asc' }, limit: 50 })
  const base = eventState(event, now)
  const shown = all.filter((t) => !t.hidden)
  const taken = counted ? await Promise.all(shown.map((t) => seatsTaken(ctx, t.id))) : []
  const tickets: PublicTicket[] = []
  let seatsLeft = 0
  for (const [i, t] of shown.entries()) {
    const available = counted ? Math.max(0, t.capacity - taken[i]!) : null
    const state: PublicTicket['state'] = !ticketOpen(t, now) || base !== 'open' ? 'ended' : available === null || available > 0 ? 'open' : event.waitlist ? 'waitlist' : 'full'
    if (state === 'open') seatsLeft += available ?? 0
    tickets.push({ id: t.id, name: t.name, description: t.description ?? null, price: t.price ?? null, available, state, salesEnd: t.salesEnd ?? null })
  }
  const state: PageState =
    base !== 'open' ? base : tickets.some((t) => t.state === 'open') ? 'open' : tickets.some((t) => t.state === 'waitlist') ? 'waitlist' : tickets.length ? 'full' : 'closed'
  return { mode: registrationMode(event, all), tickets, state, seatsLeft: counted ? seatsLeft : null }
}

/**
 * Everything the renderer needs for an event's page. `doc` is the live page
 * unless another version is asked for (the editor's preview). Without
 * `counted` seats are not counted: visitors cannot read reservations, so
 * pages rendered for them leave availability out.
 */
export async function landingModel(ctx: Pick<Ctx, 'db'>, event: EventRecord, now: Date, options: { doc?: PageDoc | null; counted?: boolean } = {}): Promise<LandingModel> {
  const [{ mode, tickets, state, seatsLeft }, pics] = await Promise.all([
    availability(ctx, event, now, options.counted ?? true),
    ctx.db.collection('assets').list({ where: { event: event.id }, limit: 200 }),
  ])
  const assets: LandingModel['assets'] = {}
  for (const a of pics) assets[a.id] = { file: a.file.id, contentType: a.file.contentType }
  const model: LandingModel = {
    event: {
      id: event.id,
      registrationMode: mode,
      cover: event.socialImage?.id ?? null,
      title: event.title,
      slug: event.slug,
      tagline: event.tagline ?? null,
      summary: event.summary ?? null,
      startsAt: event.startsAt,
      endsAt: event.endsAt ?? null,
      timeZone: event.timeZone ?? null,
      venue: event.venue ?? null,
      address: event.address ?? null,
      online: !!event.onlineUrl,
      maxSeats: response((options.doc ?? event.page)?.form.questions ?? [], {}).hasCompanion ? 2 : event.maxSeats ?? 1,
      language: event.language,
      organizer: event.organizer ?? null,
      contactEmail: event.contactEmail ?? null,
      privacyUrl: event.privacyUrl ?? null,
    },
    tickets,
    state,
    seatsLeft,
    doc: options.doc ?? event.page ?? starterDoc(event.language),
    assets,
  }
  if (event.translations && options.counted !== false) model.translations = currentRows(event.translations, model)
  return model
}

/** Only an explicitly configured origin may receive the secret in a guest's link. */
export async function siteUrl(ctx: Ctx): Promise<string | null> {
  return siteUrlOf(await loadSettings(ctx))
}

export function siteUrlOf(settings: SettingsRecord | null): string | null {
  const configured = settings?.siteUrl?.trim()
  if (configured && /^https:\/\//i.test(configured)) return configured.replace(/\/+$/, '')
  return null
}
