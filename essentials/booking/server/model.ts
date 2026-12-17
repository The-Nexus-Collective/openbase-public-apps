import { OpenBaseError, type ActionContext } from '@openbase/app-sdk/server'
import type { RecordOf } from '@openbase/app-sdk'
import type app from '../openbase.app'
import {
  DEFAULT_WEEKLY_HOURS,
  LOCALES,
  SLOT_STEPS,
  type BookingAnswers,
  type DayOfWeek,
  type EventTypeShape,
  type HostShape,
  type Locale,
  type PublicBooking,
  type PublicHost,
  type PublicType,
  type Question,
  type SlotStep,
  type TimeWindow,
  type WeeklyHours,
} from '../shared/types'
import { parseTimeMinutes, type SlotEngineConfig } from '../shared/slots'
import { parseIsoDate, safeZone } from '../shared/tz'

export type Ctx = ActionContext<(typeof app)['collections']>
type C = (typeof app)['collections']
export type SettingsRecord = RecordOf<C['settings']>
export type HostRecord = RecordOf<C['hosts']>
export type EventTypeRecord = RecordOf<C['eventTypes']>
export type BookingRecord = RecordOf<C['bookings']>
export type HoldRecord = RecordOf<C['holds']>

export const ATTEMPTS = 15
export const MAX_TOTAL_SPAN_MINUTES = 480
export const MAX_QUESTIONS = 10
export const MAX_BUSY_CALENDARS = 20

export const HANDLE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/
export const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/
export const TOKEN = /^[A-Za-z0-9_-]{43}$/

export const invalid = (message: string, issues: string[] = []) => new OpenBaseError(422, 'invalid', message, issues)
export const notFound = (what: string) => new OpenBaseError(404, 'not_found', `${what} not found`)
export const forbidden = (message: string) => new OpenBaseError(403, 'forbidden', message)
export const conflict = (code: string, message: string) => new OpenBaseError(409, code, message)
export const slotTaken = () => new OpenBaseError(409, 'slot_taken', 'This time slot is no longer available')
export const unavailable = (message: string) => new OpenBaseError(503, 'unavailable', message)

export function requireMember(ctx: Ctx): void {
  if (ctx.user.role === 'visitor') throw forbidden('Only signed-in members may do this')
}

export const isUnique = (err: unknown): boolean =>
  err instanceof OpenBaseError && err.code === 'conflict' && !!err.issues?.some((i) => i.startsWith('unique'))

