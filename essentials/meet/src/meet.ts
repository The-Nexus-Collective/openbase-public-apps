import { useCallback } from 'react'
import { useCollection, useMe } from '@openbase/app-sdk/react'
import app from '../openbase.app'
import type { InCall } from '../shared/meet'
import type { T } from './i18n'

export type Prefs = { camera: boolean; microphone: boolean; layout: 'grid' | 'speaker'; skipPreview: boolean }

export function usePrefs() {
  const { user } = useMe(app)
  const c = useCollection(app, 'prefs', user ? { where: { person: user.id }, limit: 1 } : { limit: 1 })
  const record = c.items[0] ?? null
  const prefs: Prefs = {
    camera: record?.camera !== false,
    microphone: record?.microphone !== false,
    layout: record?.layout ?? 'grid',
    skipPreview: record?.skipPreview === true,
  }
  const save = useCallback(
    async (patch: Partial<Prefs>) => {
      if (record) await c.update(record.id, patch)
      else if (user) await c.insert({ person: user.id, ...patch })
    },
    [record, user, c],
  )
  return { prefs, save, ready: Boolean(user) && !c.loading }
}

export function errorText(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message)
  return String(err)
}

export function errorCode(err: unknown): string | null {
  const e = err as { code?: unknown } | null
  return typeof e?.code === 'string' ? e.code : null
}

const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/** "Heute", "Morgen" or "Mi., 4. Nov." */
export function dayText(iso: string, locale: string, t: T): string {
  const d = new Date(iso)
  const now = new Date()
  if (sameDay(d, now)) return t('today')
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  if (sameDay(d, tomorrow)) return t('tomorrow')
  return d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
}

export function clock(iso: string, locale: string): string {
  return new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
}

export function rangeText(start: string, end: string, allDay: boolean, locale: string, t: T): string {
  if (allDay) return `${dayText(start, locale, t)} · ${t('allDay')}`
  return `${dayText(start, locale, t)}, ${clock(start, locale)}–${clock(end, locale)}`
}

export function whenText(iso: string, locale: string, t: T): string {
  return `${dayText(iso, locale, t)}, ${clock(iso, locale)}`
}

export function durationText(from: string, to: string | null, t: T): string {
  const ms = (to ? new Date(to).getTime() : Date.now()) - new Date(from).getTime()
  const min = Math.max(1, Math.round(ms / 60_000))
  return min < 60 ? t('minutes', { n: min }) : t('hours', { h: Math.floor(min / 60), m: min % 60 })
}

export function nameOf(p: { kind: InCall['kind']; name: string }, t: T): string {
  if (p.name) return p.name
  return p.kind === 'guest' ? t('guest') : p.kind === 'phone' ? t('caller') : t('someone')
}

/** Who is in the call, as Google Meet says it before joining. */
export function hereText(inCall: InCall[], me: string | undefined, t: T): string {
  const others = dedupe(inCall.filter((p) => !(p.kind === 'member' && p.id === me)))
  if (!others.length) return t('nobodyHere')
  const [a, b] = others.map((p) => nameOf(p, t))
  if (others.length === 1) return t('oneHere', { name: a! })
  if (others.length === 2) return t('twoHere', { a: a!, b: b! })
  return t('manyHere', { a: a!, n: others.length - 1 })
}

/** One entry per person: a person in two windows is two connections. */
export function dedupe<P extends { kind: string; id: string | null; identity: string }>(list: P[]): P[] {
  const seen = new Set<string>()
  return list.filter((p) => {
    const key = p.kind === 'member' && p.id ? `m:${p.id}` : p.identity
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function toLocalInput(d: Date): { date: string; time: string } {
  const pad = (n: number) => String(n).padStart(2, '0')
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }
}

export function fromLocalInput(date: string, time: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const h = /^(\d{1,2}):(\d{2})$/.exec(time)
  if (!m || !h) return null
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(h[1]), Number(h[2]))
  return Number.isNaN(d.getTime()) ? null : d
}

export function nextHalfHour(): Date {
  const d = new Date()
  d.setSeconds(0, 0)
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60)
  return d
}
