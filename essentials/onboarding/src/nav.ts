import type { Key } from '../shared/strings'

/** An entry of the app's navigation the shell draws next to its pages. */
export type NavEntry = { title: string; path: string; icon: string }

/**
 * The whole navigation, one entry per page and none twice (OPEN-245, Till's review 2026-12-10). The start page is
 * HR's list of onboardings ("Onboardings") and everyone else's own tasks ("My tasks"), so it carries that name: HR
 * also gets My tasks, starting onboardings, the reports and the settings; a member (manager, buddy, mentor) also gets
 * the onboardings they may see; a guest before the start only their tasks.
 */
export function navEntries(who: { hr: boolean; guest: boolean }, t: (key: Key) => string): NavEntry[] {
  if (who.hr)
    return [
      { title: t('onboardings'), path: '/', icon: 'briefcase' },
      { title: t('myTasks'), path: '/tasks', icon: 'check' },
      { title: t('startOnboardings'), path: '/start', icon: 'play' },
      { title: t('reports'), path: '/reports', icon: 'chart' },
      { title: t('setup'), path: '/setup', icon: 'settings' },
    ]
  const tasks = { title: t('myTasks'), path: '/', icon: 'check' }
  return who.guest ? [tasks] : [tasks, { title: t('onboardings'), path: '/runs', icon: 'list' }]
}
