// Pure scheduling arithmetic of the autopilot: sending windows, business days,
// the warmup ramp and how far apart one mailbox sends. No platform calls, so the
// tests run it with a fixed clock.

export const DEFAULT_TIME_ZONE = 'Europe/Berlin'
export const DEFAULT_WINDOW_START_HOUR = 8
export const DEFAULT_WINDOW_END_HOUR = 18
export const DEFAULT_WINDOW_DAYS: readonly number[] = [1, 2, 3, 4, 5]
export const WEEKDAY_CODES = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const
export type WeekdayCode = (typeof WEEKDAY_CODES)[number]

// Numbers follow what held up in production cold email: start a fresh sender low,
// add a little every day, and stop it at once when bounces spike.
export const DEFAULT_TARGET_CAP = 30
export const RAMP_START_CAP = 10
export const RAMP_DAILY_STEP = 2
export const LOW_SCORE = 75
export const PAUSE_SCORE = 50
export const BOUNCE_PAUSE_RATE = 0.03
export const BOUNCE_PAUSE_MIN_SENDS = 20
export const BOUNCE_PAUSE_MIN_BOUNCES = 3
export const BOUNCE_WARN_RATE = 0.02
export const BOUNCE_WARN_MIN_SENDS = 10
export const BOUNCE_WARN_MIN_BOUNCES = 2

export const MINUTE_MS = 60_000
export const HOUR_MS = 60 * MINUTE_MS
export const DAY_MS = 24 * HOUR_MS
export const MIN_SEND_GAP_MS = 2 * MINUTE_MS
export const MAX_SEND_GAP_MS = 60 * MINUTE_MS

export type BusinessWindow = { startHour: number; endHour: number; days: number[] }

const ISO_WEEKDAY: Record<string, number> = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 }
const SHORT_WEEKDAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }

export function resolveBusinessWindow(seq?: {
  sendWindowStartHour?: number | null
  sendWindowEndHour?: number | null
  sendWindowDays?: readonly string[] | null
} | null): BusinessWindow {
  const start = typeof seq?.sendWindowStartHour === 'number' ? Math.max(0, Math.min(23, Math.floor(seq.sendWindowStartHour))) : DEFAULT_WINDOW_START_HOUR
  const endRaw = typeof seq?.sendWindowEndHour === 'number' ? Math.floor(seq.sendWindowEndHour) : DEFAULT_WINDOW_END_HOUR
  const endHour = Math.min(24, Math.max(start + 1, endRaw))
  const days = [...new Set((seq?.sendWindowDays ?? []).map((d) => ISO_WEEKDAY[d.toLowerCase()]).filter((n): n is number => typeof n === 'number'))].sort((a, b) => a - b)
  return { startHour: start, endHour, days: days.length > 0 ? days : [...DEFAULT_WINDOW_DAYS] }
}

export function normalizeTimeZone(raw?: string | null): string {
  const candidate = raw?.trim() || DEFAULT_TIME_ZONE
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date(0))
    return candidate
  } catch {
    return DEFAULT_TIME_ZONE
  }
}

export type ZonedParts = { weekday: number; hour: number; minute: number; dateKey: string }

export function zonedParts(timeZone: string, at: Date): ZonedParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: normalizeTimeZone(timeZone),
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(at)
  const read = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return {
    weekday: SHORT_WEEKDAY[read('weekday')] ?? 1,
    hour: Number.parseInt(read('hour'), 10) || 0,
    minute: Number.parseInt(read('minute'), 10) || 0,
    dateKey: `${read('year')}-${read('month')}-${read('day')}`,
  }
}

export function isWithinBusinessHours(timeZone: string, at: Date, window: BusinessWindow): boolean {
  const p = zonedParts(timeZone, at)
  return window.days.includes(p.weekday) && p.hour >= window.startHour && p.hour < window.endHour
}

export function windowLengthMs(window: BusinessWindow): number {
  return (window.endHour - window.startHour) * HOUR_MS
}

