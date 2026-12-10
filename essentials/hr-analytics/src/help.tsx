import { Popover, Stack, Text } from '@openbase/app-sdk/ui'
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
