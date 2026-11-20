import { Checkbox, Stack, Text } from '@openbase/app-sdk/ui'
import { useT } from './i18n'

export const formatFingerprint = (value: string | null) => value?.match(/.{1,4}/g)?.join(' ') ?? ''

export function Fingerprint({ value }: { value: string | null }) {
  return <Text size="lg" weight="medium" numeric>{formatFingerprint(value)}</Text>
}

export function FingerprintCheck({ who, fingerprint, checked, onChange }: { who: string; fingerprint: string | null; checked: boolean; onChange: (checked: boolean) => void }) {
  const { t } = useT()
  return <Stack>
    <Text tone="muted">{t('fingerprintAsk', { who })}</Text>
    <Fingerprint value={fingerprint} />
    <Checkbox label={t('fingerprintMatches', { who })} checked={checked} onChange={onChange} />
  </Stack>
}
