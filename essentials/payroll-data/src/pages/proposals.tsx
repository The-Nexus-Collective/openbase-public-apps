import { useState } from 'react'
import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { EmptyState, notify, Page, Section, Table } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { Values } from '../../rules/fields'
import { Confirm } from '../confirm'
import { areaKey, fieldKey } from '../fields'
import { Help, PayrollOnly } from '../help'
import { attempt, formatDate, useRoles, useT } from '../i18n'
import type { Entity } from './home'

type Open = { id: string; person: string; legalEntity: string; area: string; validFrom: string; changes: Values; approval: string | null; createdAt: string; own: boolean }

/** Changes people proposed that wait for the payroll roles, where no Approvals app decides them. */
export function ProposalsPage() {
  const { t, locale } = useT()
  const { payroll, loading } = useRoles()
  const res = useReadAction<{ items: Open[] }>(app, 'openProposals', payroll ? {} : null, { collections: ['proposals'] })
  const entities = useReadAction<{ items: Entity[] }>(app, 'legalEntityList', payroll ? {} : null, { collections: ['settings'] })
  const decide = useAction(app, 'decideProposal')
  const [deciding, setDeciding] = useState<{ p: Open; decision: 'approve' | 'decline' } | null>(null)
  const items = res.data?.items ?? []
  const entityName = (ref: string) => entities.data?.items.find((e) => e.ref === ref)?.name ?? ''
  const fields = (p: Open) => Object.keys(p.changes).map((k) => t(fieldKey(k))).join(', ')
  // Row actions stand on every row (OPEN-267 #19): a change that is not decided here says where it is.
  function onRow(actionId: string, p: Open | undefined) {
    if (!p) return
    if (p.approval) return void notify({ message: t('decideInApprovals'), tone: 'neutral' })
    if (p.own) return void notify({ message: t('notOwnChange'), tone: 'neutral' })
    setDeciding({ p, decision: actionId === 'approve' ? 'approve' : 'decline' })
  }
  return (
    <Page title={t('proposals')} subtitle={t('proposalsHint')} icon="inbox" actions={payroll ? <Help terms={['proposal', 'proposalFromApps', 'approvals']} /> : undefined}>
      {!loading && !payroll ? (
        <PayrollOnly />
      ) : items.length ? (
        <Section title={t('proposalsWaiting')} description={t('proposalsWaitingHint')}>
          <Table
            columns={[
              { key: 'person', label: t('name'), type: 'person' },
              { key: 'entity', label: t('legalEntity') },
              { key: 'area', label: t('area') },
              { key: 'from', label: t('validFrom') },
              { key: 'fields', label: t('changedFields') },
              { key: 'where', label: t('decidedIn') },
            ]}
            rows={items.map((p) => ({
              id: p.id,
              person: p.person,
              entity: entityName(p.legalEntity),
              area: t(areaKey(p.area)),
              from: formatDate(p.validFrom, locale),
              fields: fields(p),
              where: p.approval ? t('inApprovals') : t('here'),
            }))}
            rowActions={[
              { id: 'approve', label: t('confirm'), icon: 'check' },
              { id: 'decline', label: t('decline'), icon: 'x' },
            ]}
            onRowAction={(d) => onRow(d.actionId, items.find((p) => p.id === d.rowId))}
          />
        </Section>
      ) : (
        <EmptyState icon="inbox" title={t('noProposals')} description={t('noProposalsHint')} />
      )}
      {deciding && (
        <Confirm
          title={t(deciding.decision === 'approve' ? 'confirmChangeTitle' : 'declineChangeTitle', { area: t(areaKey(deciding.p.area)) })}
          text={t(deciding.decision === 'approve' ? 'confirmChangeText' : 'declineChangeText', { fields: fields(deciding.p), day: formatDate(deciding.p.validFrom, locale) })}
          action={t(deciding.decision === 'approve' ? 'confirm' : 'decline')}
          tone={deciding.decision === 'approve' ? 'primary' : 'danger'}
          note={{ label: t('note'), hint: t('decisionNoteHint') }}
          loading={decide.loading}
          onConfirm={(note) => attempt(t, () => decide.run({ proposal: deciding.p.id, decision: deciding.decision, ...(note ? { note } : {}) }))}
          onClose={() => setDeciding(null)}
        />
      )}
    </Page>
  )
}
