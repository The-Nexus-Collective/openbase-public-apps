import { useEffect, useState } from 'react'
import { Button, Text, useShellContext } from '@openbase/app-sdk/ui'
import { fill, type Strings } from '../i18n'

export type Reach = 'private' | 'shared' | 'workspace'

const REACH_ICON = { private: 'lock', shared: 'users', workspace: 'building' } as const
const REACH_WORD = { private: 'reach_private', shared: 'reach_shared', workspace: 'reach_workspace' } as const
const TICK_MS = 30_000
const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['minute', 60],
  ['hour', 3_600],
  ['day', 86_400],
  ['week', 604_800],
  ['month', 2_592_000],
  ['year', 31_536_000],
]

export const localDay = (now: Date) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

export function editedWords(t: Strings, locale: string, at: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(at)) / 1000))
  if (seconds < 60) return t.editedJustNow
  const [unit, size] = [...STEPS].reverse().find(([, s]) => seconds >= s) ?? STEPS[0]!
  return fill(t.editedAgo, { when: new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-Math.floor(seconds / size), unit) })
}

export function EditedAgo({ t, at }: { t: Strings; at: string }) {
  const { locale } = useShellContext()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), TICK_MS)
    return () => clearInterval(timer)
  }, [at])
  return (
    <Text tone="muted" size="sm">
      {editedWords(t, locale, at, now)}
    </Text>
  )
}

export function AccessLabel({ t, reach, onPress }: { t: Strings; reach: Reach; onPress?: () => void }) {
  return (
    <Button variant="ghost" size="sm" icon={REACH_ICON[reach]} disabled={!onPress} onPress={onPress}>
      {t[REACH_WORD[reach]]}
    </Button>
  )
}
