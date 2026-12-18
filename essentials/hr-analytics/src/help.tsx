import { useState } from 'react'
import { Button, Dialog, EmptyState, Popover, Stack, Text } from '@openbase/app-sdk/ui'
import { useT, type Key } from './i18n'

/** The figures the in-app help explains, each with a name (`term_<figure>`) and how it is counted (`termText_<figure>`). */
export const TERMS = ['asOf', 'headcount', 'fte', 'hires', 'exits', 'turnover', 'voluntaryTurnover', 'averageHeadcount', 'tenure', 'joiningLeaving', 'withoutFte', 'payFullTime', 'median', 'change', 'payDifference', 'minimumGroup', 'payGap', 'payMinimum'] as const
export type Term = (typeof TERMS)[number]

/** A labelled button, as in HR Time (#1900), that says how the figures of a section are counted, each in a few sentences. */
export function Help({ terms }: { terms: readonly Term[] }) {
  const { t } = useT()
  return (
    <Popover label={t('helpFigures')} variant="ghost" size="sm" width="lg" align="end">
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

/**
 * In place of the figures while the reader may read nobody at HR Core. HR Analytics cannot tell an empty HR Core from
 * a reader HR Core shows nobody, so it says both, and where HR adds people: the SDK has no link to another app or its
 * store page, so a dialog says where instead (the first tester of HR Leave, 2026-12-18).
 */
export function NothingToCount() {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  return (
    <Stack gap="sm" align="center">
      <EmptyState icon="chart" title={t('nothingToSee')} description={t('nothingToSeeHint')} />
      <Button variant="primary" icon="info" onPress={() => setOpen(true)}>
        {t('addPeopleHow')}
      </Button>
      <Dialog
        open={open}
        title={t('addPeople')}
        description={t('addPeopleWhere')}
        onClose={() => setOpen(false)}
        actions={
          <Button variant="secondary" onPress={() => setOpen(false)}>
            {t('close')}
          </Button>
        }
      />
    </Stack>
  )
}
