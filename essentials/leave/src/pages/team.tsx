import { useCollection } from '@openbase/app-sdk/react'
import { EmptyState, Page, Table } from '@openbase/app-sdk/ui'
import type { Where } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { formatNumber, periodText, typeName, useAccess, useT } from '../i18n'

/** Requests of the manager's reports (and for HR, everyone's) that wait for a decision in Leave. */
export function TeamPage() {
  const { t, locale } = useT()
  const { hr, reports } = useAccess()
  const where: Where = hr ? { state: 'requested' } : { state: 'requested', person: { in: reports.slice(0, 50) } }
  const open = useCollection(app, 'absences', { where, orderBy: { field: 'startDate', direction: 'asc' }, limit: 200 })
  const rows = open.items.filter((a) => !a.approval)
  return (
    <Page title={t('team')} icon="users">
      {rows.length ? (
        <Table
          columns={[
            { key: 'person', label: t('person'), type: 'person' },
            { key: 'period', label: t('from') },
            { key: 'type', label: t('type') },
            { key: 'takes', label: t('takes'), align: 'end', width: 'sm' },
          ]}
          rows={rows.map((a) => ({ id: a.id, person: a.person, period: periodText(a, locale), type: typeName(t, a.type ?? a.shownAs), takes: a.amount ? formatNumber(a.amount, locale) : '' }))}
          rowPath="/absences/{id}"
        />
      ) : (
        <EmptyState icon="check-circle" title={t('noneToDecide')} description={t('noneToDecideHint')} />
      )}
    </Page>
  )
}