/** The first minute at or after `from` that lies inside the window. */
export function nextWindowOpen(timeZone: string, from: Date, window: BusinessWindow): Date {
  if (isWithinBusinessHours(timeZone, from, window)) return new Date(from.getTime())
  const step = 15 * MINUTE_MS
  let cursor = Math.ceil(from.getTime() / step) * step
  for (let i = 0; i < (8 * DAY_MS) / step; i += 1, cursor += step) {
    if (!isWithinBusinessHours(timeZone, new Date(cursor), window)) continue
    let low = Math.max(from.getTime(), cursor - step)
    let high = cursor
    while (high - low > MINUTE_MS) {
      const mid = Math.floor((low + high) / 2)
      if (isWithinBusinessHours(timeZone, new Date(mid), window)) high = mid
      else low = mid
    }
    return new Date(Math.ceil(high / MINUTE_MS) * MINUTE_MS)
  }
  return new Date(from.getTime() + DAY_MS)
}

/**
 * `businessDays` sending days after `from` at the same local time of day, moved
 * into the window when that time lies outside it. Sending days are the
 * window's weekdays in the market's time zone.
 */
export function addBusinessDays(timeZone: string, from: Date, businessDays: number, window: BusinessWindow): Date {
  const tz = normalizeTimeZone(timeZone)
  let cursor = from.getTime()
  let lastKey = zonedParts(tz, from).dateKey
  let counted = 0
  for (let guard = 0; counted < Math.max(0, Math.floor(businessDays)) && guard < 400; guard += 1) {
    cursor += DAY_MS
    let parts = zonedParts(tz, new Date(cursor))
    // A 25-hour day (end of summer time) leaves the local date unchanged after +24h.
    if (parts.dateKey === lastKey) {
      cursor += 2 * HOUR_MS
      parts = zonedParts(tz, new Date(cursor))
    }
    lastKey = parts.dateKey
    if (window.days.includes(parts.weekday)) counted += 1
  }
  return nextWindowOpen(tz, new Date(cursor), window)
}

/** How far apart one mailbox's sends are, so its daily cap spreads over the whole window. */
export function sendGapMs(window: BusinessWindow, dailyCap: number): number {
  if (dailyCap <= 0) return Number.POSITIVE_INFINITY
  return Math.min(MAX_SEND_GAP_MS, Math.max(MIN_SEND_GAP_MS, Math.floor(windowLengthMs(window) / dailyCap)))
}

export type MailboxCapInput = {
  status: string
  dailySendCap: number
  warmupScore?: number | null
  warmupStartedAt?: string | null
  createdAt?: string | null
  oauthStatus?: string | null
  domainQuarantined?: boolean
}

export type MailboxHealth = { sends7d: number; bounces7d: number }

export type CapState = 'ramping' | 'full' | 'slowed' | 'paused' | 'stopped'

export type CapReason =
  | 'warming'
  | 'paused'
  | 'quarantined'
  | 'domain_quarantined'
  | 'not_connected'
  | 'bounce_spike'
  | 'low_warmup_score'
  | 'bounce_warning'
  | 'warmup_score_dropping'
  | 'ramping'
  | 'full'

export type EffectiveCap = {
  cap: number
  target: number
  rampDay: number
  state: CapState
  reason: CapReason
  bounceRate7d: number
}

/**
 * Today's cap of one mailbox: RAMP_START_CAP on its first sending day, then
 * RAMP_DAILY_STEP more each day up to its own cap; halved while the warmup score
 * or the bounce rate looks weak, and 0 while it is unsafe to send at all.
 */
