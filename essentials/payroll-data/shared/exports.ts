import type { Values } from '../rules/fields'
import type { Check, Correction, Figures, Month } from './close'
import { toCsv, type CsvFormat, type CsvValue } from './table-csv'

/**
 * The files a month hands over (P9, section 10), as pure functions of the
 * figures: a readable file where every value names its source, the
 * documented CSV per area (people, absences, hours, pay), a readable month
 * file, and the DATEV LODAS import file. Payroll data never computes pay (P1):
 * the files carry amounts the contract fixes and quantities.
 */

export type ExportPerson = { employment: string; name: string; personnelNumber: string | null; figures: Figures; checks: Check[]; blocked: boolean; corrections: Correction[] }

export const MAPPING_TABLES = ['wage-type', 'absence-key', 'cost-centre', 'exit-code', 'nationality'] as const
export type MappingTable = (typeof MAPPING_TABLES)[number]
/** One line of a legal entity's mapping: a source (base pay, a component, a Time field, a Leave category or type, a cost centre) to the advisor's number. */
export type Mapping = { table: MappingTable; source: string; target: string; options?: Record<string, unknown> | null }

/** One line of an export's report: what was not sent, what was dropped, what the advisor should know. */
export type ReportLine = { personnelNumber: string; name: string; level: 'error' | 'warning' | 'info'; code: string; data: Record<string, string | number> }

export const REPORT_CODES = ['export.held-back', 'export.no-number', 'export.duplicate-number', 'export.no-entry', 'export.too-long', 'export.unmapped', 'export.change-in-month', 'export.correction', 'export.sent', 'export.no-house-number'] as const

/**
 * A file's name as the reader sees it, in their language: the legal entity, the month by its name, what the file is and
 * whether it is a draft, e.g. "Lindenhof Demo GmbH, November 2026, Personen (Entwurf).csv". Characters a file system
 * refuses become a dash.
 */
export function exportFileName(parts: { name: string; month: string; what: string; draft?: string | null }, ext: string): string {
  const base = `${[parts.name, parts.month, parts.what].filter(Boolean).join(', ')}${parts.draft ? ` (${parts.draft})` : ''}`
  return `${base.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 180)}.${ext}`
}

/**
 * The documented files keep one format for every reader, as the programs that read them expect it: semicolons, numbers
 * and days as written (`1234.5`, `2026-10-05`). The files people read follow the reader's language (shared/table-csv.ts).
 */
export const PROGRAM_CSV: CsvFormat = { separator: ';', locale: null }

const value = (v: unknown): CsvValue => (v === null || v === undefined ? '' : typeof v === 'number' || typeof v === 'string' ? v : typeof v === 'object' ? JSON.stringify(v) : String(v))
const csv = (rows: readonly (readonly unknown[])[], format: CsvFormat = PROGRAM_CSV): string => toCsv(rows.map((r) => r.map(value)), format)

const numberOrBlank = (v: unknown) => (typeof v === 'number' ? v : v ?? '')

// ---------------------------------------------------------------------------
// The readable file: every value with its source (P9)
// ---------------------------------------------------------------------------

export const READABLE_PARTS = ['job', 'master', 'personal', 'pay', 'absences', 'time', 'exit', 'corrections', 'checks'] as const
export type ReadablePart = (typeof READABLE_PARTS)[number]

/** Where a value of a readable file comes from, named by the app that holds it (`exportSource_<key>`). */
export type ExportSource = 'job' | 'master' | 'personal' | 'pay' | 'prorated' | 'component' | 'leave' | 'answers' | 'balance' | 'time' | 'holidays' | 'hoursSet' | 'exit' | 'corrections' | 'checks'

