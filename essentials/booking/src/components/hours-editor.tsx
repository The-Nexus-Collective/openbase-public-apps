import { Button, Checkbox, Grid, Stack, Text, TextField } from '@openbase/app-sdk/ui'
import { useT } from '../i18n'
import type { Range, WeeklyHours } from '../types'

const DAYS = ['1', '2', '3', '4', '5', '6', '0'] as const
type Day = (typeof DAYS)[number]

export const defaultHours = (): WeeklyHours => Object.fromEntries(['1', '2', '3', '4', '5'].map((d) => [d, [{ start: '09:00', end: '17:00' }]])) as WeeklyHours

/** The weekday's name in the person's language; 2024-01-07 was a Sunday. */
function dayName(day: Day, locale: string): string {
  return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + Number(day))))
}

/** Weekly hours, Monday first: each day on or off, with one or more time ranges. */
export function HoursEditor({ value, onChange }: { value: WeeklyHours; onChange: (next: WeeklyHours) => void }) {
  const { t, locale } = useT()
  const set = (day: Day, ranges: Range[]) => onChange({ ...value, [day]: ranges })
  return (
    <Stack gap="sm">
      {DAYS.map((day) => {
        const ranges = value[day] ?? []
        const on = ranges.length > 0
        return (
          <Stack key={day} gap="xs">
            <Checkbox label={dayName(day, locale)} checked={on} onChange={(c) => set(day, c ? [{ start: '09:00', end: '17:00' }] : [])} />
            {on ? (
              <Stack gap="xs">
                {ranges.map((r, i) => (
                  <Grid key={i} columns={3} phoneColumns={2} gap="sm">
                    <TextField label={t('from')} type="time" value={r.start} onChange={(start) => set(day, ranges.map((x, j) => (j === i ? { ...x, start } : x)))} />
                    <TextField label={t('until')} type="time" value={r.end} error={r.end <= r.start ? t('endAfterStart') : undefined} onChange={(end) => set(day, ranges.map((x, j) => (j === i ? { ...x, end } : x)))} />
                    {ranges.length > 1 ? <Button variant="ghost" size="sm" icon="trash" label={t('removeRange')} onPress={() => set(day, ranges.filter((_, j) => j !== i))} /> : null}
                  </Grid>
                ))}
                <Stack direction="horizontal">
                  <Button variant="ghost" size="sm" icon="add" onPress={() => set(day, [...ranges, { start: ranges.at(-1)?.end ?? '13:00', end: '18:00' }])}>{t('addRange')}</Button>
                </Stack>
              </Stack>
            ) : (
              <Text size="sm" tone="muted">{t('unavailable')}</Text>
            )}
          </Stack>
        )
      })}
    </Stack>
  )
}

export function hoursValid(hours: WeeklyHours): boolean {
  const ranges = Object.values(hours).flat()
  return ranges.length > 0 && ranges.every((r) => r && r.end > r.start)
}
