import { useReadAction } from '@openbase/app-sdk/react'
import { Section, Table } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { parseHours } from '../../shared/hours'
import type { Key } from '../../shared/strings'
import { formatDate, formatHours, useT } from '../i18n'

type State = 'waiting' | 'booked' | 'skipped' | 'failed'
type Waiting = { id: string; run: string; line: number; named: string | null; values: Record<string, unknown>; state: State; reason: string | null }

const TONES: Record<State, 'neutral' | 'success' | 'info' | 'danger'> = { waiting: 'neutral', booked: 'success', skipped: 'info', failed: 'danger' }
const text = (v: unknown) => (v === undefined || v === null ? '' : String(v))

/**
 * Opening balances of HR's imports that wait for a person's Openbase account (F3): of one run, with what became of
 * each once the account came, or, without a run, every one still waiting or not booked, by person.
 */
export function ImportWaiting({ run }: { run?: string | null }) {
  const { t, locale } = useT()
  const list = useReadAction<{ rows: Waiting[] }>(app, 'waitingRows', run ? { run } : {}, { collections: ['importWaits', 'importRuns'] })
  const rows = list.data?.rows ?? []
  if (!rows.length) return null
  const hours = (v: unknown) => {
    const h = parseHours(text(v))
    return h === null ? text(v) : formatHours(Math.round(h * 60), locale)
  }
  const shown = run ? rows : [...rows].sort((a, b) => text(a.named).localeCompare(text(b.named), locale) || a.line - b.line)
  return (
    <Section title={t('waitTitle')} description={t(run ? 'waitRunHint' : 'waitAllHint')}>
      <Table
        columns={[
          ...(run ? [{ key: 'line', label: t('waitRow'), type: 'number' as const, width: 'sm' as const }] : []),
          { key: 'person', label: t('waitPerson') },
          { key: 'hours', label: t('waitHours'), width: 'sm' },
          { key: 'day', label: t('waitDay'), width: 'sm' },
          { key: 'state', label: t('waitState'), type: 'badge', width: 'sm', tones: Object.fromEntries(Object.entries(TONES).map(([s, tone]) => [t(`waitState_${s}` as Key), tone])) },
          { key: 'reason', label: t('waitReason'), width: 'lg' },
        ]}
        rows={shown.map((w) => ({ id: w.id, line: w.line, person: text(w.named), hours: hours(w.values.hours), day: formatDate(text(w.values.date), locale), state: t(`waitState_${w.state}` as Key), reason: text(w.reason) }))}
      />
    </Section>
  )
}
