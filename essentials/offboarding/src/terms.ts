import type { Key } from '../shared/strings'

/** The terms an HR person may not know, each explained where it is used instead of in a manual. */
export const TERMS = [
  'offboarding',
  'template',
  'rules',
  'version',
  'step',
  'kind',
  'responsible',
  'deadline',
  'blocksDismissal',
  'group',
  'legalSteps',
  'handover',
  'hrScope',
  'release',
  'noticeOn',
  'dismissal',
  'exitDocument',
] as const
export type Term = (typeof TERMS)[number]

/** The strings a term needs in every language: its name, what it is and when it is needed or not, and an example. */
export const termKeys = (term: Term): Key[] => [`term_${term}`, `help_${term}`, `help_${term}_example`] as Key[]

/** Terms for something HR may or may not need: their help asks "When do I need this?"; the others "What does this mean?". */
export const WHEN: ReadonlySet<Term> = new Set<Term>(['template', 'step', 'group', 'legalSteps', 'handover', 'hrScope', 'release', 'rules'])
