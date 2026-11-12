import { useShellContext } from '@openbase/app-sdk/ui'
import { stringsFor, type UiStrings } from './strings'

export { fill, stringsFor, type UiStrings } from './strings'

export function useStrings(): UiStrings {
  return stringsFor(useShellContext().locale)
}

export function titles(key: keyof UiStrings['titles']): Record<string, string> {
  return { de: stringsFor('de').titles[key], pl: stringsFor('pl').titles[key], nb: stringsFor('nb').titles[key] }
}

export function useFormat() {
  const { locale } = useShellContext()
  return {
    date: (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : ''),
    day: (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(locale, { dateStyle: 'medium' }) : ''),
    locale,
  }
}
