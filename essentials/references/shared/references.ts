/** Every language the platform speaks (`LOCALES` in apps/workspace-portal/src/i18n/config.ts); English is the source. */
export const LOCALES = ['en', 'de', 'pl', 'nb'] as const

/** The languages a reference's own text can be written in (O23): German and English to start. */
export const TEXT_LANGUAGES = ['de', 'en'] as const
export type TextLanguage = (typeof TEXT_LANGUAGES)[number]

/** A final reference at the end, or an interim one without an exit (O26, Z5). */
export const REFERENCE_KINDS = ['final', 'interim'] as const
/** Simple: type and length of the work; qualified: also performance and conduct (§ 109 (1) GewO). */
export const REFERENCE_TYPES = ['simple', 'qualified'] as const
export type ReferenceType = (typeof REFERENCE_TYPES)[number]
/** Whose reference it is: an employee, a trainee (§ 16 BBiG, Z6), an intern. */
export const TEMPLATES = ['employee', 'trainee', 'internship'] as const

/**
 * How a reference goes: requested, drafted by HR and the manager, final (HR checked it, Z1), issued on paper; or
 * cancelled. `expired`: the person's retention in HR Core ended; the app deletes and purges it at once (O20).
 */
export const REFERENCE_STATES = ['requested', 'drafting', 'final', 'issued', 'cancelled', 'expired'] as const

/**
 * The categories the manager may grade (O23, O24). `leadership` only for people who lead others. `closing` is kept
 * only so an assessment from before OPEN-268 still reads: the closing formula is now HR's choice (Z3), and an old
 * closing grade drafts the closing it used to.
 */
export const CATEGORIES = ['expertise', 'wayOfWorking', 'results', 'conduct', 'leadership', 'closing'] as const
export type Category = (typeof CATEGORIES)[number]

/** The assessment sections: the text for each comes from the module for the manager's grade (Z2). */
export const GRADED = ['expertise', 'wayOfWorking', 'results', 'leadership', 'conduct'] as const
export type Graded = (typeof GRADED)[number]

/** The sections HR builds by picking modules, not by grade. */
export const CHOICE_SECTIONS = ['opening', 'tasks', 'achievements', 'reason', 'closing'] as const
export type ChoiceSection = (typeof CHOICE_SECTIONS)[number]

/**
 * A reference's sections in order (OPEN-268): the opening with type and length of the work, the tasks, the graded
 * assessment, special achievements, the reason for leaving (only as the person wishes; for an interim reference its
 * occasion), the closing formula (thanks, regret, wishes; no claim to it, Z3). HR's own sections go after one of them.
 */
export const SECTIONS = ['opening', 'tasks', 'expertise', 'wayOfWorking', 'results', 'leadership', 'conduct', 'achievements', 'reason', 'closing'] as const
export type Section = (typeof SECTIONS)[number]

export const isGraded = (s: string): s is Graded => (GRADED as readonly string[]).includes(s)
export const isBuiltIn = (s: string): s is Section => (SECTIONS as readonly string[]).includes(s)

/** At most this many modules picked in one section, and this many own sections. */
export const MAX_PICKS = 12
export const MAX_OWN_SECTIONS = 20

/** Grade 1 (very good) to 5 (poor); 3 is "satisfactory", the middle (Z2). Below it the assessment names the reason. */
export const GRADES = [1, 2, 3, 4, 5] as const
export const SATISFACTORY = 3

/** How the signed paper reached the person (O25). */
export const DELIVERY = ['handedOver', 'post'] as const

/** What a module may fill in; never a sensitive field. */
export const PLACEHOLDERS = ['name', 'firstName', 'lastName', 'start', 'end', 'jobTitle', 'legalEntity'] as const

/**
 * The opening states the type and length of the work once (§ 109 (1) GewO): it takes one module, since every one
 * the pack offers says the same thing in other words (OPEN-293). The other sections combine their modules.
 */
export const ONE_PICK: readonly string[] = ['opening']

/**
 * A reference's text as it prints and reads on screen (OPEN-293): paragraphs at blank lines, each with its lines, so
 * a list of tasks keeps one task per line.
 */
export function paragraphsOf(text: string): string[][] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n\s*/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => p.split('\n').map((line) => line.trim()))
}
