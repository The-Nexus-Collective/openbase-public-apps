import { useMemo, useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Button, Card, EmptyState, Grid, Heading, Skeleton, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { addDays, dayIn, formatDay, formatLongDay, formatTime, zoneName } from '../format'
import { useT } from '../i18n'
import type { SlotsAnswer } from '../types'

const WINDOW_DAYS = 14

/**
 * Free times of one booking page, grouped by the visitor's own days: pick a
 * day, then a time. The server decides what is free; this only shows it.
 */
export function SlotPicker({ handle, slug, token, guestZone, selected, onPick }: { handle: string; slug: string; token?: string; guestZone: string; selected: string | null; onPick: (start: string) => void }) {
  const { t, locale } = useT()
  const today = useMemo(() => new Date().toISOString().slice(0, 10), [])
  const [from, setFrom] = useState(today)
  const to = addDays(from, WINDOW_DAYS)
  const { data, loading, error } = useReadAction<SlotsAnswer>(app, 'slots', { handle, slug, from, to, ...(token ? { token } : {}) }, { collections: ['holds'] })
  const [day, setDay] = useState<string | null>(selected ? dayIn(selected, guestZone) : null)

  const byDay = useMemo(() => {
    const out = new Map<string, string[]>()
    for (const d of data?.days ?? []) for (const s of d.slots) {
      const key = dayIn(s, guestZone)
      out.set(key, [...(out.get(key) ?? []), s])
    }
    for (const list of out.values()) list.sort()
    return [...out.entries()].sort(([a], [b]) => a.localeCompare(b))
  }, [data, guestZone])

  const chosenDay = day && byDay.some(([d]) => d === day) ? day : (byDay[0]?.[0] ?? null)
  const times = byDay.find(([d]) => d === chosenDay)?.[1] ?? []

  if (error) return <EmptyState title={t('errorFailed')} icon="calendar" />

  return (
    <Stack gap="lg">
      <Stack direction="horizontal" justify="between" align="center" wrap>
        <Heading level={3}>{t('pickDay')}</Heading>
        <Stack direction="horizontal" gap="sm">
          <Button variant="ghost" size="sm" icon="chevron-left" label={t('earlier')} disabled={from <= today} onPress={() => setFrom(addDays(from, -WINDOW_DAYS) < today ? today : addDays(from, -WINDOW_DAYS))} />
          <Button variant="ghost" size="sm" icon="chevron-right" label={t('later')} onPress={() => setFrom(to)} />
        </Stack>
      </Stack>
      {loading ? (
        <Skeleton lines={3} />
      ) : byDay.length === 0 ? (
        <Stack gap="sm">
          <Text tone="muted">{t('noTimes')}</Text>
          <Stack direction="horizontal">
            <Button variant="secondary" onPress={() => setFrom(to)}>{t('nextWeeks')}</Button>
          </Stack>
        </Stack>
      ) : (
        <Grid columns={4} phoneColumns={2} gap="sm">
          {byDay.map(([d, list]) => (
            <Card key={d} padding="sm" selected={d === chosenDay} onPress={() => setDay(d)} label={formatLongDay(list[0]!, locale, guestZone)}>
              <Stack gap="xs">
                <Text weight="semibold">{formatDay(list[0]!, locale, guestZone)}</Text>
                <Text size="sm" tone="muted">{t('times', { count: list.length })}</Text>
              </Stack>
            </Card>
          ))}
        </Grid>
      )}
      {chosenDay && times.length > 0 ? (
        <Stack gap="sm">
          <Heading level={3}>{formatLongDay(times[0]!, locale, guestZone)}</Heading>
          <Grid columns={4} phoneColumns={2} gap="sm">
            {times.map((s) => (
              <Button key={s} variant={s === selected ? 'primary' : 'secondary'} onPress={() => onPick(s)}>
                {formatTime(s, locale, guestZone)}
              </Button>
            ))}
          </Grid>
          <Text size="sm" tone="muted">{t('shownIn', { zone: zoneName(guestZone, locale) })}</Text>
        </Stack>
      ) : null}
    </Stack>
  )
}
