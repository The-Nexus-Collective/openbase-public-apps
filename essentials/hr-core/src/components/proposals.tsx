import { useAction, useReadAction } from '@openbase/app-sdk/react'
import { List, ListItem, Section } from '@openbase/app-sdk/ui'
import app from '../../openbase.app'
import type { ProposalArea, ProposalReason, ProposalState, SelfArea, SelfMode } from '../../shared/proposals'
import { attempt, formatDate, type Rec } from '../hr'
import { useT } from '../i18n'

type ProposalRow = Rec<'proposals'> & { area: ProposalArea; state: ProposalState; reason?: ProposalReason | null }
export type PersonProposals = { open: ProposalRow[]; decided: ProposalRow[]; modes: Record<SelfArea, SelfMode> | null }

/** Changes proposed about a person, as far as the viewer may read them, and how the person may change their own data. */
export function useProposals(employee: string): PersonProposals & { loading: boolean } {
  const { data, loading } = useReadAction<PersonProposals>(app, 'personProposals', employee ? { employee } : null, { collections: ['proposals', 'legalEntities', 'employments'] })
  return { open: data?.open ?? [], decided: data?.decided ?? [], modes: data?.modes ?? null, loading }
}

/**
 * What waits for approval about a person, and what was decided last: who
 * proposed it reads it here and may withdraw it; HR sees it too. Approvers
 * decide in the Approvals app.
 */
export function Proposals({ employee, data }: { employee: string; data: PersonProposals }) {
  const { t, locale } = useT()
  const withdraw = useAction(app, 'withdrawProposal')
  const recent = data.decided.slice(0, 3)
  if (!employee || (!data.open.length && !recent.length)) return null
  const title = (p: ProposalRow) => [t(`proposalArea_${p.area}`), p.validFrom ? t('fromDate', { date: formatDate(p.validFrom, locale) }) : null].filter(Boolean).join(' · ')
  const outcome = (p: ProposalRow) => (p.reason && p.reason !== 'direct' ? t(`proposalReason_${p.reason}`) : (p.note ?? undefined))
  return (
    <Section title={t('proposals')} description={data.open.length ? t('proposalsHint') : undefined}>
      <List>
        {[...data.open, ...recent].map((p) => (
          <ListItem
            key={p.id}
            icon={p.state === 'inApproval' ? 'clock' : 'history'}
            title={title(p)}
            subtitle={outcome(p)}
            meta={t(`proposalState_${p.state}`)}
            menu={p.state === 'inApproval' ? [{ id: 'withdraw', label: t('withdrawProposal'), icon: 'undo', tone: 'danger' }] : undefined}
            onMenuSelect={() => void attempt(() => withdraw.run({ proposal: p.id }))}
          />
        ))}
      </List>
    </Section>
  )
}
