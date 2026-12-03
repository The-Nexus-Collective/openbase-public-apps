import { Stack, Text } from '@openbase/app-sdk/ui'
import { WEEK_ATTRIBUTES } from '../../shared/conditions'
import type { Key } from '../../shared/strings'
import { useT } from '../i18n'
import { Table } from '../table'

/** The names a policy in Approvals compares for a week of Time (§10), on the Settings page. */
export function WeekConditions() {
  const { t } = useT()
  return (
    <Stack gap="sm">
      <Text weight="medium">{t('conditions')}</Text>
      <Text tone="muted">{t('conditionsHint')}</Text>
      <Table
        columns={[
          { key: 'name', label: t('conditionName'), width: 'md' },
          { key: 'meaning', label: t('conditionMeaning') },
        ]}
        rows={WEEK_ATTRIBUTES.map((a) => ({ id: a, name: a, meaning: t(`cond_${a}` as Key) }))}
      />
    </Stack>
  )
}
