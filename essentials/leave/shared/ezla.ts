import { readCsv } from '@openbase/app-sdk/import'
import { isDay, type Day } from '../rules/core'

/**
 * The e-ZLA export of a payer from eZUS (PUE ZUS), "Pobierz CSV" (PL63, P6): the sick notes doctors issued for the
 * payer's people.
 *
 * Built on 2026-12-08 from ZUS's published format and its two sample files, before a real export was seen (Till's
 * decision, OPEN-202). Everything this file assumes about the format is in `EZLA_FORMAT`, so a real (masked) export
 * corrects it in one place. What ZUS publishes (https://www.zus.pl/ezla/eksport-e-zla-z-ezus): a header line, 35
 * columns, `,` as separator, UTF-8, dates `yyyy-MM-dd`, CRLF or LF. Assumed beyond that, not yet seen in a file:
 * quoting as RFC 4180, the spelling of statuses other than WYSTAWIONE, and how several code letters share their
 * column. Windows-1250 is read too, for a file someone saved again in Excel on a Polish Windows.
 */
export const EZLA_FORMAT = {
  /**
   * Each field and the header names that fill it, written as `headerKey` writes them (lower case, no Polish
   * letters). The first is ZUS's header; the others are guesses for a file someone saved again with other names.
   */
  columns: {
    series: ['seria', 'seria zaswiadczenia'],
    number: ['numer', 'numer zaswiadczenia'],
    pesel: ['pesel', 'pesel ubezpieczonego'],
    firstName: ['imie ubezpieczonego', 'imie'],
    lastName: ['nazwisko ubezpieczonego', 'nazwisko'],
    passport: ['seria i numer paszportu', 'paszport'],
    from: ['data poczatku niezdolnosci', 'niezdolnosc od', 'data od'],
    to: ['data konca niezdolnosci', 'niezdolnosc do', 'data do'],
    codes: ['kody literowe choroby', 'kody literowe', 'kod literowy'],
    careRelation: ['kod pokrewienstwa'],
    careBirth: ['data urodzenia osoby pod opieka'],
    issuedOn: ['data wystawienia zaswiadczenia', 'data wystawienia'],
    status: ['status zaswiadczenia', 'status'],
  },
  /** Fields a file must have, or it is not an e-ZLA export. */
  required: ['series', 'number', 'pesel', 'from', 'to', 'status'] as const,
  /**
   * What each status means for Leave, matched on the status written as `headerKey` writes it. ZUS's statuses:
   * Wystawione (issued), Archiwalne (older, still valid), Wsteczne – uzasadnione medycznie (backdated, justified),
   * Anulowane (the doctor cancelled it), Skorygowane (a ZUS examiner ended it early through ZLA/K; whether the file
   * shows the new end is unknown), Wsteczne – do wyjaśnienia and Wsteczne – nieuzasadnione medycznie (backdated,
   * being checked or not justified). The last three go to HR to decide; any other word too.
   */
  statuses: {
    valid: ['wystawione', 'archiwalne', 'wsteczne uzasadnione medycznie'],
    cancelled: ['anulowane'],
    corrected: ['skorygowane'],
    backdated: ['wsteczne do wyjasnienia', 'wsteczne nieuzasadnione medycznie'],
  },
  /** Series: two capital letters; number: seven digits (ZUS's XML schema, t_SeriaZLA and t_NumerZLA). */
  series: /^[A-Z]{2}$/,
  number: /^\d{7}$/,
} as const

/** The code letters an e-ZLA may carry, up to four (ZUS ZLA form; art. 57–59 of the sickness benefit act). */
export const CODE_LETTERS = ['A', 'B', 'C', 'D', 'E'] as const

export type EzlaField = keyof typeof EZLA_FORMAT.columns

/**
 * Why a row cannot be imported as it stands; each has a text in every language (`ezlaProblem_<key>`):
 * the row is malformed (columns, number, dates), names no PESEL (passport, no-pesel), is a care note Leave has no
 * type for, or its status needs HR's judgement.
 */