/** How the files people read name things in the reader's language (`exportWords` in shared/export-words.ts). */
export type ExportWords = {
  part: (part: ReadablePart) => string
  /** A field of a group: `job`, `personal`, `time`, `balance` or a master data area. */
  field: (group: string, key: string) => string
  value: (key: string, v: unknown) => string
  day: (iso: string) => string
  month: (month: string) => string
  base: (interval: string) => string
  prorated: (method: string) => string
  component: (kind: string, name: string) => string
  absence: (type: string, from: string, to: string) => string
  quantity: (n: number, unit: string) => string
  source: (key: ExportSource, detail?: string) => string
  check: (c: Check) => string
  level: (level: Check['level']) => string
  correction: (c: Correction) => string
}

/**
 * One row per value: personnel number, name, part, field, value, currency,
 * the month it belongs to and its source (the app it came from), in the order
 * of `parts` (a legal entity's saved column set), every name in the reader's
 * language (`words`), never a key or a contract name. `header` are the
 * column names in the reader's language.
 */
export function readableCsv(people: readonly ExportPerson[], month: Month, header: readonly string[], words: ExportWords, parts: readonly ReadablePart[] = READABLE_PARTS, format: CsvFormat = PROGRAM_CSV): string {
  const rows: unknown[][] = [[...header]]
  for (const p of people) {
    const f = p.figures
    const add = (part: ReadablePart, field: string, value: unknown, currency: string | null, forMonth: Month, source: string) => rows.push([p.personnelNumber ?? '', p.name, words.part(part), field, value, currency ?? '', words.month(forMonth), source])
    for (const part of parts) {
      if (part === 'job') for (const [k, v] of Object.entries(f.job ?? {})) if (v !== null) add('job', words.field('job', k), words.value(k, v), null, month, words.source('job'))
      if (part === 'master') for (const [area, values] of Object.entries(f.master)) for (const [k, v] of Object.entries(values ?? {})) add('master', words.field(area, k), words.value(k, v), null, month, words.source('master'))
      if (part === 'personal') for (const [k, v] of Object.entries(f.personal ?? {})) add('personal', words.field('personal', k), words.value(k, v), null, month, words.source('personal'))
      if (part === 'pay') {
        if (f.base) add('pay', words.base(f.base.interval), f.base.amount.amount, f.base.amount.currency, month, words.source('pay', words.day(f.base.validFrom)))
        if (f.prorated) add('pay', words.prorated(f.prorated.method), f.prorated.amount.amount, f.prorated.amount.currency, month, words.source('prorated'))
        for (const c of f.components) add('pay', words.component(c.kind, c.name), c.amount.amount, c.amount.currency, month, words.source('component', words.value('recurrence', c.recurrence)))
      }
      if (part === 'absences') {
        for (const a of f.absences) {
          add('absences', words.absence(a.type, a.from, a.to), `${words.quantity(a.days, 'days')}, ${words.quantity(a.hours, 'hours')}`, null, month, words.source('leave', a.category))
          for (const [k, v] of Object.entries(f.answers?.[a.absence] ?? {})) add('absences', `${words.absence(a.type, a.from, a.to)}: ${words.field('', k).replace(/^: /, '')}`, words.value(k, v), null, month, words.source('answers'))
        }
        if (f.balance) for (const k of ['available', 'taken', 'left'] as const) add('absences', words.field('balance', k), words.quantity(f.balance[k], f.balance.unit), null, month, words.source('balance', words.day(f.balance.on)))
      }
      if (part === 'time') {
        for (const [k, v] of Object.entries(f.time ?? {})) if (k !== 'month' && k !== 'state' && v !== null) add('time', words.field('time', k), words.value(k, v), null, f.timeMonth, words.source('time'))
        if (f.holidayHours) add('time', words.field('time', 'holidayHours'), words.value('holidayHours', f.holidayHours), null, month, words.source('holidays'))
        if (f.hoursOverride) add('time', words.field('time', 'hoursSet'), words.value('hoursSet', f.hoursOverride.hours), null, f.timeMonth, words.source('hoursSet', f.hoursOverride.reason))
      }
      if (part === 'exit' && f.exit) add('exit', words.field('balance', 'inLieu'), words.quantity(f.exit.inLieu, f.exit.unit), null, month, words.source('exit'))
      if (part === 'corrections') for (const c of p.corrections) add('corrections', words.correction(c), `${words.value('', c.before)} → ${words.value('', c.after)}`, null, c.month, words.source('corrections'))
      if (part === 'checks') for (const c of p.checks) if (c.level !== 'info') add('checks', words.check(c), words.level(c.level), null, month, words.source('checks'))
    }
  }
  return csv(rows, format)
}

