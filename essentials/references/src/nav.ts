import type { Key } from '../shared/strings'

/** An entry of the app's navigation the shell draws next to its pages. */
export type NavEntry = { title: string; path: string; icon: string }

/** The text modules are the app's settings: in the navigation only for HR (references). */
export function navEntries(who: { hr: boolean }, t: (key: Key) => string): NavEntry[] {
  return who.hr ? [{ title: t('modules'), path: '/modules', icon: 'settings' }] : []
}