export function versionConflict(err: unknown): boolean {
  return (
    err instanceof OpenBaseError &&
    !isUnique(err) &&
    (err.code === 'conflict' || err.code === 'version_conflict' || err.status === 409) &&
    err.code !== 'slot_taken'
  )
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function normalizeLocale(value: string | null | undefined, fallback: Locale = 'en'): Locale {
  const base = (value ?? '').trim().toLowerCase().split(/[-_]/)[0] as Locale
  return (LOCALES as readonly string[]).includes(base) ? base : fallback
}

export function normalizeDateParam(value: string): string | null {
  const trimmed = value.trim()
  const prefix = trimmed.length >= 10 ? trimmed.slice(0, 10) : trimmed
  return parseIsoDate(prefix) ? prefix : null
}

/** 32 cryptographically random bytes encoded as 43-char base64url. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Lowercase SHA-256 hex digest of a manage token. */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

export function reminderKey(bookingId: string): string {
  return `remind:${bookingId}`
}

const PAGE = 500

export async function listAll<K extends keyof C & string>(
  ctx: Pick<Ctx, 'db'>,
  collection: K,
  where: Record<string, unknown>,
): Promise<RecordOf<C[K]>[]> {
  const out: RecordOf<C[K]>[] = []
  for (let offset = 0; ; offset += PAGE) {
    const page = (await ctx.db.collection(collection).list({
      where: where as never,
      limit: PAGE,
      offset,
      orderBy: { field: 'createdAt', direction: 'asc' },
    })) as RecordOf<C[K]>[]
    out.push(...page)
    if (page.length < PAGE) return out
  }
}

export async function loadSettings(ctx: Pick<Ctx, 'db'>): Promise<SettingsRecord | null> {
  const [s] = await ctx.db.collection('settings').list({ where: { scope: 'site' }, limit: 1 })
  return s ?? null
}

export async function siteUrl(ctx: Pick<Ctx, 'db'>): Promise<string | null> {
  const settings = await loadSettings(ctx)
  const configured = settings?.siteUrl?.trim()
  if (configured && /^https:\/\//i.test(configured)) return configured.replace(/\/+$/, '')
  return null
}

export async function hostByHandle(ctx: Pick<Ctx, 'db'>, handle: string): Promise<HostRecord | null> {
  const [host] = await ctx.db.collection('hosts').list({ where: { handle: handle.trim().toLowerCase() }, limit: 1 })
  return host ?? null
}

export async function hostByOwner(ctx: Pick<Ctx, 'db'>, ownerId: string): Promise<HostRecord | null> {
  const [host] = await ctx.db.collection('hosts').list({ where: { owner: ownerId }, limit: 1 })
  return host ?? null
}

export async function eventTypeBySlug(ctx: Pick<Ctx, 'db'>, hostId: string, slug: string): Promise<EventTypeRecord | null> {
  const [et] = await ctx.db.collection('eventTypes').list({ where: { host: hostId, slug: slug.trim().toLowerCase() }, limit: 1 })
  return et ?? null
}

export async function bookingByToken(ctx: Pick<Ctx, 'db'>, token: string): Promise<BookingRecord | null> {
  if (!TOKEN.test(token)) return null
  const tokenHash = await sha256Hex(token)
  const [booking] = await ctx.db.collection('bookings').list({ where: { tokenHash }, limit: 1 })
  return booking ?? null
}

export async function holdsOfBooking(ctx: Pick<Ctx, 'db'>, bookingId: string): Promise<HoldRecord[]> {
  return listAll(ctx, 'holds', { booking: bookingId })
}

export async function holdsInRange(ctx: Pick<Ctx, 'db'>, hostId: string, fromIso: string, toIso: string): Promise<HoldRecord[]> {
  return listAll(ctx, 'holds', { host: hostId, cell: { gte: fromIso, lt: toIso } })
}

export async function deleteHolds(ctx: Pick<Ctx, 'db'>, holdList: HoldRecord[]): Promise<void> {
  for (const h of holdList) {
    await ctx.db.collection('holds').delete(h.id).catch(() => false)
  }
}

export function cleanWeeklyHours(raw: unknown): WeeklyHours {
  if (raw === undefined || raw === null) return { ...DEFAULT_WEEKLY_HOURS }
  if (typeof raw !== 'object' || Array.isArray(raw)) throw invalid('Weekly hours must be an object keyed by weekday 0..6', ['hours: object'])
  const out: WeeklyHours = {}
  const issues: string[] = []
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const day = Number(k)
    if (!Number.isInteger(day) || day < 0 || day > 6 || String(day) !== k) {
      issues.push(`hours.${k}: weekday must be 0..6`)
      continue
    }
    if (!Array.isArray(v)) {
      issues.push(`hours.${k}: must be an array of windows`)
      continue
    }
    if (v.length > 10) {
      issues.push(`hours.${k}: at most 10 windows per day`)
      continue
    }
    const windows: TimeWindow[] = []
    for (let i = 0; i < v.length; i++) {
      const item = v[i] as { start?: unknown; end?: unknown } | null
      const start = typeof item?.start === 'string' ? item.start.trim() : ''
      const end = typeof item?.end === 'string' ? item.end.trim() : ''
      const sMin = parseTimeMinutes(start)
      const eMin = parseTimeMinutes(end)
      if (sMin === null || eMin === null || eMin <= sMin) {
        issues.push(`hours.${k}[${i}]: start and end must be valid HH:MM with start < end`)
        continue
      }
      windows.push({ start, end })
    }
    windows.sort((a, b) => (parseTimeMinutes(a.start) ?? 0) - (parseTimeMinutes(b.start) ?? 0))
    if (windows.length) out[day as DayOfWeek] = windows
  }
  if (issues.length) throw invalid('Please check the weekly hours', issues)
  return out
}

const QUESTION_ID = /^[a-zA-Z0-9_-]{1,40}$/
const QUESTION_TYPES = new Set(['text', 'longtext', 'select', 'checkbox'])

export function cleanQuestions(raw: unknown): Question[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) throw invalid('Questions must be a list', ['questions: array'])
  if (raw.length > MAX_QUESTIONS) throw invalid(`At most ${MAX_QUESTIONS} questions are allowed`, [`questions: max ${MAX_QUESTIONS}`])
  const out: Question[] = []
  const seen = new Set<string>()
  const issues: string[] = []
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as Partial<Question> | null
    const id = typeof item?.id === 'string' ? item.id.trim() : ''
    const label = typeof item?.label === 'string' ? item.label.trim().slice(0, 120) : ''
    const type = typeof item?.type === 'string' ? item.type : ''
    const required = item?.required === true
    if (!QUESTION_ID.test(id)) issues.push(`questions[${i}].id: invalid id`)
    else if (seen.has(id)) issues.push(`questions[${i}].id: duplicate id`)
    seen.add(id)
    if (!label) issues.push(`questions[${i}].label: required`)
    if (!QUESTION_TYPES.has(type)) issues.push(`questions[${i}].type: text, longtext, select or checkbox`)
    let options: string[] | undefined
    if (type === 'select') {
      const rawOpts = Array.isArray(item?.options) ? item.options : []
      options = rawOpts
        .filter((o): o is string => typeof o === 'string')
        .map((o) => o.trim().slice(0, 120))
        .filter(Boolean)
        .slice(0, 30)
      if (!options.length) issues.push(`questions[${i}].options: at least one option`)
    }
    out.push({
      id,
      label,
      type: type as Question['type'],
      required,
      ...(options ? { options } : {}),
    })
  }
  if (issues.length) throw invalid('Please check the booking questions', issues)
  return out
}

