/** A Word file (.docx), the format of Word templates (ADR 0015, decision 6). */
export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

/** The value that picks the form of a gender variant in a Word template (`{{gender: … | … | …}}`); never required, a missing one picks the form for everyone else. */
export const GENDER_KEY = 'employee.gender'
/** The keys a Word file may ask for without needing them. */
export const OPTIONAL_WORD_KEYS: readonly string[] = [GENDER_KEY]

export const LOCALES = ['en', 'de', 'pl', 'nb'] as const
export type Locale = (typeof LOCALES)[number]

export const FIELD_TYPES = ['signature', 'initials', 'name', 'email', 'company', 'jobTitle', 'date', 'text', 'number', 'checkbox', 'dropdown', 'label', 'value'] as const
export type FieldType = (typeof FIELD_TYPES)[number]

/** Fields nobody signs: fixed text, and on templates the values a document is started with. */
export const FIXED: readonly FieldType[] = ['label', 'value']

/**
 * The key of a value field: a dotted path in the style of contract fields,
 * e.g. `employee.firstName` or `employment.startDate`, so a template reads
 * the same for every app that fills it.
 */
export const VALUE_KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,39}(\.[a-zA-Z][a-zA-Z0-9_]{0,39}){0,5}$/
export const MAX_KEY = 120
export const MAX_VALUE = 500

/** What a signature request asks for; OpenSignature gives `simple` signatures only (ADR 0015). */
export const LEVELS = ['simple', 'advanced', 'qualified'] as const
export type Level = (typeof LEVELS)[number]

/** Fields drawn by hand or typed in a handwriting style. */
export const DRAWN: readonly FieldType[] = ['signature', 'initials']

/** A drawn signature: an SVG path in a box of `w` × `h` units. */
export type Drawing = { d: string; w: number; h: number }

/** What a signer enters into one field: text, a tick, or a drawing. */
export type FieldValue = { text?: string; checked?: boolean; drawing?: Drawing }

/** A member's signature or refusal, waiting for the app to put it into the PDF. */
export type Submission = { kind: 'sign'; values: Record<string, FieldValue>; at: string } | { kind: 'decline'; reason: string; at: string }

/** A field as the editor places it: shares of the page as shown, from the top left. */
export type Placement = {
  id?: string
  signer: string | null
  type: FieldType
  page: number
  x: number
  y: number
  w: number
  h: number
  required?: boolean
  label?: string | null
  options?: string | null
  value?: string | null
  key?: string | null
}

/** A field as a signer sees it while signing. */
export type SigningField = {
  id: string
  type: FieldType
  page: number
  x: number
  y: number
  w: number
  h: number
  required: boolean
  label: string | null
  options: string[]
  value: string | null
  mine: boolean
}

export const MAX_SIGNERS = 50
export const MAX_FIELDS = 500
export const MAX_PATH = 40_000

export const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]{2,}$/

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

/** Drawn paths hold only SVG path commands and numbers. */
export const PATH = /^[MLHVCSQTAZmlhvcsqtaz0-9eE.,\s-]*$/

/** The default size of a new field, as shares of an A4 page. */
export function defaultSize(type: FieldType): { w: number; h: number } {
  if (type === 'signature') return { w: 0.28, h: 0.07 }
  if (type === 'initials') return { w: 0.12, h: 0.06 }
  if (type === 'checkbox') return { w: 0.03, h: 0.022 }
  if (type === 'label' || type === 'value') return { w: 0.3, h: 0.03 }
  return { w: 0.25, h: 0.03 }
}
