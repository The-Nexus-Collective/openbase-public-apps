import { Select, Stack, Text, TextField, useShellContext } from '@openbase/app-sdk/ui'
import type { AutomationTrigger } from '../../openbase.app'
import { useStrings } from '../i18n'

export type Repeating = { template: string; when: 'daily' | 'weekly' | 'monthly' | 'yearly'; at: string; weekday: string; day: string; month: string }

export function repeatTrigger(r: Repeating): AutomationTrigger {
  if (r.when === 'daily') return { kind: 'daily', at: r.at }
  if (r.when === 'weekly') return { kind: 'weekly', at: r.at, weekday: Number(r.weekday) }
  if (r.when === 'monthly') return { kind: 'monthly', at: r.at, day: Number(r.day) }
  return { kind: 'yearly', at: r.at, month: Number(r.month), day: Number(r.day) }
}

export function RepeatFields({ value, onChange }: { value: Repeating; onChange: (next: Repeating) => void }) {
  const t = useStrings()
  const { locale } = useShellContext()
  const weekdays = Array.from({ length: 7 }, (_, d) => ({ value: String(d), label: new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 7 + d))) }))
  const months = Array.from({ length: 12 }, (_, m) => ({ value: String(m + 1), label: new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, m, 1))) }))
  const days = Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))
  const whens = [
    { value: 'daily', label: t.whenDaily },
    { value: 'weekly', label: t.whenWeekly },
    { value: 'monthly', label: t.whenMonthly },
    { value: 'yearly', label: t.whenYearly },
  ]
  return (
    <Stack gap="sm">
      <Select label={t.automationWhen} value={value.when} options={whens} onChange={(when) => onChange({ ...value, when: when as Repeating['when'] })} />
      <Stack direction="horizontal" gap="xs" align="end" wrap>
        {value.when === 'weekly' ? <Select label={t.automationOnDay} value={value.weekday} options={weekdays} onChange={(weekday) => onChange({ ...value, weekday })} /> : null}
        {value.when === 'yearly' ? <Select label={t.automationMonth} value={value.month} options={months} onChange={(month) => onChange({ ...value, month })} /> : null}
        {value.when === 'monthly' || value.when === 'yearly' ? <Select label={t.automationDayOfMonth} value={value.day} options={days} onChange={(day) => onChange({ ...value, day })} /> : null}
        <TextField label={t.automationAt} type="time" value={value.at} onChange={(at) => onChange({ ...value, at })} />
      </Stack>
      <Text tone="muted">{t.repeatHint}</Text>
    </Stack>
  )
}
