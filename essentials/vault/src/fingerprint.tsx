import { Checkbox, Stack, Text } from '@openbase/app-sdk/ui'

export const formatFingerprint = (value: string | null) => value?.match(/.{1,4}/g)?.join(' ') ?? ''

export function Fingerprint({ value }: { value: string | null }) {
  return <Text size="lg" weight="medium" numeric>{formatFingerprint(value)}</Text>
}

export function FingerprintCheck({ who, fingerprint, checked, onChange }: { who: string; fingerprint: string | null; checked: boolean; onChange: (checked: boolean) => void }) {
  return <Stack>
    <Text tone="muted">Ask {who} to open More, then My fingerprint, and read it to you on a call or in person. It must match exactly.</Text>
    <Fingerprint value={fingerprint} />
    <Checkbox label={`I compared it with ${who} and it matches`} checked={checked} onChange={onChange} />
  </Stack>
}
