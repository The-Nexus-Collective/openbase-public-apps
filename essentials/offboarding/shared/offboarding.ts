import { ENGINE_KINDS } from '../engine/types'

/** Every language the platform speaks (`LOCALES` in apps/web/src/i18n/config.ts); English is the source. */
export const LOCALES = ['en', 'de', 'pl', 'nb'] as const

/**
 * Offboarding's step kinds: the engine's, plus the exit documents the app draws
 * (the German leave certificate, the Polish work certificate and retention
 * notice, O12) and the step that opens a reference (O27).
 */
export const KINDS = [...ENGINE_KINDS, 'document', 'reference'] as const
export type Kind = (typeof KINDS)[number]

/**
 * The days Offboarding's deadlines count from (§5, O8): the end of the
 * employment (`employment@1.exitDate`), the last working day (the end when
 * none is recorded) and the day the notice was given, which HR records on the run.
 */
export const ANCHORS = ['exit', 'lastWorkingDay', 'notice'] as const

/** Offboarding adds no roles of its own: responsible people are the engine's roles, teams, groups and named people. */
export const EXTRA_ROLES = [] as const

/** What a mail may fill in from the run's copied values (§3); never a sensitive field. */
export const PLACEHOLDERS = ['firstName', 'lastName', 'name', 'exitDate', 'lastWorkingDay', 'jobTitle', 'location', 'workEmail', 'legalEntity', 'manager'] as const
