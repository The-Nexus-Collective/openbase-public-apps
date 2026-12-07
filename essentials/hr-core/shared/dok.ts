import type { FilePart, SystemCategory } from './documents'

/**
 * The kind of a document of a Polish file, as the regulation on employee
 * documentation names it ([DOK], Dz.U. 2026 poz. 474) and the ministry's XML
 * specification of § 13 ust. 4 codes it (aktaPracownicze.xsd 6.0, 31.07.2023):
 * the part, an optional sub-part number (§ 4 ust. 2), and for parts B, C and
 * E the letter of the document in § 3 (B b the employment contract, C d the
 * copy of the work certificate). D and E always name a sub-part. Records
 * outside the parts take the § 6 codes: 6pkt1a–d working time, 6pkt2 annual
 * leave, 6pkt3 the pay card, 6pkt4 work clothing.
 */
export const DOK_LETTERS: Record<FilePart, readonly string[]> = {
  a: [],
  b: 'abcdefghijklmnopqrstuvwxyz'.split(''),
  c: 'abcdefg'.split(''),
  d: [],
  e: 'abcd'.split(''),
}
export const DOK_OUTSIDE = ['6pkt1a', '6pkt1b', '6pkt1c', '6pkt1d', '6pkt2', '6pkt3', '6pkt4'] as const

const PATTERNS: Record<FilePart, RegExp> = {
  a: /^A\d{0,2}$/,
  b: /^B\d{0,2}[a-z]$/,
  c: /^C\d{0,2}[a-g]$/,
  d: /^D\d{1,2}$/,
  e: /^E\d{1,2}[a-d]$/,
}

/** Whether a code names a document of this part, or of the records outside the parts when `part` is null. */
export function kindFits(code: string, part: FilePart | null): boolean {
  return part ? PATTERNS[part].test(code) : (DOK_OUTSIDE as readonly string[]).includes(code)
}

/** A code from its part, sub-part number and letter; null when they do not make one. */
export function kindCode(part: FilePart | null, sub: number | null, letter: string | null): string | null {
  if (!part) return letter && (DOK_OUTSIDE as readonly string[]).includes(letter) ? letter : null
  const needsSub = part === 'd' || part === 'e'
  const n = sub ?? (needsSub ? 1 : null)
  const code = `${part.toUpperCase()}${n === null ? '' : String(n)}${DOK_LETTERS[part].length ? (letter ?? '') : ''}`
  return kindFits(code, part) ? code : null
}

/** The parts of a code: its sub-part number and letter (for the records outside the parts, the § 6 code as the letter). */
export function kindParts(code: string | null | undefined): { sub: number | null; letter: string | null } {
  if (!code) return { sub: null, letter: null }
  if (code.startsWith('6pkt')) return { sub: null, letter: code }
  const m = /^[A-E](\d{0,2})([a-z]?)$/.exec(code)
  return m ? { sub: m[1] ? Number(m[1]) : null, letter: m[2] || null } : { sub: null, letter: null }
}

/** What a system category's documents are by default, where its part is the system's own. */
const SYSTEM_KINDS: Record<SystemCategory, string | null> = {
  contract: 'Bb',
  reference: 'Cd',
  payroll: '6pkt3',
  identity: 'A',
  qualification: 'A',
  health: 'A',
  correspondence: null,
  other: null,
}

/**
 * The kind a document has: the one HR set while it still fits the part, else
 * the default of the part (A for part A, D1 for part D) or of its system
 * category; null when HR has to say.
 */
export function kindOf(doc: { part?: string | null; kind?: string | null }, system: SystemCategory | null | undefined): string | null {
  const part = (doc.part ?? null) as FilePart | null
  if (doc.kind && kindFits(doc.kind, part)) return doc.kind
  if (part === 'a') return 'A'
  if (part === 'd') return 'D1'
  const fallback = system ? SYSTEM_KINDS[system] : null
  return fallback && kindFits(fallback, part) ? fallback : null
}

export type DokEmployee = { firstName: string; lastName: string; pesel: string | null; idDocument: { type: string; number: string } | null }
export type DokDocument = { id: string; date: string; title: string; kind: string }

const NS = 'http://www.mc.gov.pl/standardy/mc'
const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * The XML metadata of one document (§ 13 ust. 3 and 4 [DOK]), valid against
 * aktaPracownicze.xsd: the file's id, the day the set was made, the employer,
 * the employee with PESEL or else an identity document, and the document with
 * its id, date, title as its description, and kind.
 */
export function dokXml(input: { file: string; exportedOn: string; employer: string; employee: DokEmployee; document: DokDocument }): string {
  const { employee: p, document: d } = input
  const who = p.pesel ? `<PESEL>${esc(p.pesel)}</PESEL>` : p.idDocument ? `<dokumentTozsamosci><rodzaj>${esc(p.idDocument.type)}</rodzaj><numer>${esc(p.idDocument.number)}</numer></dokumentTozsamosci>` : ''
  const base = `<identyfikatorDokumentu>${esc(d.id)}</identyfikatorDokumentu><dataUtworzeniaDokumentu>${d.date}</dataUtworzeniaDokumentu><opisDokumentu>${esc(d.title)}</opisDokumentu>`
  const body = d.kind.startsWith('6pkt')
    ? `<dokumentStosunekPracy>${base}${d.kind.startsWith('6pkt1') ? `<stosunekPracyRozszerzony>${d.kind}</stosunekPracyRozszerzony>` : `<stosunekPracyPodstawowy>${d.kind}</stosunekPracyPodstawowy>`}</dokumentStosunekPracy>`
    : `<aktaOsobowe>${base}<rodzajDokumentu><czesc${d.kind[0]}>${d.kind}</czesc${d.kind[0]}></rodzajDokumentu></aktaOsobowe>`
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<dokumentacjaPracownicza xmlns="${NS}">`,
    `<identyfikatorDokumentacji>${esc(input.file)}</identyfikatorDokumentacji>`,
    `<dataEksportu>${input.exportedOn}</dataEksportu>`,
    `<nazwaPracodawcy>${esc(input.employer)}</nazwaPracodawcy>`,
    `<pracownik><nazwisko>${esc(p.lastName)}</nazwisko><imie>${esc(p.firstName)}</imie>${who}</pracownik>`,
    body,
    '</dokumentacjaPracownicza>',
    '',
  ].join('\n')
}
