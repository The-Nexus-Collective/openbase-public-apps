import { ENGINE_KINDS } from '../engine/types'

/** Every language the platform speaks (`LOCALES` in apps/workspace-portal/src/i18n/config.ts); English is the source. */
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

/** How the written notice was handed over (OD18): always on paper, so in person or by a delivery with proof. */
export const DELIVERY = ['handedOver', 'messenger', 'registeredMail', 'courier'] as const

/** The works council's hearing (OD19). */
export const HEARING_KINDS = ['ordinary', 'extraordinary'] as const
export const HEARING_ANSWERS = ['none', 'agreed', 'concerns', 'objection'] as const

/** The authorities' consents a dismissal of a protected person needs first (OD20). */
export const CONSENT_KINDS = ['severeDisability', 'maternity', 'parentalLeave'] as const

/** An exit document: drafted, being drawn as a PDF, issued (filed in the personnel file), or the drawing failed. */
export const DOCUMENT_STATES = ['draft', 'rendering', 'issued', 'failed'] as const

/** How an exit document reached the person (OP23, OP26). */
export const DOCUMENT_DELIVERY = ['handedOver', 'post', 'authorised', 'electronic'] as const

/** The language an exit document is drawn in unless HR picks another: the country's, else English. */
export const DOCUMENT_LANGUAGE: Readonly<Record<string, (typeof LOCALES)[number]>> = { DE: 'de', PL: 'pl' }
