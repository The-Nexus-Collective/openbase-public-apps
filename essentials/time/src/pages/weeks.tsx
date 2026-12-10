import { useState } from 'react'
import { useAction, useCollection } from '@openbase/app-sdk/react'
import { Section, notify } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import { EXCEPTION_KINDS, type Exception } from '../../shared/states'
import type { Key } from '../../shared/strings'
import { attempt, formatDate, useT } from '../i18n'
import { Confirm } from '../confirm'
import { Table } from '../table'

const NOBODY = '00000000-0000-4000-8000-000000000000'
const kindText = (k: string) => `exception_${k.replace(/-/g, '_')}` as Key

/** The weeks of one's reports (HR: everyone's) with exceptions waiting for a decision in Time (T10). */
export function WeeksToDecide({ people }: { people: string[] | null }) {
  const { t, locale } = useT()
  const decide = useAction(app, 'decideWeek')
  const [deciding, setDeciding] = useState<{ id: string; approve: boolean } | null>(null)
  const { items } = useCollection(app, 'weeks', {
    where: { ...(people === null ? {} : { person: { in: people.length ? people.slice(0, 50) : [NOBODY] } }), state: 'asked' },
    orderBy: { field: 'week', direction: 'asc' },
    limit: 200,
  })
  if (!items.length) return null
  const rows = items.map((w) => {
    const reasons = (Array.isArray(w.reasons) ? (w.reasons as Exception[]) : []).filter((r) => (EXCEPTION_KINDS as readonly string[]).includes(r.kind))
    return {
      id: w.id,
      person: w.person,
      week: formatDate(w.week, locale),
      exceptions: [...new Set(reasons.map((r) => t(kindText(r.kind))))].join(', '),
      where: w.approval ? t('inApprovals') : t('week_asked'),
    }
  })
  return (
    <Section title={t('weeksToDecide')} description={t('weeksHint')}>
      <Table
        columns={[
          { key: 'person', label: t('person'), type: 'person' },
          { key: 'week', label: t('week') },
          { key: 'exceptions', label: t('exceptions') },
          { key: 'where', label: t('state'), width: 'sm' },
        ]}
        rows={rows}
        rowActions={[
          { id: 'approve', label: t('approve'), icon: 'check' },
          { id: 'reject', label: t('reject'), icon: 'x', tone: 'danger' },
        ]}
        onRowAction={(detail) => {
          const w = items.find((x) => x.id === detail.rowId)
          if (!w) return
          // Approvals decides a week it was asked about; deciding it here too would decide it twice.
          if (w.approval) return void notify({ message: t('weekInApprovals'), tone: 'neutral' })
          if (detail.actionId === 'approve' || detail.actionId === 'reject') setDeciding({ id: w.id, approve: detail.actionId === 'approve' })
        }}
      />
      {deciding && (
        <Confirm
          title={deciding.approve ? t('approveWeekTitle') : t('rejectWeekTitle')}
          text={deciding.approve ? t('approveWeekText') : t('rejectWeekText')}
          action={deciding.approve ? t('approve') : t('reject')}
          tone={deciding.approve ? 'primary' : 'danger'}
          note={{ label: deciding.approve ? 'note' : 'rejectReason', hint: 'decisionNoteHint' }}
          noteRequired={!deciding.approve}
          loading={decide.loading}
          onConfirm={(note) => attempt(t, () => decide.run({ week: deciding.id, approve: deciding.approve, ...(note ? { note } : {}) }))}
          onClose={() => setDeciding(null)}
        />
      )}
    </Section>
  )
}
