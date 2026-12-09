import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { EmptyState, Page, Table } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Values } from '../../rules/fields'
import { areaKey, fieldKey } from '../fields'
import { Help, PayrollOnly } from '../help'
import { attempt, formatDate, useRoles, useT } from '../i18n'

type Open = { id: string; area: string; validFrom: string; changes: Values; approval: string | null; createdAt: string; own: boolean }

/** Changes people proposed that wait for the payroll roles, where no Approvals app decides them. */
export function ProposalsPage() {
  const { t, locale } = useT()
  const { payroll, loading } = useRoles()
  const res = useReadAction<{ items: Open[] }>(app, 'openProposals', payroll ? {} : null, { collections: ['proposals'] })
  const decide = useAction(app, 'decideProposal')
  const items = res.data?.items ?? []
  return (
    <Page title={t('proposals')} subtitle={t('proposalsHint')} icon="inbox" actions={payroll ? <Help terms={['proposal', 'proposalFromApps', 'approvals']} /> : undefined}>
      {!loading && !payroll ? (
        <PayrollOnly />
      ) : items.length ? (
        <Table
          columns={[
            { key: 'area', label: t('area') },
            { key: 'from', label: t('validFrom'), width: 'sm' },
            { key: 'fields', label: t('changedFields') },
            { key: 'where', label: t('decidedIn') },
          ]}
          rows={items.map((p) => ({
            id: p.id,
            area: t(areaKey(p.area)),
            from: formatDate(p.validFrom, locale),
            fields: Object.keys(p.changes).map((k) => t(fieldKey(k))).join(', '),
            where: p.approval ? t('inApprovals') : t('here'),
          }))}
          rowActions={[
            { id: 'approve', label: t('confirm'), icon: 'check' },
            { id: 'decline', label: t('decline'), icon: 'x' },
          ]}
          onRowAction={(d) => void attempt(t, () => decide.run({ proposal: d.rowId, decision: d.actionId === 'approve' ? 'approve' : 'decline' }))}
        />
      ) : (
        <EmptyState icon="inbox" title={t('noProposals')} description={t('noProposalsHint')} />
      )}
    </Page>
  )
}
