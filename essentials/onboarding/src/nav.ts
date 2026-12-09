import type { Key } from '../shared/strings'

/** An entry of the app's navigation the shell draws next to its pages. */
export type NavEntry = { title: string; path: string; icon: string }

/**
 * The pages only some people use, in the navigation only for them (OPEN-245): the run list for members (managers,
 * buddies and mentors), starting onboardings, the reports and the settings for HR, whose start page is the run list
 * already. A guest before the start sees their own onboarding and their tasks.
 */
export function navEntries(who: { hr: boolean; guest: boolean }, t: (key: Key) => string): NavEntry[] {
  const out: NavEntry[] = []
  if (!who.guest && !who.hr) out.push({ title: t('onboardings'), path: '/runs', icon: 'list' })
  if (who.hr) out.push({ title: t('startOnboardings'), path: '/start', icon: 'play' }, { title: t('reports'), path: '/reports', icon: 'chart' }, { title: t('setup'), path: '/setup', icon: 'settings' })
  return out
}