// ---------------------------------------------------------------------------
// The documented CSV per area (P9): stable English column names for programs
// ---------------------------------------------------------------------------

export const AREA_FILES = ['people', 'absences', 'hours', 'pay'] as const
export type AreaFile = (typeof AREA_FILES)[number]

/** The columns of each file, documented in the app's README; a new column is added at the end, never renamed. */
export const AREA_COLUMNS: Record<AreaFile, readonly string[]> = {
  people: ['personnel_number', 'name', 'employment', 'start_date', 'exit_date', 'relationship', 'cost_center', 'category', 'held_back', 'exit_type', 'exit_code', 'cost_shares'],
  absences: ['personnel_number', 'name', 'for_month', 'absence', 'type', 'category', 'start_date', 'end_date', 'half', 'from', 'to', 'calendar_days', 'days', 'hours', 'unit', 'certificate', 'answers', 'correction', 'mapped_key'],
  hours: ['personnel_number', 'name', 'for_month', 'time_state', 'field', 'hours', 'source'],
  pay: ['personnel_number', 'name', 'for_month', 'item', 'kind', 'label', 'amount', 'currency', 'interval', 'recurrence', 'before', 'after', 'mapped_number', 'flags'],
}

/** One area's file. People carry every master and personal field as a column `<area>.<field>` after the fixed ones. */
export function areaCsv(area: AreaFile, people: readonly ExportPerson[], month: Month, mappings: readonly Mapping[] = []): string {
  const flagsOf = (...sources: string[]) => {
    for (const s of sources) {
      const m = mappings.find((x) => x.table === 'wage-type' && x.source === s)
      if (m) return { number: m.target, flags: m.options ? Object.entries(m.options).filter(([, v]) => v === true).map(([k]) => k).join(' ') : '' }
    }
    return { number: '', flags: '' }
  }
  const fixed = AREA_COLUMNS[area]
  if (area === 'people') {
    const extra = [...new Set(people.flatMap((p) => [...Object.entries(p.figures.master).flatMap(([a, v]) => Object.keys(v ?? {}).map((k) => `${a}.${k}`)), ...Object.keys(p.figures.personal ?? {}).map((k) => `personal.${k}`)]))].sort()
    const rows: unknown[][] = [[...fixed, ...extra]]
    for (const p of people) {
      const value = (col: string) => {
        const [a, ...rest] = col.split('.')
        const k = rest.join('.')
        return a === 'personal' ? p.figures.personal?.[k] : (p.figures.master as Record<string, Values | undefined>)[a!]?.[k]
      }
      const exitType = p.figures.job?.exitType ?? ''
      rows.push([p.personnelNumber, p.name, p.employment, p.figures.job?.startDate, p.figures.job?.exitDate, p.figures.job?.relationship, p.figures.job?.costCenter, p.figures.master.category?.category ?? '', p.blocked ? 'yes' : 'no', exitType, exitType ? (mapped(mappings, 'exit-code', `exit:${exitType}`) ?? '') : '', (p.figures.job?.costShares ?? []).join(' '), ...extra.map(value)])
    }
    return csv(rows)
  }
  const rows: unknown[][] = [[...fixed]]
  for (const p of people) {
    const f = p.figures
    if (area === 'absences') {
      for (const a of f.absences) rows.push([p.personnelNumber, p.name, month, a.absence, a.type, a.category, a.startDate, a.endDate, a.half, a.from, a.to, a.calendarDays, a.days, a.hours, a.unit, a.certificate, f.answers?.[a.absence] ?? '', 'no', mapped(mappings, 'absence-key', `absence:${a.type}`, `absence:${a.category}`) ?? ''])
      for (const c of p.corrections.filter((x) => x.part === 'absence')) rows.push([p.personnelNumber, p.name, c.month, c.field, '', '', '', '', '', '', '', '', '', '', '', '', '', `${c.before ?? ''} -> ${c.after ?? ''}`, ''])
    }
    if (area === 'hours') {
      for (const [k, v] of Object.entries(f.time ?? {})) if (k !== 'month' && k !== 'state' && typeof v === 'number') rows.push([p.personnelNumber, p.name, f.timeMonth, f.time?.state, k, v, 'time-month@1'])
      if (f.holidayHours) rows.push([p.personnelNumber, p.name, month, '', 'holidayHours', f.holidayHours, 'working-time@1'])
      if (f.hoursOverride) rows.push([p.personnelNumber, p.name, f.timeMonth, '', 'hoursSet', f.hoursOverride.hours, `hr: ${f.hoursOverride.reason}`])
      for (const c of p.corrections.filter((x) => x.part === 'time')) rows.push([p.personnelNumber, p.name, c.month, 'correction', c.field, numberOrBlank(c.after), `before: ${c.before ?? ''}`])
    }
    if (area === 'pay') {
      if (f.base) {
        const m = flagsOf(`base:${f.base.interval}`, 'base')
        rows.push([p.personnelNumber, p.name, month, 'base', '', '', f.base.amount.amount, f.base.amount.currency, f.base.interval, '', '', '', m.number, m.flags])
      }
      if (f.prorated) rows.push([p.personnelNumber, p.name, month, 'prorated-hint', f.prorated.method, '', f.prorated.amount.amount, f.prorated.amount.currency, '', '', '', '', '', ''])
      for (const c of f.components) {
        const m = flagsOf(`component:${c.kind}:${c.name}`, `component:${c.kind}`)
        rows.push([p.personnelNumber, p.name, month, 'component', c.kind, c.name, c.amount.amount, c.amount.currency, '', c.recurrence, '', '', m.number, m.flags])
      }
      for (const c of p.corrections.filter((x) => x.part === 'pay' || x.part === 'master')) rows.push([p.personnelNumber, p.name, c.month, 'correction', c.part, c.field, '', '', '', '', c.before, c.after, '', ''])
    }
  }
  return csv(rows)
}

