/** Every language the platform speaks (`LOCALES` in apps/web/src/i18n/config.ts); English is the source. */
export const LOCALES = ['en', 'de', 'pl', 'nb'] as const

/** The languages a reference's own text can be written in (O23): German and English to start. */
export const TEXT_LANGUAGES = ['de', 'en'] as const
export type TextLanguage = (typeof TEXT_LANGUAGES)[number]

/** A final reference at the end, or an interim one without an exit (O26, Z5). */
export const REFERENCE_KINDS = ['final', 'interim'] as const
/** Simple: type and length of the work; qualified: also performance and conduct (§ 109 (1) GewO). */
export const REFERENCE_TYPES = ['simple', 'qualified'] as const
/** Whose reference it is: an employee, a trainee (§ 16 BBiG, Z6), an intern. */
export const TEMPLATES = ['employee', 'trainee', 'internship'] as const

/**
 * How a reference goes: requested, drafted by HR and the manager, final (HR checked it, Z1), issued on paper; or
 * cancelled. `expired`: the person's retention in HR Core ended; the app deletes and purges it at once (O20).
 */
export const REFERENCE_STATES = ['requested', 'drafting', 'final', 'issued', 'cancelled', 'expired'] as const

/**
 * The categories the manager grades and the modules are written for (O23, O24). `leadership` only for people who
 * lead others; `closing` is the closing formula, which the person has no claim to (Z3): HR chooses it.
 */
export const CATEGORIES = ['expertise', 'wayOfWorking', 'results', 'conduct', 'leadership', 'closing'] as const
export type Category = (typeof CATEGORIES)[number]

/** Grade 1 (very good) to 5 (poor); 3 is "satisfactory", the middle (Z2). Below it the assessment names the reason. */
export const GRADES = [1, 2, 3, 4, 5] as const
export const SATISFACTORY = 3

/** How the signed paper reached the person (O25). */
export const DELIVERY = ['handedOver', 'post'] as const

/** What a module may fill in; never a sensitive field. */
export const PLACEHOLDERS = ['name', 'firstName', 'lastName', 'start', 'end', 'jobTitle', 'legalEntity'] as const
