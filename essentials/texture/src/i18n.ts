import { useShellContext } from '@openbase/app-sdk/ui'
import { stringsFor, type Strings } from './strings'

export function useStrings(): Strings {
  return stringsFor(useShellContext().locale)
}