// ---------------------------------------------------------------------------
// The readable month file (P9): one page per legal entity and month
// ---------------------------------------------------------------------------

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export type MonthFileText = {
  title: string
  status: string
  labels: Record<'person' | 'number' | 'master' | 'pay' | 'absences' | 'hours' | 'corrections' | 'heldBack' | 'notes' | 'leaveBalance', string>
  money: (amount: number, currency: string) => string
  words: ExportWords
}

/** A self-contained HTML page the accounting office or tax advisor reads and prints: per person master data, pay, absences, hours, corrections and notes. */
export function monthHtml(people: readonly ExportPerson[], month: Month, x: MonthFileText, lang: string): string {
  const table = (rows: [string, string][]) => (rows.length ? `<table>${rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>` : '')
  const sections = people.map((p) => {
    const f = p.figures
    const w = x.words
    const master: [string, string][] = [
      ...Object.entries(f.personal ?? {}).map(([k, val]) => [w.field('personal', k), w.value(k, val)] as [string, string]),
      ...Object.entries(f.master).flatMap(([area, v]) => Object.entries(v ?? {}).map(([k, val]) => [w.field(area, k), w.value(k, val)] as [string, string])),
    ]
    const pay: [string, string][] = [
      ...(f.base ? [[w.base(f.base.interval), x.money(f.base.amount.amount, f.base.amount.currency)] as [string, string]] : []),
      ...(f.prorated ? [[w.prorated(f.prorated.method), x.money(f.prorated.amount.amount, f.prorated.amount.currency)] as [string, string]] : []),
      ...f.components.map((c) => [w.component(c.kind, c.name), x.money(c.amount.amount, c.amount.currency)] as [string, string]),
    ]
    const absences: [string, string][] = f.absences.map((a) => [w.absence(a.type, a.from, a.to), `${w.quantity(a.days, 'days')}, ${w.quantity(a.hours, 'hours')}`])
    if (f.balance) absences.push([`${x.labels.leaveBalance} (${w.day(f.balance.on)})`, w.quantity(f.balance.available, f.balance.unit)])
    const hours: [string, string][] = Object.entries(f.time ?? {}).filter(([k, v]) => k !== 'month' && k !== 'state' && typeof v === 'number').map(([k, v]) => [`${w.field('time', k)} (${w.month(f.timeMonth)})`, w.value(k, v)])
    const corrections: [string, string][] = p.corrections.map((c) => [`${w.month(c.month)}: ${w.correction(c)}`, `${w.value('', c.before)} → ${w.value('', c.after)}`])
    const notes = p.checks.filter((c) => c.level !== 'info').map((c) => `<li>${esc(w.check(c))}</li>`).join('')
    return `<section><h2>${esc(p.name)} <small>${esc(x.labels.number)} ${esc(p.personnelNumber ?? '')}</small>${p.blocked ? ` <mark>${esc(x.labels.heldBack)}</mark>` : ''}</h2>
<h3>${esc(x.labels.master)}</h3>${table(master)}<h3>${esc(x.labels.pay)}</h3>${table(pay)}<h3>${esc(x.labels.absences)}</h3>${table(absences)}<h3>${esc(x.labels.hours)}</h3>${table(hours)}${corrections.length ? `<h3>${esc(x.labels.corrections)}</h3>${table(corrections)}` : ''}${notes ? `<h3>${esc(x.labels.notes)}</h3><ul>${notes}</ul>` : ''}</section>`
  })
  return `<!doctype html><html lang="${esc(lang)}"><head><meta charset="utf-8"><title>${esc(x.title)}</title><style>body{font-family:system-ui,sans-serif;margin:2rem;color:#111}h1{font-size:1.4rem}h2{font-size:1.1rem;border-top:1px solid #ccc;padding-top:1rem}h3{font-size:.95rem;margin:.8rem 0 .3rem}table{border-collapse:collapse}th,td{text-align:left;padding:.15rem .8rem .15rem 0;font-size:.9rem;vertical-align:top}th{font-weight:500;color:#444}mark{background:#fde68a}@media print{section{break-inside:avoid}}</style></head><body><h1>${esc(x.title)}</h1><p>${esc(x.status)} · ${esc(x.words.month(month))}</p>${sections.join('\n')}</body></html>`
}

