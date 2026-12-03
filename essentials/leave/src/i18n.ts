import { useStrings } from '@openbase/app-sdk/ui'
import { strings } from '../shared/strings'

export function useT() {
  const { t, locale } = useStrings(strings)
  return { t, locale }
}

export type T = ReturnType<typeof useT>['t']
