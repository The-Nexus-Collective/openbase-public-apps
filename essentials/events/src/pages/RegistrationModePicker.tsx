import { SegmentedControl, Stack, Text } from '@openbase/app-sdk/ui'
import type { RegistrationMode } from '../../shared/rsvp'
import { useStrings } from '../i18n'

export function RegistrationModePicker({ value, onChange }: { value: RegistrationMode; onChange: (mode: RegistrationMode) => void }) {
  const { mode } = useStrings()
  return (
    <Stack gap="sm">
      <SegmentedControl
        label={mode.label}
        value={value}
        options={[{ value: 'simple', label: mode.simple }, { value: 'ticket', label: mode.ticket }]}
        onChange={(v) => onChange(v === 'simple' ? 'simple' : 'ticket')}
      />
      <Text tone="muted">{value === 'simple' ? mode.simpleHelp : mode.ticketHelp}</Text>
    </Stack>
  )
}