// ---------------------------------------------------------------------------
// DATEV LODAS (DE, section 10)
// ---------------------------------------------------------------------------

/**
 * The LODAS ASCII import's tables and field names Payroll data writes. Taken
 * from DATEV's LODAS import description as read and from OpenHR's export;
 * not verified with a LODAS import (listed in "Not verified"): kept in one
 * place so the advisor's first import test can correct them.
 */
export const LODAS = {
  person: 'u_lod_psd_mitarbeiter',
  booking: 'u_lod_bwd_buchung_standard',
  absence: 'u_lod_bwd_kalendarium',
  personFields: [
    ['pnr#psd', 'number'],
    ['duevo_familienname#psd', 'lastName'],
    ['duevo_vorname#psd', 'firstName'],
    ['duevo_titel#psd', 'title'],
    ['duevo_vorsatzwort#psd', 'namePrefix'],
    ['duevo_namenszusatz#psd', 'nameSuffix'],
    ['geburtsname#psd', 'birthName'],
    ['geburtsort#psd', 'birthPlace'],
    ['geburtsdatum_ttmmjjjj#psd', 'birthDate'],
    ['eintrittdatum#psd', 'startDate'],
    ['austrittdatum#psd', 'exitDate'],
    ['adresse_strassenname#psd', 'street'],
    ['adresse_strasse_nr#psd', 'houseNumber'],
    ['adresse_plz#psd', 'postalCode'],
    ['adresse_ort#psd', 'city'],
    ['staatsangehoerigkeit#psd', 'nationality'],
    ['sozialversicherung_nr#psd', 'svNumber'],
    ['identifikationsnummer#psd', 'taxId'],
    ['steuerklasse#psd', 'taxClass'],
    ['konfession#psd', 'confession'],
    ['persgrs#psd', 'personGroup'],
    ['kv_bgrs#psd', 'kv'],
    ['rv_bgrs#psd', 'rv'],
    ['av_bgrs#psd', 'av'],
    ['pv_bgrs#psd', 'pv'],
    ['taetigkeitsschluessel#psd', 'activityKey'],
    ['ma_iban#psd', 'iban'],
    ['ma_bic#psd', 'bic'],
    ['kostenstelle#psd', 'costCenter'],
  ] as const,
  bookingFields: ['abrechnung_zeitraum#bwd', 'pnr#bwd', 'la_eigene#bwd', 'bs_wert_butab#bwd', 'kostenstelle#bwd'] as const,
  absenceFields: ['abrechnung_zeitraum#bwd', 'pnr#bwd', 'kalendertag_von#bwd', 'kalendertag_bis#bwd', 'ausfallschluessel#bwd'] as const,
  /** Field lengths DATEV accepts; a longer value is dropped and reported. */
  max: { lastName: 30, firstName: 30, title: 20, namePrefix: 20, nameSuffix: 20, birthName: 30, birthPlace: 34, street: 33, houseNumber: 9, city: 34, postalCode: 10, costCenter: 13 } as Record<string, number>,
}

