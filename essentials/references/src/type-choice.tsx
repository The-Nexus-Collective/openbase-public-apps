import { SegmentedControl, Stack, Text } from '@openbase/app-sdk/ui'
import { REFERENCE_TYPES, type ReferenceType } from '../shared/references'
import type { Key } from '../shared/strings'
import { Help } from './help'
import { useT } from './i18n'

/** Simple or qualified when asking for a reference: simple unless the person asks for performance and conduct (OD23). */
export function TypeChoice({ value, onChange }: { value: ReferenceType; onChange: (type: ReferenceType) => void }) {
  const { t } = useT()
  return (
    <Stack gap="xs">
      <Stack direction="horizontal" gap="xs" align="center">
        <Text weight="medium">{t('type')}</Text>
        <Help terms={['type']} />
      </Stack>
      <SegmentedControl value={value} onChange={(v) => onChange(v as ReferenceType)} options={REFERENCE_TYPES.map((x) => ({ value: x, label: t(`typeShort_${x}` as Key) }))} />
    </Stack>
  )
}
