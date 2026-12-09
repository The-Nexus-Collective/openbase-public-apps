import { EmptyState, Popover, Stack, Text } from '@openbase/app-sdk/ui'
import type { Key } from '../shared/strings'
import { useT } from './i18n'

/** The words of the in-app help: each has a name (`term_<word>`) and 1–3 sentences (`termText_<word>`): what it is, when you need it, an example. */
export const TERMS = [
  'monthClose',
  'heldBack',
  'checks',
  'passWarning',
  'fourEyes',
  'reopen',
  'correction',
  'proRata',
  'variableItems',
  'payComponents',
  'absenceQuestions',
  'exitNotes',
  'masterData',
  'areas',
  'validFrom',
  'notOnPayroll',
  'category',
  'payslip',
  'proposal',
  'proposalFromApps',
  'approvals',
  'draftFinal',
  'readable',
  'monthFile',
  'csv',
  'datevLodas',
  'exportReport',
  'mapping',
  'readableParts',
  'employerNumbers',
  'advisorClient',
  'payDay',
  'reminderDay',
  'payrollTeam',
  'advisor',
  'countryRules',
  'reviewed',
  'handover',
  'exitReaders',
  'proposers',
  'factsReaders',
] as const
export type Term = (typeof TERMS)[number]

/** A labelled button, as in HR Time (#1900), that explains the words of a section, each in a few sentences. */
export function Help({ terms }: { terms: readonly Term[] }) {
  const { t } = useT()
  return (
    <Popover label={t('helpTerms')} variant="ghost" size="sm" width="lg" align="end">
      <Stack gap="md">
        {terms.map((term) => (
          <Stack key={term} gap="xs">
            <Text weight="medium">{t(`term_${term}` as Key)}</Text>
            <Text tone="muted">{t(`termText_${term}` as Key)}</Text>
          </Stack>
        ))}
      </Stack>
    </Popover>
  )
}

/** What a page of the payroll roles shows anyone else: whose page it is and where their own data is. */
export function PayrollOnly() {
  const { t } = useT()
  return <EmptyState icon="lock" title={t('onlyPayroll')} description={t('onlyPayrollHint')} />
}
