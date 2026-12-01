import { useAction, usePeople, useReadAction } from '@openbase/app-sdk/react'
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

type HistoryChange = {
  id: string
  area: ProposalArea
  state: ProposalState
  reason: ProposalReason | null
  validFrom: string | null
  until: string | null
  requestedBy: string | null
  requestedAt: string
  decidedBy: string | null
  decidedAt: string | null
  note: string | null
  lines: { label: string; value: string }[]
}

/**
 * The changes proposed about a person, for their history: what changed, who
 * asked for it and who decided, beside the field history. The field history
 * shows HR Core as the editor of an approved change; this names the people.
 */
export function ProposalHistory({ employee }: { employee: string }) {
  const { t, locale, lang } = useT()
  const { data } = useReadAction<{ changes: HistoryChange[] }>(app, 'proposalHistory', { employee, language: lang }, { collections: ['proposals'] })
  const changes = data?.changes ?? []
  const names = usePeople(app, { ids: changes.flatMap((c) => [c.requestedBy, c.decidedBy]).filter((id): id is string => Boolean(id)) })
  if (!changes.length) return null
  const at = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
  const decided = (c: HistoryChange) => {
    const by = { name: names.name(c.decidedBy), date: c.decidedAt ? at(c.decidedAt) : '' }
    if (c.state === 'applied') return c.decidedBy ? t('approvedByOn', by) : c.reason && c.reason !== 'direct' ? t(`proposalReason_${c.reason}`) : t('appliedAtOnce')
    if (c.state === 'declined') return c.decidedBy ? t('declinedByOn', by) : c.reason && c.reason !== 'direct' ? t(`proposalReason_${c.reason}`) : t('proposalState_declined')
    if (c.state === 'withdrawn') return c.decidedBy ? t('withdrawnByOn', by) : t('proposalState_withdrawn')
    return t(`proposalState_${c.state}`)
  }
  return (
    <Section title={t('proposalHistory')} description={t('proposalHistoryHint')}>
      <List>
        {changes.map((c) => (
          <ListItem
            key={c.id}
            icon={c.state === 'inApproval' ? 'clock' : c.state === 'applied' ? 'check' : 'history'}
            title={[t(`proposalArea_${c.area}`), c.validFrom ? t('fromDate', { date: formatDate(c.validFrom, locale) }) : null, c.until ? t('untilDate', { date: formatDate(c.until, locale) }) : null].filter(Boolean).join(' · ')}
            subtitle={[...c.lines.map((l) => `${l.label}: ${l.value}`), c.state === 'failed' || c.state === 'declined' ? c.note : null].filter(Boolean).join(' · ') || undefined}
            meta={[t('requestedByOn', { name: names.name(c.requestedBy), date: at(c.requestedAt) }), decided(c)].join(' · ')}
          />
        ))}
      </List>
    </Section>
  )
}
