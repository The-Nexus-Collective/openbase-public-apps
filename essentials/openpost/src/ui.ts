import { useMe } from '@openbase/app-sdk/react'
import { notify, type Tone } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import { SPECS, type Channel, type PostState, type Problem, type VariantState } from '../shared/openpost'
import type { Key, T } from './i18n'

export function errorText(err: unknown, t: T): string {
  const e = err as { message?: unknown; issues?: unknown } | null
  const issues = Array.isArray(e?.issues) ? e.issues.filter((i): i is string => typeof i === 'string') : []
  const message = typeof e?.message === 'string' && e.message ? e.message : t('failed')
  return issues.length ? `${message}: ${issues.join('; ')}` : message
}

export function attempt<R>(run: Promise<R>, t: T): Promise<R | undefined> {
  return run.then(
    (r) => r,
    (err: unknown) => {
      void notify({ message: errorText(err, t), tone: 'danger' })
      return undefined
    },
  )
}

export const STATE_TONES: Record<PostState | VariantState, Tone> = {
  draft: 'neutral',
  review: 'warning',
  scheduled: 'info',
  publishing: 'info',
  published: 'success',
  partial: 'warning',
  failed: 'danger',
  cancelled: 'neutral',
}

export const STATE_KEYS: Record<PostState | VariantState, Key> = {
  draft: 'stateDraft',
  review: 'stateReview',
  scheduled: 'stateScheduled',
  publishing: 'statePublishing',
  published: 'statePublished',
  partial: 'statePartial',
  failed: 'stateFailed',
  cancelled: 'stateCancelled',
}

export function problemLabel(p: Problem, t: T): string {
  const key = `problem_${p.code}` as Key
  return t(key, { max: p.max ?? '', name: p.name ?? '' })
}

export const channelLine = (c: Channel) => [SPECS[c.network].name, c.handle].filter(Boolean).join(' · ')

export function usePublisher(): boolean {
  const access = useMe(app).access
  return !!access && (access.isAdmin || access.roles.includes('publisher'))
}

export const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

const pad = (n: number) => String(n).padStart(2, '0')

/** Date and time fields in the viewer's own time. */
export function toFields(iso: string | null | undefined): { date: string; time: string } {
  if (!iso) return { date: '', time: '' }
  const d = new Date(iso)
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }
}

export function fromFields(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const [y, m, d] = date.split('-').map(Number) as [number, number, number]
  const [h, min] = (/^\d{2}:\d{2}$/.test(time) ? time : '09:00').split(':').map(Number) as [number, number]
  return new Date(y, m - 1, d, h, min).toISOString()
}

export function formatWhen(iso: string | null | undefined, locale: string): string {
  if (!iso) return ''
  return new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
}

export const preview = (text: string | null | undefined, max = 80) => {
  const line = (text ?? '').replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}
