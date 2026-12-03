import { useShellContext } from '@openbase/app-sdk/ui'
import { languageOf, textFor } from './strings'

export * from './strings'

export function useT() {
  const { locale, language } = useShellContext()
  return languageContext(language, locale)
}

export function languageContext(language: string | undefined, locale: string | undefined) {
  const preferred = (language || locale || 'en-GB').replace(/_/g, '-')
  let tag: string
  try { tag = Intl.getCanonicalLocales(preferred)[0] ?? 'en-GB' } catch { tag = 'en-GB' }
  return { t: textFor(languageOf(tag)), locale: tag }
}
