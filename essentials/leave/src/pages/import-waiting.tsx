import { useReadAction } from '@openbase/app-sdk/react'
import { Section, Table } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { formatNumber } from '../../shared/format'
import type { Key } from '../../shared/strings'
import { periodText, useT } from '../i18n'

type State = 'waiting' | 'booked' | 'skipped' | 'failed'
type Waiting = { id: string; run: string; line: number; target: 'absences' | 'balances'; named: string | null; values: Record<string, unknown>; state: State; reason: string | null }

const TONES: Record<State, 'neutral' | 'success' | 'info' | 'danger'> = { waiting: 'neutral', booked: 'success', skipped: 'info', failed: 'danger' }
const text = (v: unknown) => (v === undefined || v === null ? '' : String(v))

/**
 * Rows of HR's imports that wait for a person's Openbase account (F3): of one run, with what became of each once the
 * account came, or, without a run, every row still waiting or not booked, by person.
 */
export function ImportWaiting({ run }: { run?: string }) {
  const { t, locale } = useT()
  const list = useReadAction<{ rows: Waiting[] }>(app, 'waitingRows', run ? { run } : {}, { collections: ['importWaits', 'importRuns'] })
  const rows = list.data?.rows ?? []
  if (!rows.length) return null
  const what = (w: Waiting) => {
    if (w.target === 'balances') {
      const left = typeof w.values.left === 'number' ? formatNumber(w.values.left, locale) : text(w.values.left)
      return t('waitBalance', { year: text(w.values.year ?? text(w.values.asOf).slice(0, 4)), left })
    }
    const startDate = text(w.values.startDate)
    return [text(w.values.type), startDate ? periodText({ startDate, endDate: text(w.values.endDate) || startDate }, locale) : ''].filter(Boolean).join(' · ')
  }
  const shown = run ? rows : [...rows].sort((a, b) => text(a.named).localeCompare(text(b.named), locale) || a.line - b.line)
  return (
    <Section title={t('waitTitle')} description={t(run ? 'waitRunHint' : 'waitAllHint')}>
      <Table
        columns={[
          ...(run ? [{ key: 'line', label: t('waitRow'), type: 'number' as const, width: 'sm' as const }] : []),
          { key: 'person', label: t('waitPerson') },
          { key: 'what', label: t('waitWhat') },
          { key: 'state', label: t('waitState'), type: 'badge', width: 'sm', tones: Object.fromEntries(Object.entries(TONES).map(([s, tone]) => [t(`waitState_${s}` as Key), tone])) },
          { key: 'reason', label: t('waitReason'), width: 'lg' },
        ]}
        rows={shown.map((w) => ({ id: w.id, line: w.line, person: text(w.named), what: what(w), state: t(`waitState_${w.state}` as Key), reason: text(w.reason) }))}
      />
    </Section>
  )
}
