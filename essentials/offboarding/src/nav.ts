import type { Key } from '../shared/strings'

/** An entry of the app's navigation the shell draws next to its pages. */
export type NavEntry = { title: string; path: string; icon: string }

/**
 * The settings, in the navigation only for HR (offboarding). HR's start page is the run list and everyone else's their
 * tasks with their own offboarding, so the run list has no entry of its own.
 */
export function navEntries(who: { hr: boolean }, t: (key: Key) => string): NavEntry[] {
  return who.hr ? [{ title: t('setup'), path: '/setup', icon: 'settings' }] : []
}