/** Validates visitor answers against the event type's questions and drops unknown keys. */
export function cleanAnswers(questions: Question[], raw: BookingAnswers | null | undefined): BookingAnswers {
  const out: BookingAnswers = {}
  const issues: string[] = []
  for (const q of questions) {
    const v = raw?.[q.id]
    if (q.type === 'checkbox') {
      if (v === true) out[q.id] = true
      else if (q.required) issues.push(`answers.${q.id}: required`)
      continue
    }
    const text = typeof v === 'string' ? v.trim().slice(0, q.type === 'longtext' ? 1_000 : 300) : ''
    if (!text) {
      if (q.required) issues.push(`answers.${q.id}: required`)
      continue
    }
    if (q.type === 'select' && !(q.options ?? []).includes(text)) {
      issues.push(`answers.${q.id}: must be one of the options`)
      continue
    }
    out[q.id] = text
  }
  if (issues.length) throw invalid('Some required answers are missing or invalid', issues)
  return out
}

export function cleanStep(raw: number | null | undefined): SlotStep {
  const value = raw ?? 30
  if (!(SLOT_STEPS as readonly number[]).includes(value)) {
    throw invalid(`Slot step must be one of ${SLOT_STEPS.join(', ')} minutes`, ['step: one of 5, 10, 15, 20, 30, 60'])
  }
  return value as SlotStep
}

export function slotConfigOf(host: HostRecord, eventType: EventTypeRecord): SlotEngineConfig {
  return {
    timeZone: safeZone(host.timeZone),
    hours: eventType.hours ?? DEFAULT_WEEKLY_HOURS,
    duration: eventType.duration,
    step: eventType.step ?? 30,
    bufferBefore: eventType.bufferBefore ?? 0,
    bufferAfter: eventType.bufferAfter ?? 0,
    notice: eventType.notice ?? 60,
    horizon: eventType.horizon ?? 60,
  }
}

export function toPublicHost(host: HostRecord): PublicHost {
  return {
    name: host.name,
    handle: host.handle,
    timeZone: safeZone(host.timeZone),
  }
}

export function toPublicType(et: EventTypeRecord): PublicType {
  return {
    acceptsIntake: true,
    acceptsHostNote: true,
    reminder: et.reminder ?? 60,
    id: et.id,
    slug: et.slug,
    title: et.title,
    description: et.description ?? null,
    duration: et.duration,
    location: et.location,
    place: et.place ?? null,
    questions: et.questions ?? [],
    color: et.color ?? null,
    notice: et.notice ?? 60,
    horizon: et.horizon ?? 60,
  }
}

export function toPublicBooking(booking: BookingRecord, eventType: EventTypeRecord, host: HostRecord, now = new Date()): PublicBooking {
  const canChange = booking.status === 'confirmed' && new Date(booking.start).getTime() > now.getTime()
  return {
    id: booking.id,
    eventTitle: eventType.title,
    handle: host.handle,
    slug: eventType.slug,
    hostName: host.name,
    start: booking.start,
    end: booking.end,
    duration: eventType.duration,
    timeZone: safeZone(host.timeZone),
    guestName: booking.guestName,
    guestTimeZone: safeZone(booking.guestTimeZone),
    locale: booking.locale,
    location: eventType.location,
    place: eventType.place ?? null,
    meetingUrl: booking.status === 'cancelled' ? null : (booking.meetingUrl ?? null),
    status: booking.status,
    cancelledBy: booking.cancelledBy ?? null,
    canChange,
  }
}

export function toHostShape(host: HostRecord): HostShape {
  return {
    id: host.id,
    owner: host.owner,
    handle: host.handle,
    name: host.name,
    timeZone: safeZone(host.timeZone),
    calendar: host.calendar ?? null,
    busyCalendars: host.busyCalendars ?? [],
    active: host.active ?? false,
  }
}

export function toEventTypeShape(et: EventTypeRecord): EventTypeShape {
  return {
    id: et.id,
    host: et.host,
    title: et.title,
    slug: et.slug,
    description: et.description ?? null,
    duration: et.duration,
    bufferBefore: et.bufferBefore ?? 0,
    bufferAfter: et.bufferAfter ?? 0,
    notice: et.notice ?? 60,
    horizon: et.horizon ?? 60,
    step: ((SLOT_STEPS as readonly number[]).includes(et.step ?? 30) ? (et.step ?? 30) : 30) as SlotStep,
    hours: et.hours ?? DEFAULT_WEEKLY_HOURS,
    location: et.location,
    place: et.place ?? null,
    questions: et.questions ?? [],
    reminder: et.reminder ?? 60,
    color: et.color ?? null,
    active: et.active ?? false,
  }
}