export function effectiveDailyCap(mailbox: MailboxCapInput, health: MailboxHealth, now: Date): EffectiveCap {
  const target = Math.max(1, Math.min(200, Math.floor(mailbox.dailySendCap)))
  const sends = Math.max(0, health.sends7d)
  const bounces = Math.max(0, health.bounces7d)
  const bounceRate7d = sends > 0 ? bounces / sends : 0
  const startedMs = Date.parse(mailbox.warmupStartedAt ?? mailbox.createdAt ?? '')
  const rampDay = Number.isFinite(startedMs) ? Math.max(0, Math.floor((now.getTime() - startedMs) / DAY_MS)) : 0
  const out = (cap: number, state: CapState, reason: CapReason): EffectiveCap => ({ cap, target, rampDay, state, reason, bounceRate7d })

  if (mailbox.status === 'quarantined') return out(0, 'stopped', 'quarantined')
  if (mailbox.status === 'paused') return out(0, 'paused', 'paused')
  if (mailbox.status !== 'active') return out(0, 'paused', 'warming')
  if (mailbox.domainQuarantined) return out(0, 'stopped', 'domain_quarantined')
  if (mailbox.oauthStatus !== 'connected') return out(0, 'paused', 'not_connected')
  if (sends >= BOUNCE_PAUSE_MIN_SENDS && bounces >= BOUNCE_PAUSE_MIN_BOUNCES && bounceRate7d >= BOUNCE_PAUSE_RATE) {
    return out(0, 'stopped', 'bounce_spike')
  }
  const score = typeof mailbox.warmupScore === 'number' ? mailbox.warmupScore : null
  if (score !== null && score < PAUSE_SCORE) return out(0, 'stopped', 'low_warmup_score')

  const ramped = Math.min(target, RAMP_START_CAP + rampDay * RAMP_DAILY_STEP)
  if (sends >= BOUNCE_WARN_MIN_SENDS && bounces >= BOUNCE_WARN_MIN_BOUNCES && bounceRate7d >= BOUNCE_WARN_RATE) {
    return out(Math.max(1, Math.floor(ramped / 2)), 'slowed', 'bounce_warning')
  }
  if (score !== null && score < LOW_SCORE) return out(Math.max(1, Math.floor(ramped / 2)), 'slowed', 'warmup_score_dropping')
  return ramped < target ? out(ramped, 'ramping', 'ramping') : out(ramped, 'full', 'full')
}

export type PastedMailbox = { address: string; senderName: string; refreshToken?: string; dailySendCap?: number }

function titleFromAddress(address: string): string {
  const local = address.split('@')[0] ?? ''
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ') || local
}

/**
 * One mailbox per line, as people copy it out of a spreadsheet or a provider's
 * export: `address, sender name, refresh token, daily cap`; tabs or semicolons
 * work as well as commas and everything after the address is optional.
 */
export function parseMailboxList(raw: string): { entries: PastedMailbox[]; errors: string[] } {
  const entries: PastedMailbox[] = []
  const errors: string[] = []
  const seen = new Set<string>()
  const lines = raw.split(/\r?\n/)
  lines.forEach((line, index) => {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) return
    const cells = trimmed.split(/\t|;|,/).map((c) => c.trim().replace(/^"(.*)"$/, '$1').trim())
    const address = (cells[0] ?? '').toLowerCase()
    if (index === 0 && ['email', 'address', 'mailbox', 'e-mail'].includes(address)) return
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) {
      errors.push(`Line ${index + 1}: "${address.slice(0, 80)}" is not an email address`)
      return
    }
    if (seen.has(address)) return
    seen.add(address)
    const cap = cells[3] ? Number.parseInt(cells[3], 10) : Number.NaN
    entries.push({
      address,
      senderName: (cells[1] || titleFromAddress(address)).slice(0, 160),
      ...(cells[2] ? { refreshToken: cells[2] } : {}),
      ...(Number.isFinite(cap) ? { dailySendCap: Math.max(1, Math.min(200, cap)) } : {}),
    })
  })
  return { entries, errors }
}

export type MailboxSlot = { id: string; owner?: string | null; weight: number; load: number }

/**
 * The mailbox a new enrollment goes to: the one with the least load per unit of
 * daily cap, preferring the lead owner's own mailboxes. Callers add 1 to the
 * winner's `load`, which makes a batch go round-robin.
 */
export function pickMailbox(slots: MailboxSlot[], preferredOwner?: string | null): MailboxSlot | null {
  const usable = slots.filter((s) => s.weight > 0)
  const own = preferredOwner ? usable.filter((s) => s.owner === preferredOwner) : []
  const pool = own.length > 0 ? own : usable
  let best: MailboxSlot | null = null
  for (const s of pool) {
    if (!best) {
      best = s
      continue
    }
    const a = s.load / s.weight
    const b = best.load / best.weight
    if (a < b || (a === b && s.id < best.id)) best = s
  }
  return best
}
