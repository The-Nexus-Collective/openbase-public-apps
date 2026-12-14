import { Canvas } from '@openbase/app-sdk/ui'
import { THEMES, type Theme } from '../../shared/starter'
import type { PickerProps } from '../canvas/Directory'
import { useStrings } from '../i18n'

export function ThemePicker({ selected, onChange }: { selected: Theme; onChange: (choice: Theme) => void }) {
  const { experience: labels } = useStrings()
  return (
    <Canvas<PickerProps, Theme>
      entry="themes"
      bare
      label={labels.themes}
      height={152}
      props={{ selected, labels }}
      onMessage={(theme) => {
        if (THEMES.includes(theme)) onChange(theme)
      }}
    />
  )
}
