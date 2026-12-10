import { ENGINE_KINDS, type Texts } from '../engine/types'

/** Every language the platform speaks (`LOCALES` in apps/workspace-portal/src/i18n/config.ts); English is the source. */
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

/**
 * The sections of a welcome mail (§12.2): the account section is always there and cannot be switched off (the invite
 * comes with it); the location, the team and the buddy are filled from HR Core and the run; custom sections carry a
 * heading, a text and a contact person.
 */
export const WELCOME_SECTIONS = ['account', 'location', 'team', 'buddy', 'custom'] as const
export type WelcomeSectionKind = (typeof WELCOME_SECTIONS)[number]
/** Who a custom section names as the contact: a role of the run. */
export const WELCOME_CONTACTS = ['manager', 'buddy', 'mentor'] as const
export type WelcomeSection = { kind: WelcomeSectionKind; heading?: Texts; body?: Texts; contact?: (typeof WELCOME_CONTACTS)[number] | null }

/** What HR Core's `employee@1` `invite` answered, and `guest` when the person is a guest (Turn into employee gives the account), `none` when they already have one. */
export const INVITE_STATUSES = ['invited', 'member', 'has_account', 'left', 'no_email', 'not_hr', 'failed', 'not_chosen', 'guest', 'none'] as const

/** The personal details of HR Core a detail item may wait for (`employment@1` `missingPersonalDetails`); never the disability. */
export const DETAIL_FIELDS = ['birthName', 'dateOfBirth', 'birthPlace', 'birthCountry', 'gender', 'nationality', 'nationalId', 'street', 'postalCode', 'city', 'country'] as const