export const ROW_PROBLEMS = ['columns', 'no-pesel', 'passport', 'bad-pesel', 'bad-number', 'bad-dates', 'care', 'status-corrected', 'status-backdated', 'status-unknown'] as const
export type RowProblem = (typeof ROW_PROBLEMS)[number]

/** One note read from the file. With `problem` set nothing else of the row is trusted. */
export type EzlaNote = {
  /** The row's line in the file: the header is 1. */
  line: number
  pesel: string
  /** Series and number as on the note, e.g. `ZZ 9999981`: the certificate's reference in Leave. */
  reference: string
  from: Day
  to: Day
  issuedOn: Day | null
  /** The code letters in order, e.g. `B` or `AD`; empty when the note has none. */
  codes: string
  cancelled: boolean
  /** First letters of the first and last name, so HR can tell rows apart on screen; never the name. */
  initials: string
  problem: RowProblem | null
}

export type EzlaFile = { notes: EzlaNote[]; missing: EzlaField[] }

// Code points of Windows-1250 for bytes 0x80 to 0xFF.
// prettier-ignore
const CP1250 = [
  0x20ac, 0x81, 0x201a, 0x83, 0x201e, 0x2026, 0x2020, 0x2021, 0x88, 0x2030, 0x160, 0x2039, 0x15a, 0x164, 0x17d, 0x179, 0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x98, 0x2122, 0x161,
  0x203a, 0x15b, 0x165, 0x17e, 0x17a, 0xa0, 0x2c7, 0x2d8, 0x141, 0xa4, 0x104, 0xa6, 0xa7, 0xa8, 0xa9, 0x15e, 0xab, 0xac, 0xad, 0xae, 0x17b, 0xb0, 0xb1, 0x2db, 0x142, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8,
  0x105, 0x15f, 0xbb, 0x13d, 0x2dd, 0x13e, 0x17c, 0x154, 0xc1, 0xc2, 0x102, 0xc4, 0x139, 0x106, 0xc7, 0x10c, 0xc9, 0x118, 0xcb, 0x11a, 0xcd, 0xce, 0x10e, 0x110, 0x143, 0x147, 0xd3, 0xd4, 0x150,
  0xd6, 0xd7, 0x158, 0x16e, 0xda, 0x170, 0xdc, 0xdd, 0x162, 0xdf, 0x155, 0xe1, 0xe2, 0x103, 0xe4, 0x13a, 0x107, 0xe7, 0x10d, 0xe9, 0x119, 0xeb, 0x11b, 0xed, 0xee, 0x10f, 0x111, 0x144, 0x148,
  0xf3, 0xf4, 0x151, 0xf6, 0xf7, 0x159, 0x16f, 0xfa, 0x171, 0xfc, 0xfd, 0x163, 0x2d9,
]

/**
 * Bytes as text: UTF-8 (with or without a byte order mark) when they are valid UTF-8, else Windows-1250. The SDK's
 * reader falls back to Windows-1252, which turns ą, ś, ź and Ś into other letters.
 */
export function decodeEzla(bytes: Uint8Array): string {
  const start = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(start))
  } catch {
    let out = ''
    for (const b of bytes) out += String.fromCharCode(b >= 0x80 ? CP1250[b - 0x80]! : b)
    return out
  }
}

/** A header or status as the format writes it: lower case, no Polish letters, words split by single spaces. */
export function headerKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Which column fills each field: the first header that is one of the field's names. */
export function columnsOf(headers: readonly string[]): Partial<Record<EzlaField, number>> {
  const keys = headers.map(headerKey)
  const out: Partial<Record<EzlaField, number>> = {}
  for (const [field, names] of Object.entries(EZLA_FORMAT.columns) as [EzlaField, readonly string[]][]) {
    for (const name of names) {
      const i = keys.indexOf(name)
      if (i >= 0 && !Object.values(out).includes(i)) {
        out[field] = i
        break
      }
    }
  }
  return out
}

