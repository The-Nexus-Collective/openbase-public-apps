import { ENGINE_KINDS } from '../engine/types'

/** Every language the platform speaks (`LOCALES` in apps/web/src/i18n/config.ts); English is the source. */
export const LOCALES = ['en', 'de', 'pl', 'nb'] as const

/**
 * Onboarding's step kinds: the engine's, plus the welcome mail (O2) and the guest
 * invite before the start (O3).
 */
export const KINDS = [...ENGINE_KINDS, 'welcome', 'guest'] as const
export type Kind = (typeof KINDS)[number]

/**
 * The days Onboarding's deadlines count from (§5, O8): the agreed start
 * (`employment@1.startDate`), the first working day on or after it, and the day
 * the hire was recorded.
 */
export const ANCHORS = ['start', 'firstWork', 'hired'] as const

/** Onboarding's own roles on a run (O6): people fields, responsible for steps, never approvers. */
export const EXTRA_ROLES = ['buddy', 'mentor'] as const

/** What a mail may fill in from the run's copied values (§3); never a sensitive field. */
export const PLACEHOLDERS = ['firstName', 'lastName', 'name', 'startDate', 'jobTitle', 'location', 'workEmail', 'legalEntity', 'manager', 'buddy', 'mentor'] as const
