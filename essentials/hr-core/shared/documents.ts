import { addDays } from './dates'

/**
 * The personnel file (ADR 0015 §9): documents per person in categories, each
 * category saying whether the person sees its documents or adds their own,
 * whether managers see them, whether they are health data, and how long they
 * are kept.
 */

/** What the person may do with the documents of a category in their own file. */
export const PERSON_ACCESS = ['none', 'read', 'upload'] as const
export type PersonAccess = (typeof PERSON_ACCESS)[number]

/** Where a category's retention period starts: the end of the year the person left, or the end of the document's year. */
export const RETENTION_FROM = ['exit', 'document'] as const
export type RetentionFrom = (typeof RETENTION_FROM)[number]

/** Who added a document: HR, the person themself, or another app (later, through a contract). */
export const DOCUMENT_SOURCES = ['hr', 'person', 'app'] as const

/** The categories every workspace starts with; HR renames, changes, archives them or adds its own. */
export const SYSTEM_CATEGORIES = ['contract', 'reference', 'payroll', 'identity', 'qualification', 'health', 'correspondence', 'other'] as const
export type SystemCategory = (typeof SYSTEM_CATEGORIES)[number]

/**
 * The parts of a Polish personnel file (akta osobowe, art. 94 pkt 9a KP,
 * § 3 of the regulation on employee documentation): A recruitment and
 * medical checks, B start and course of the employment, C its end, D
 * disciplinary penalties, E sobriety checks. Used for people employed by a
 * legal entity in Poland; pay and working-time records stay outside them.
 */
export const FILE_PARTS = ['a', 'b', 'c', 'd', 'e'] as const
export type FilePart = (typeof FILE_PARTS)[number]

/** How a copy of a Polish file is given: the files, a printed copy, or the documentation itself (OP34). */
export const COPY_FORMS = ['electronic', 'printout', 'originals'] as const
export type CopyForm = (typeof COPY_FORMS)[number]

/** A copy of a Polish file is given within 30 days of the request (§ 18 ust. 3 of the regulation on employee documentation, OP34); HR hears a week before. */
export const COPY_DAYS = 30
export const COPY_NOTICE_DAYS = 7

/** Whether HR should hear about an open copy request today: `soon` from a week before it is due, `late` after; null otherwise or once given. */
export function copyRequestNotice(r: { dueOn: string; givenOn?: string | null }, today: string): 'soon' | 'late' | null {
  if (r.givenOn) return null
  if (today > r.dueOn) return 'late'
  return today >= addDays(r.dueOn, -COPY_NOTICE_DAYS) ? 'soon' : null
}

/** The part a system category's documents go to by default in a Polish file; null: outside the parts. */
export const SYSTEM_PARTS: Record<SystemCategory, FilePart | null> = { contract: 'b', reference: 'c', payroll: null, identity: 'a', qualification: 'a', health: 'a', correspondence: 'b', other: null }

/** Countries whose personnel files have parts. */
export const COUNTRIES_WITH_PARTS: readonly string[] = ['PL']

export type CategorySettings = { person: PersonAccess; managers: boolean; health: boolean; retentionYears: number | null; retentionFrom: RetentionFrom; expiryNoticeDays: number }

/**
 * Defaults of the system categories. Retention stays empty: such documents
 * go when HR reduces the person to the small record (the legal entity's
 * period). Statutory periods per category are for a lawyer to confirm
 * before a workspace relies on them.
 */
export const SYSTEM_DEFAULTS: Record<SystemCategory, Omit<CategorySettings, 'expiryNoticeDays'>> = {
  contract: { person: 'read', managers: false, health: false, retentionYears: null, retentionFrom: 'exit' },
  reference: { person: 'read', managers: false, health: false, retentionYears: null, retentionFrom: 'exit' },
  payroll: { person: 'read', managers: false, health: false, retentionYears: null, retentionFrom: 'exit' },
  identity: { person: 'read', managers: false, health: false, retentionYears: null, retentionFrom: 'exit' },
  qualification: { person: 'upload', managers: true, health: false, retentionYears: null, retentionFrom: 'exit' },
  health: { person: 'upload', managers: false, health: true, retentionYears: null, retentionFrom: 'exit' },
  correspondence: { person: 'read', managers: false, health: false, retentionYears: null, retentionFrom: 'exit' },
  other: { person: 'none', managers: false, health: false, retentionYears: null, retentionFrom: 'exit' },
}

/** At most this many years: the small record of a former person is deleted ten years after the end of the exit year. */
export const MAX_DOCUMENT_RETENTION_YEARS = 10

/**
 * From when a document may be deleted under its category's own period:
 * January 1st after `years` full years from the end of the exit year or of
 * the document's year. `null` when the category has no own period (the
 * document goes with the reduction) or the person has not left yet.
 */
export function documentDeleteFrom(settings: Pick<CategorySettings, 'retentionYears' | 'retentionFrom'>, documentDate: string, lastDay: string | null): string | null {
  if (settings.retentionYears === null) return null
  const start = settings.retentionFrom === 'document' ? documentDate : lastDay
  if (!start) return null
  return `${String(Number(start.slice(0, 4)) + settings.retentionYears + 1).padStart(4, '0')}-01-01`
}

/** Days before a document's valid-until date its readers are reminded, when the category sets none. */
export const DEFAULT_EXPIRY_NOTICE_DAYS = 60

/** When a document that expires is reminded of: `days` before its valid-until date, and the day after it. */
export function expiryNotices(validUntil: string, days: number): { before: string; after: string } {
  const at = (offset: number) => {
    const d = new Date(`${validUntil}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + offset)
    return d.toISOString().slice(0, 10)
  }
  return { before: at(-days), after: at(1) }
}