/** Whether a PESEL is eleven digits with a valid check digit. */
export function validPesel(pesel: string): boolean {
  if (!/^\d{11}$/.test(pesel)) return false
  const weights = [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]
  const sum = weights.reduce((s, w, i) => s + w * Number(pesel[i]), 0)
  return (10 - (sum % 10)) % 10 === Number(pesel[10])
}

/** A day written `yyyy-MM-dd` as ZUS does; a time after it is ignored. Also DD.MM.YYYY and DD-MM-YYYY, as Excel saves them again. */
export function dayOfCell(cell: string): Day | null {
  const v = cell.trim().split(/[ T]/)[0] ?? ''
  const ymd = /^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/.exec(v)
  const dmy = /^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/.exec(v)
  const [y, m, d] = ymd ? [ymd[1], ymd[2], ymd[3]] : dmy ? [dmy[3], dmy[2], dmy[1]] : []
  if (!y || !m || !d) return null
  const day = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`
  return isDay(day) ? day : null
}

/** The code letters of a cell in any form (`B`, `A,D`, `A D`, `AD`), in order, each once. */
const lettersOf = (cell: string) => [...new Set([...cell.toUpperCase()].filter((c) => (CODE_LETTERS as readonly string[]).includes(c)))].join('')

type Status = keyof typeof EZLA_FORMAT.statuses | 'unknown'
function statusOf(cell: string): Status {
  const key = headerKey(cell)
  for (const [status, words] of Object.entries(EZLA_FORMAT.statuses) as [Status, readonly string[]][]) if (words.includes(key)) return status
  return 'unknown'
}

const STATUS_PROBLEM: Partial<Record<Status, RowProblem>> = { corrected: 'status-corrected', backdated: 'status-backdated', unknown: 'status-unknown' }

/** Reads an e-ZLA export: every note with what is wrong with it, or the fields the file lacks. */
export function readEzla(bytes: Uint8Array): EzlaFile {
  const sheet = readCsv(decodeEzla(bytes))
  const columns = columnsOf(sheet.headers)
  const missing: EzlaField[] = EZLA_FORMAT.required.filter((f) => columns[f] === undefined)
  if (missing.length) return { notes: [], missing }
  const notes = sheet.rows.map((row, i): EzlaNote => {
    const cell = (f: EzlaField) => (columns[f] === undefined ? '' : (row[columns[f]!] ?? '').trim())
    const pesel = cell('pesel').replace(/\s/g, '')
    const series = cell('series').toUpperCase()
    const number = cell('number').replace(/\s/g, '')
    const from = dayOfCell(cell('from'))
    const to = dayOfCell(cell('to'))
    const status = statusOf(cell('status'))
    const note: EzlaNote = {
      line: i + 2,
      pesel,
      reference: `${series} ${number}`,
      from: from ?? '',
      to: to ?? '',
      issuedOn: dayOfCell(cell('issuedOn')),
      codes: lettersOf(cell('codes')),
      cancelled: status === 'cancelled',
      initials: `${cell('firstName').charAt(0)}${cell('lastName').charAt(0)}`.toUpperCase(),
      problem: null,
    }
    // The status is the last column and always filled: an empty one means the row lost or gained a column, and its
    // dates may stand in the wrong place (ZUS's own one-note sample is one column short).
    const problem: RowProblem | null = !cell('status')
      ? 'columns'
      : !EZLA_FORMAT.series.test(series) || !EZLA_FORMAT.number.test(number)
        ? 'bad-number'
        : !pesel
          ? cell('passport')
            ? 'passport'
            : 'no-pesel'
          : !validPesel(pesel)
            ? 'bad-pesel'
            : !from || !to || to < from
              ? 'bad-dates'
              : // A cancelled note is matched by its number alone; what else it says no longer counts.
                note.cancelled
                ? null
                : cell('careRelation') || cell('careBirth')
                  ? 'care'
                  : (STATUS_PROBLEM[status] ?? null)
    note.problem = problem
    return note
  })
  return { notes, missing }
}
