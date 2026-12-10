import { useCollection } from '@openbase/app-sdk/react'
import { EmptyState, Page, Table } from '@openbase/app-sdk/ui'
import type { Where } from '@openbase/app-sdk'
import app from '../../openbase.app'
import { formatNumber, periodText, typeName, useAccess, useT } from '../i18n'

/** Requests and cancellations of the manager's reports (and for HR, everyone's) that wait for a decision in Leave. */
export function TeamPage() {
  const { t, locale } = useT()
  const { hr, reports } = useAccess()
  const scope: Where = hr ? {} : { person: { in: reports.slice(0, 50) } }
  const open = useCollection(app, 'absences', { where: { ...scope, state: 'requested' }, orderBy: { field: 'startDate', direction: 'asc' }, limit: 200 })
  const cancelling = useCollection(app, 'absences', { where: { ...scope, state: 'approved', cancelAsked: true }, orderBy: { field: 'startDate', direction: 'asc' }, limit: 200 })
  // What Approvals decides is not decided here.
  const rows = [...open.items.filter((a) => !a.approval), ...cancelling.items.filter((a) => !a.cancelApproval)]
  return (
    <Page title={t('team')} subtitle={t('teamHint')} icon="inbox">
      {rows.length ? (
        <Table
          columns={[
            { key: 'person', label: t('person'), type: 'person' },
            { key: 'period', label: t('period') },
            { key: 'type', label: t('type') },
            { key: 'takes', label: t('takes'), align: 'end', width: 'sm' },
          ]}
          rows={rows.map((a) => ({ id: a.id, person: a.person, period: periodText(a, locale), type: `${typeName(t, a.type ?? a.shownAs)}${a.cancelAsked ? ` · ${t('cancelAsked')}` : ''}`, takes: a.amount ? formatNumber(a.amount, locale) : '' }))}
          rowPath="/absences/{id}"
        />
      ) : (
        <EmptyState icon="check-circle" title={t('noneToDecide')} description={t('noneToDecideHint')} />
      )}
    </Page>
  )
}
