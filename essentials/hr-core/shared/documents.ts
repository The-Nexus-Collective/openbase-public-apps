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