const ddmmyyyy = (d: string | null | undefined) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(8, 10)}${d.slice(5, 7)}${d.slice(0, 4)}` : '')
const comma = (n: number) => n.toFixed(2).replace('.', ',')
const quoted = (v: string) => (v === '' ? '' : `"${v.replace(/"/g, "'")}"`)

/** Splits `Hauptstraße 12a` into street and number at the last word that starts with a digit (DATEV keeps them apart). */
export function splitStreet(raw: string | null | undefined): { street: string; houseNumber: string } {
  const s = (raw ?? '').trim()
  const m = s.match(/^(.*?)[\s,]+(\d[\w\s/-]*)$/)
  return m ? { street: m[1]!.trim(), houseNumber: m[2]!.trim() } : { street: s, houseNumber: '' }
}

/** The mapped target of a source, the most specific first: `component:bonus:Christmas`, then `component:bonus`. */
export function mapped(mappings: readonly Mapping[], table: MappingTable, ...sources: string[]): string | null {
  for (const s of sources) {
    const m = mappings.find((x) => x.table === table && x.source === s)
    if (m?.target) return m.target
  }
  return null
}

const TIME_WAGE_FIELDS = ['workedHours', 'overtimeHours', 'paidOutHours', 'nightHours', 'nightHighHours', 'sundayHours', 'holidayHours', 'holidayHighHours'] as const

/**
 * The LODAS import file of a legal entity's month: master data of everyone
 * handed over (every filled field every month; empty fields are never sent),
 * bookings of base pay, components and hours under the advisor's wage types,
 * absences under their absence keys, and corrections marked with their month.
 * People with an error or without a valid number or entry date are not sent.
 * Answers the file and its report.
 */
