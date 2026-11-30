import { useMe } from '@openbase/app-sdk/react'
import { notify, type Tone } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
import type { Label, Platform } from '../shared/trends'
import { codeText, type Key, type T } from './i18n'

/** The app's own refusals in the person's language, by their code; anything else as the general failure. */
export function errorText(err: unknown, t: T): string {
  const code = err && typeof err === 'object' ? (err as { code?: unknown }).code : null
  return (typeof code === 'string' ? codeText(t, 'refusal_', code) : null) ?? t('failed')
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

function useRole(role: 'strategist' | 'reviewer'): boolean {
  const access = useMe(app).access
  return !!access && (access.isAdmin || access.roles.includes(role))
}

export const useStrategist = () => useRole('strategist')
export const useReviewer = () => useRole('reviewer')

export function useAdmin(): boolean {
  return !!useMe(app).access?.isAdmin
}

export const PLATFORM_KEYS: Record<Platform, Key> = { youtube: 'platform_youtube', instagram: 'platform_instagram', tiktok: 'platform_tiktok' }

/** Marks after a post's title for where it came from, when not found by searching. */
export const SOURCE_MARKERS = { seed: 'link', watch: 'eye' } as const satisfies Record<'seed' | 'watch', string>

export const LABEL_TONES: Record<Exclude<Label, 'none'>, Tone> = { rising: 'info', strong: 'warning', viral: 'success' }
export const LABEL_KEYS: Record<Exclude<Label, 'none'>, Key> = { rising: 'label_rising', strong: 'label_strong', viral: 'label_viral' }

export function formatNumber(n: number | null | undefined, locale: string, digits = 0): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–'
  return new Intl.NumberFormat(locale, { maximumFractionDigits: digits, notation: Math.abs(n) >= 100_000 ? 'compact' : 'standard' }).format(n)
}

export function formatWhen(iso: string | null | undefined, locale: string): string {
  if (!iso) return ''
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
}

export const preview = (text: string | null | undefined, max = 120) => {
  const line = (text ?? '').replace(/\s+/g, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

export const lines = (text: string | null | undefined) => (text ?? '').split('\n').map((l) => l.trim()).filter(Boolean)
