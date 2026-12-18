import { useState } from 'react'
import { useReadAction } from '@openbase/app-sdk/react'
import { Button, Dialog, EmptyState, Popover, Stack, Text } from '@openbase/app-sdk/ui'
import app from '../openbase.app'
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

/**
 * What to do in HR Core to add people. The SDK has no link to another app or its store page, so this says where
 * instead of going there.
 */
export function AddPeopleDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT()
  return (
    <Dialog
      open={open}
      title={t('setup_people')}
      description={t('setup_people_where')}
      onClose={onClose}
      actions={
        <Button variant="secondary" onPress={onClose}>
          {t('closeDialog')}
        </Button>
      }
    />
  )
}

/** Whether HR Core has an employment payroll reads; null while it loads or when not asked. */
export function usePeopleReady(ask: boolean): boolean | null {
  const ready = useReadAction<{ people: boolean }>(app, 'peopleReady', ask ? {} : null, { collections: [] })
  return ask && ready.data ? ready.data.people : null
}

/** In place of an empty table while HR Core has no people: why, and where to add them. */
export function NoPeople() {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  return (
    <Stack gap="sm" align="center">
      <EmptyState icon="users" title={t('hrCoreEmpty')} description={t('hrCoreEmptyHint')} />
      <Button variant="primary" icon="info" onPress={() => setOpen(true)}>
        {t('hrCoreEmptyHow')}
      </Button>
      <AddPeopleDialog open={open} onClose={() => setOpen(false)} />
    </Stack>
  )
}