export function lodasFile(input: { people: readonly ExportPerson[]; month: Month; employer: Values; mappings: readonly Mapping[] }): { text: string; report: ReportLine[] } {
  const report: ReportLine[] = []
  const period = ddmmyyyy(`${input.month}-01`)
  const head = [
    '[Allgemein]',
    'Ziel=LODAS',
    'Version_SST=1.0',
    `BeraterNr=${String(input.employer.advisorNumber ?? '')}`,
    `MandantenNr=${String(input.employer.clientNumber ?? '')}`,
    'Datumsangaben=TTMMJJJJ',
    'Feldtrennzeichen=;',
    'Zahlenkomma=,',
    'Stringbegrenzer="',
    'Kommentarzeichen=*',
    '',
    '[Satzbeschreibung]',
    `10;${LODAS.person};${LODAS.personFields.map(([f]) => f).join(';')}`,
    `20;${LODAS.booking};${LODAS.bookingFields.join(';')}`,
    `21;${LODAS.absence};${LODAS.absenceFields.join(';')}`,
    '',
  ]
  const persons: string[] = ['[Stammdaten]']
  const moves: string[] = ['[Bewegungsdaten]']
  const seen = new Map<string, number>()
  for (const p of input.people) if (p.personnelNumber) seen.set(p.personnelNumber, (seen.get(p.personnelNumber) ?? 0) + 1)
  for (const p of input.people) {
    const who = { personnelNumber: p.personnelNumber ?? '', name: p.name }
    const line = (level: ReportLine['level'], code: string, data: Record<string, string | number> = {}) => report.push({ ...who, level, code, data })
    if (p.blocked) {
      line('error', 'export.held-back')
      continue
    }
    if (!/^[1-9]\d{0,4}$/.test(p.personnelNumber ?? '')) {
      line('error', 'export.no-number')
      continue
    }
    // A number used twice in the legal entity would merge two people in LODAS: neither is sent.
    if ((seen.get(p.personnelNumber!) ?? 0) > 1) {
      line('error', 'export.duplicate-number')
      continue
    }
    const f = p.figures
    if (!f.job?.startDate) {
      line('error', 'export.no-entry')
      continue
    }
    const personal = f.personal ?? {}
    const tax = f.master.tax ?? {}
    const ins = f.master.insurance ?? {}
    const bank = f.master.bank ?? {}
    const group = typeof ins.contributionGroup === 'string' ? ins.contributionGroup : ''
    const street = splitStreet(personal.street as string | undefined)
    const nationality = String(personal.nationality ?? '')
    const nameParts = p.name.split(' ')
    const values: Record<string, string> = {
      number: p.personnelNumber!,
      lastName: String(personal.lastName ?? nameParts.slice(1).join(' ')),
      firstName: String(personal.firstName ?? nameParts[0] ?? ''),
      title: String(personal.title ?? ''),
      // HR Core's prefix (von, van der) and suffix (Freiherr) stay apart from the last name, as DEÜV keeps them.
      namePrefix: String(personal.namePrefix ?? ''),
      nameSuffix: String(personal.nameSuffix ?? ''),
      // Without a different birth name, the birth name is the last name (DATEV asks for it since 2026).
      birthName: String(personal.birthName ?? personal.lastName ?? nameParts.slice(1).join(' ')),
      birthPlace: String(personal.birthPlace ?? ''),
      birthDate: ddmmyyyy(personal.dateOfBirth as string | undefined),
      startDate: ddmmyyyy(f.job.startDate),
      exitDate: ddmmyyyy(f.job.exitDate),
      street: street.street,
      houseNumber: street.houseNumber,
      postalCode: String(personal.postalCode ?? ''),
      city: String(personal.city ?? ''),
      // HR Core keeps ISO codes; DATEV has its own nationality keys, which the advisor maps (e.g. DE → 000).
      nationality: nationality ? (mapped(input.mappings, 'nationality', `nationality:${nationality}`) ?? nationality) : '',
      svNumber: String(ins.svNumber ?? ''),
      taxId: String(tax.taxId ?? ''),
      taxClass: String(tax.taxClass ?? ''),
      confession: String(tax.confession ?? '') === 'none' ? '' : String(tax.confession ?? ''),
      personGroup: String(ins.personGroup ?? ''),
      kv: group[0] ?? '',
      rv: group[1] ?? '',
      av: group[2] ?? '',
      pv: group[3] ?? '',
      activityKey: String(ins.activityKey ?? ''),
      iban: String(bank.iban ?? ''),
      bic: String(bank.bic ?? ''),
      costCenter: mapped(input.mappings, 'cost-centre', `cost:${f.job.costCenter ?? ''}`) ?? String(f.job.costCenter ?? ''),
    }
    // A street HR Core keeps without a number to split off goes as it is; HR fixes the address in HR Core.
    if (values.street && !values.houseNumber) line('warning', 'export.no-house-number')
    for (const [key, max] of Object.entries(LODAS.max)) {
      if ((values[key] ?? '').length > max) {
        line('warning', 'export.too-long', { field: key, max })
        values[key] = ''
      }
    }
    persons.push(`10;${LODAS.personFields.map(([, k]) => (['number', 'startDate', 'exitDate', 'birthDate'].includes(k) ? values[k] : quoted(values[k] ?? ''))).join(';')}`)
    const book = (wageType: string | null, amount: number, source: string, forMonth: Month = input.month) => {
      if (!wageType) return line('warning', 'export.unmapped', { source })
      moves.push(`20;${ddmmyyyy(`${forMonth}-01`)};${p.personnelNumber};${wageType};${comma(amount)};${quoted(values.costCenter ?? '')}`)
    }
    // Full base pay goes over: LODAS prorates an entry or exit month itself from the dates; our pro rata stays a hint (P7).
    if (f.base && f.base.interval !== 'hour') book(mapped(input.mappings, 'wage-type', `base:${f.base.interval}`, 'base'), f.base.interval === 'year' ? Math.round((f.base.amount.amount / (f.base.paymentsPerYear ?? 12)) * 100) / 100 : f.base.amount.amount, 'base')
    if (f.base?.interval === 'hour') {
      const hours = f.hoursOverride?.hours ?? (typeof f.time?.workedHours === 'number' ? f.time.workedHours : 0)
      book(mapped(input.mappings, 'wage-type', 'hours', 'time:workedHours'), hours + (f.holidayHours ?? 0), 'hours')
    }
    for (const c of f.components) book(mapped(input.mappings, 'wage-type', `component:${c.kind}:${c.name}`, `component:${c.kind}`), c.amount.amount, `component:${c.kind}:${c.name}`)
    for (const field of TIME_WAGE_FIELDS) {
      const v = f.time?.[field]
      if (field === 'workedHours' || typeof v !== 'number' || v === 0) continue
      book(mapped(input.mappings, 'wage-type', `time:${field}`), v, `time:${field}`, f.timeMonth)
    }
    for (const a of f.absences) {
      const key = mapped(input.mappings, 'absence-key', `absence:${a.type}`, `absence:${a.category}`)
      if (!key) {
        line('warning', 'export.unmapped', { source: `absence:${a.type}` })
        continue
      }
      moves.push(`21;${period};${p.personnelNumber};${ddmmyyyy(a.from)};${ddmmyyyy(a.to)};${key}`)
    }
    for (const c of p.corrections) line('info', 'export.correction', { month: c.month, field: `${c.part}.${c.field}` })
    const changes = p.checks.filter((c) => c.rule === 'core.entry' || c.rule === 'core.exit' || c.rule === 'core.pay-change')
    if (changes.length) line('info', 'export.change-in-month', { what: changes.map((c) => c.rule).join(', ') })
    line('info', 'export.sent')
  }
  return { text: [...head, ...persons, '', ...moves, ''].join('\r\n'), report }
}

/** The report as a CSV next to the file: who was sent, who not and why, what was dropped. */
export function reportCsv(report: readonly ReportLine[], header: readonly string[], text: (r: ReportLine) => string, format: CsvFormat = PROGRAM_CSV): string {
  return csv([[...header], ...report.map((r) => [r.personnelNumber, r.name, r.level, text(r)])], format)
}
