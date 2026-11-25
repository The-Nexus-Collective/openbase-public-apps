import { useShellContext } from '@openbase/app-sdk/ui'
import { languageOf, textFor } from './strings'

export * from './strings'

export function useT() {
  const { locale } = useShellContext()
  return { t: textFor(languageOf(locale)), locale: locale || 'en-GB' }
}
