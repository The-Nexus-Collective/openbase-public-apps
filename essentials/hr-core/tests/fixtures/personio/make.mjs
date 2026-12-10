// Writes the synthetic Personio exports the HR apps' tests and the trial migration read
// (docs/designs/hr-bundle/personio-migration.md). SYNTHETIC: every person, company and number is made up.
// The layout follows Personio's public documentation; what it could not confirm is marked there.
// Run: node essentials/hr-core/tests/fixtures/personio/make.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../../..')
const MAIL = 'lindenhof-demo.test'
const GMBH = 'Lindenhof Demo GmbH'
const SPZOO = 'Lindenhof Demo sp. z o.o.'

// One row per person, as Personio's people list exports it (one row per employee, assumed).
// Order on purpose: reports come before their supervisors, so a supervisor named by name is set once their row is written.
const people = [
  { id: 4711001, first: 'Zoë', last: 'Łukasiewicz', email: 'zoe.lukasiewicz', no: '1011', gender: 'f', born: '1994-07-12', status: 'active', position: 'Software Engineer', sup: 'Jürgen Weiß', dept: 'Engineering', team: 'Plattform', office: 'München', entity: GMBH, group: 'perm', type: 'internal', start: '2024-02-15', probation: '2024-08-14', hours: 30, salary: [4200, 'm'], cost: 'Engineering (100%)', shirt: 'M' },
  { id: 4711002, first: 'Jürgen', last: 'Weiß', email: 'juergen.weiss', no: '1004', gender: 'm', born: '1980-03-03', status: 'active', position: 'Head of Engineering', sup: 'Greta Lindenhof', dept: 'Engineering', office: 'Berlin', entity: GMBH, group: 'perm', type: 'internal', start: '2019-04-01', hours: 40, salary: [7800, 'm'], cost: 'Engineering (60%), Vertrieb (40%)', shirt: 'L' },
  { id: 4711003, first: 'Greta', last: 'Lindenhof', email: 'greta.lindenhof', no: '1001', gender: 'f', born: '1975-11-23', status: 'active', position: 'Geschäftsführerin', dept: 'Geschäftsführung', office: 'Berlin', entity: GMBH, group: 'md', type: 'internal', start: '2015-01-01', hours: 40, salary: [120000, 'y'], cost: 'Geschäftsführung' },
  { id: 4711004, first: 'Małgorzata', last: 'Wiśniewska', email: 'malgorzata.wisniewska', no: '2001', gender: 'f', born: '1988-05-30', status: 'active', position: 'Team Lead', sup: 'Jürgen Weiß', dept: 'Engineering', office: 'Warszawa', entity: SPZOO, group: 'perm', type: 'internal', start: '2022-09-01', hours: 40, salary: [18500, 'm', 'PLN'], cost: 'Engineering' },
  { id: 4711005, first: 'Paweł', last: 'Żółkiewski', email: 'pawel.zolkiewski', no: '2002', gender: 'm', born: '1996-01-17', status: 'active', position: 'Software Engineer', sup: 'Małgorzata Wiśniewska', dept: 'Engineering', office: 'Warszawa', entity: SPZOO, group: 'perm', type: 'internal', start: '2023-03-01', hours: 40, salary: [14000, 'm', 'PLN'], cost: 'Engineering', shirt: 'XL' },
  { id: 4711006, first: 'Ewa', last: 'Kowalczyk', email: 'ewa.kowalczyk', no: '2003', gender: 'f', born: '1991-09-09', status: 'active', position: 'Sales Manager', sup: 'Ana-Sofía Núñez', dept: 'Vertrieb', office: 'Warszawa', entity: SPZOO, group: 'perm', type: 'internal', start: '2024-06-01', hours: 20, salary: [7000, 'm', 'PLN'], cost: 'Vertrieb' },
  { id: 4711007, first: 'Ana-Sofía', last: 'Núñez', email: 'ana-sofia.nunez', no: '1007', gender: 'd', born: '1989-02-14', status: 'active', position: 'Head of Sales', sup: 'Greta Lindenhof', dept: 'Vertrieb', office: 'Berlin', entity: GMBH, group: 'perm', type: 'internal', start: '2021-05-01', hours: 40, salary: [62000, 'y'], cost: 'Vertrieb' },
  { id: 4711008, first: 'Jonas', last: 'Meier', email: 'jonas.meier', no: '1012', gender: 'm', born: '2002-06-01', status: 'active', position: 'Werkstudent Engineering', sup: 'Zoë Łukasiewicz', dept: 'Engineering', office: 'München', entity: GMBH, group: 'student', type: 'internal', start: '2025-10-01', hours: 20, hourly: 15.5, cost: 'Engineering' },
  { id: 4711009, first: 'Lena', last: 'Kröger', email: 'lena.kroeger', no: '1005', gender: 'f', born: '1985-12-01', status: 'active', position: 'HR Generalist', sup: 'Greta Lindenhof', dept: 'Personal', office: 'Berlin', entity: GMBH, group: 'perm', type: 'internal', start: '2025-01-01', firstEntry: '2019-03-01', hours: 32, salary: [4600, 'm'], cost: 'Personal' },
  { id: 4711010, first: 'Tobias', last: 'Brandt', email: 'tobias.brandt', no: '1006', gender: 'm', born: '1983-04-04', status: 'inactive', position: 'Account Executive', sup: 'Ana-Sofía Núñez', dept: 'Vertrieb', office: 'Berlin', entity: GMBH, group: 'perm', type: 'internal', start: '2020-02-01', exit: '2026-09-30', hours: 40, salary: [5100, 'm'], cost: 'Vertrieb' },
  { id: 4711011, first: 'Nils', last: 'Brandauer', email: 'nils.brandauer', no: '1013', gender: 'm', born: '1998-08-08', status: 'onboarding', position: 'Software Engineer', sup: 'Jürgen Weiß', dept: 'Engineering', office: 'München', entity: GMBH, group: 'perm', type: 'internal', start: '2027-01-04', probation: '2027-07-03', hours: 40, salary: [5400, 'm'], cost: 'Engineering' },
  { id: 4711012, first: 'Fatma', last: 'Yılmaz', email: 'fatma.yilmaz', no: '1014', gender: 'f', born: '1990-10-10', status: 'active', position: 'UX Consultant', sup: 'Jürgen Weiß', dept: 'Engineering', office: 'Berlin', entity: GMBH, group: '', type: 'external', start: '2026-03-01', contractEnd: '2027-02-28', hours: 16, hourly: 95, cost: 'Engineering' },
  { id: 4711013, first: 'Kai', last: 'Neumann', email: 'kai.neumann', no: '1008', gender: 'm', born: '1987-07-07', status: 'leave', position: 'Software Engineer', sup: 'Jürgen Weiß', dept: 'Engineering', office: 'Berlin', entity: GMBH, group: 'perm', type: 'internal', start: '2018-05-01', hours: 40, salary: [6100, 'm'], cost: 'Engineering' },
  { id: 4711014, first: 'Mira', last: 'Sommer', email: 'mira.sommer', no: '1015', gender: 'u', born: '', status: 'active', position: 'Recruiterin', sup: 'Lena Kröger', dept: 'Personal', office: 'Berlin', entity: GMBH, group: 'perm', type: 'internal', start: '2026-04-01', contractEnd: '2027-03-31', hours: 40, salary: [4100, 'm'], cost: 'Personal' },
  // A data error as real exports have them: inactive, but nobody entered the day she left. The dry run refuses this row.
  { id: 4711015, first: 'Petra', last: 'Alt', email: 'petra.alt', no: '1002', gender: 'f', born: '1970-01-20', status: 'inactive', position: 'Buchhalterin', sup: 'Greta Lindenhof', dept: 'Geschäftsführung', office: 'Berlin', entity: GMBH, group: 'perm', type: 'internal', start: '2016-01-01', hours: 40, salary: [4900, 'm'], cost: 'Geschäftsführung' },
]

const de = {
  date: (iso) => (iso ? iso.split('-').reverse().join('.') : ''),
  amount: (n, cur) => `${n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${cur ? ` ${cur}` : ''}`,
  number: (n) => String(n).replace('.', ','),
  gender: { f: 'weiblich', m: 'männlich', d: 'divers', u: 'undefiniert' },
  status: { active: 'Aktiv', inactive: 'Inaktiv', onboarding: 'Onboarding', leave: 'Auszeit' },
  group: { perm: 'Festangestellte', md: 'Geschäftsführer:in', student: 'Werkstudierende', '': '' },
  type: { internal: 'intern', external: 'extern' },
  interval: { m: 'monatlich', y: 'jährlich' },
}
const en = {
  date: (iso) => iso ?? '',
  amount: (n, cur) => `${n.toFixed(2)}${cur ? ` ${cur}` : ''}`,
  number: (n) => String(n),
  gender: { f: 'female', m: 'male', d: 'diverse', u: 'undefined' },
  status: { active: 'active', inactive: 'inactive', onboarding: 'onboarding', leave: 'leave' },
  group: { perm: 'Permanent employee', md: 'Managing director', student: 'Working student', '': '' },
  type: { internal: 'internal', external: 'external' },
  interval: { m: 'monthly', y: 'yearly' },
}

const PEOPLE_HEADERS = {
  de: ['ID', 'Vorname', 'Nachname', 'E-Mail', 'Mitarbeiter-ID', 'Geschlecht', 'Geburtsdatum', 'Status', 'Position', 'Vorgesetzter', 'Abteilung', 'Team', 'Büro', 'Rechtliche Einheit', 'Beschäftigungsart', 'Mitarbeitertyp', 'Eintrittsdatum', 'Ersteintrittsdatum', 'Ende der Probezeit', 'Vertragsende', 'Austrittsdatum', 'Wochenstunden', 'Festgehalt', 'Gehaltsintervall', 'Stundenlohn', 'Kostenstelle', 'T-Shirt-Größe', 'Zuletzt geändert'],
  en: ['ID', 'First name', 'Last name', 'Email', 'Employee ID', 'Gender', 'Date of birth', 'Status', 'Position', 'Supervisor', 'Department', 'Team', 'Office', 'Legal entity', 'Employee type', 'Employment type', 'Hire date', 'First company entry date', 'Probation period end', 'Contract ends', 'Termination date', 'Weekly hours', 'Fix salary', 'Salary interval', 'Hourly salary', 'Cost center', 'T-shirt size', 'Last modified'],
}

function peopleRows(f) {
  return people.map((p) => [
    p.id,
    p.first,
    p.last,
    `${p.email}@${MAIL}`,
    p.no,
    f.gender[p.gender],
    f.date(p.born),
    f.status[p.status],
    p.position,
    p.sup ?? '',
    p.dept,
    p.team ?? '',
    p.office,
    p.entity,
    f.group[p.group],
    f.type[p.type],
    f.date(p.start),
    f.date(p.firstEntry ?? ''),
    f.date(p.probation ?? ''),
    f.date(p.contractEnd ?? ''),
    f.date(p.exit ?? ''),
    f.number(p.hours),
    p.salary ? f.amount(p.salary[0], p.salary[2]) : '',
    p.salary ? f.interval[p.salary[1]] : '',
    p.hourly ? f.amount(p.hourly) : '',
    p.cost,
    p.shirt ?? '',
    f === de ? '01.12.2026 09:14' : '2026-12-01T09:14:00+01:00',
  ])
}

// Absences, one row per period, as Personio's API and its absence import name the fields (start, end, half days, status).
// Whether a report export looks like this or puts each type into columns of its own is not confirmed (the doc says so).
const absences = [
  ['juergen.weiss', 'Urlaub', 'Paid vacation', '2026-08-03', '2026-08-14', false, false, 10, 'approved'],
  ['juergen.weiss', 'Urlaub', 'Paid vacation', '2026-12-23', '2026-12-24', false, true, 1.5, 'approved'],
  ['zoe.lukasiewicz', 'Krankheit', 'Sick leave', '2026-11-02', '2026-11-04', false, false, 3, 'approved'],
  ['zoe.lukasiewicz', 'Urlaub', 'Paid vacation', '2027-01-07', '2027-01-07', true, false, 0.5, 'approved'],
  ['malgorzata.wisniewska', 'Urlaub', 'Paid vacation', '2026-07-06', '2026-07-17', false, false, 10, 'approved'],
  ['kai.neumann', 'Elternzeit', 'Parental leave', '2026-10-01', '2027-03-31', false, false, 130, 'approved'],
  ['ana-sofia.nunez', 'Home Office', 'Home office', '2026-11-20', '2026-11-20', false, false, 1, 'approved'],
  ['ana-sofia.nunez', 'Urlaub', 'Paid vacation', '2027-02-01', '2027-02-05', false, false, 5, 'pending'],
  ['ewa.kowalczyk', 'Urlaub', 'Paid vacation', '2026-12-28', '2026-12-30', false, false, 3, 'rejected'],
  ['lena.kroeger', 'Sonderurlaub', 'Special leave', '2026-06-12', '2026-06-12', false, false, 1, 'approved'],
  ['tobias.brandt', 'Urlaub', 'Paid vacation', '2026-09-14', '2026-09-18', false, false, 5, 'approved'],
  // A type of the customer's own that HR Leave does not know: the dry run lists it.
  ['lena.kroeger', 'Bildungsurlaub', 'Educational leave', '2026-10-12', '2026-10-16', false, false, 5, 'approved'],
]
const ABSENCE_HEADERS = {
  de: ['Vorname', 'Nachname', 'E-Mail', 'Abwesenheitsart', 'Startdatum', 'Enddatum', 'Halber Tag am Anfang', 'Halber Tag am Ende', 'Tage', 'Status'],
  en: ['First name', 'Last name', 'Email', 'Time-off type', 'Start date', 'End date', 'Half day start', 'Half day end', 'Days', 'Status'],
}
const ABSENCE_STATUS = { de: { approved: 'genehmigt', pending: 'beantragt', rejected: 'abgelehnt' }, en: { approved: 'approved', pending: 'pending', rejected: 'rejected' } }
const yes = { de: (b) => (b ? 'ja' : 'nein'), en: (b) => (b ? 'true' : 'false') }

const personOf = (email) => people.find((p) => p.email === email)

function absenceRows(lang) {
  const f = lang === 'de' ? de : en
  return absences.map(([email, typeDe, typeEn, from, to, halfStart, halfEnd, days, status]) => {
    const p = personOf(email)
    return [p.first, p.last, `${email}@${MAIL}`, lang === 'de' ? typeDe : typeEn, f.date(from), f.date(to), yes[lang](halfStart), yes[lang](halfEnd), f.number(days), ABSENCE_STATUS[lang][status]]
  })
}

// Balances per person and type for 2026 (entitlement, carry-over, taken, left), one row each.
const balances = [
  ['juergen.weiss', 'Urlaub', 'Paid vacation', 30, 3, 24.5, 8.5],
  ['zoe.lukasiewicz', 'Urlaub', 'Paid vacation', 24, 0, 14, 10],
  ['malgorzata.wisniewska', 'Urlaub', 'Paid vacation', 26, 4, 20, 10],
  // A balance of another type, as an export of every account lists them: skipped.
  ['juergen.weiss', 'Überstundenausgleich', 'Time off in lieu', 0, 0, 0, 2],
]
const BALANCE_HEADERS = {
  de: ['Vorname', 'Nachname', 'E-Mail', 'Abwesenheitsart', 'Jahr', 'Anspruch', 'Übertrag', 'Genommen', 'Verbleibend'],
  en: ['First name', 'Last name', 'Email', 'Time-off type', 'Year', 'Entitlement', 'Carryover', 'Taken', 'Remaining'],
}
function balanceRows(lang) {
  const f = lang === 'de' ? de : en
  return balances.map(([email, typeDe, typeEn, entitled, carried, taken, left]) => {
    const p = personOf(email)
    return [p.first, p.last, `${email}@${MAIL}`, lang === 'de' ? typeDe : typeEn, 2026, f.number(entitled), f.number(carried), f.number(taken), f.number(left)]
  })
}

// Confirmed overtime as a running sum, as a Personio report column "Überstunden (bestätigt)" gives it.
const overtime = [
  ['juergen.weiss', 12.5],
  ['malgorzata.wisniewska', -3.25],
  ['zoe.lukasiewicz', 4],
]
const OVERTIME_HEADERS = { de: ['Vorname', 'Nachname', 'E-Mail', 'Überstunden (bestätigt)'], en: ['First name', 'Last name', 'Email', 'Overtime (confirmed)', 'End date'] }
function overtimeRows(lang) {
  const f = lang === 'de' ? de : en
  return overtime.map(([email, hours]) => {
    const p = personOf(email)
    return [p.first, p.last, `${email}@${MAIL}`, f.number(hours), ...(lang === 'en' ? ['2026-12-31'] : [])]
  })
}

// German Excel reads `;` with a BOM; the English files use `,`. Neither is confirmed for Personio.
function csv(rows, sep) {
  const cell = (v) => {
    const s = String(v ?? '')
    return /[";,\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return (sep === ';' ? '﻿' : '') + rows.map((r) => r.map(cell).join(sep)).join('\r\n') + '\r\n'
}

const README = `# Synthetic Personio exports

Made up: no real person, company or number. Written by \`essentials/hr-core/tests/fixtures/personio/make.mjs\`
from Personio's public documentation. Column names, value lists, dates and separators that the documentation does
not confirm are marked in \`docs/designs/hr-bundle/personio-migration.md\`; a real export may differ.
`

function write(app, name, text) {
  const dir = join(ROOT, 'essentials', app, 'tests/fixtures/personio')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), text)
  writeFileSync(join(dir, 'README.md'), README)
}

write('hr-core', 'mitarbeitende-de.csv', csv([PEOPLE_HEADERS.de, ...peopleRows(de)], ';'))
write('hr-core', 'employees-en.csv', csv([PEOPLE_HEADERS.en, ...peopleRows(en)], ','))
write('leave', 'abwesenheiten-de.csv', csv([ABSENCE_HEADERS.de, ...absenceRows('de')], ';'))
write('leave', 'absences-en.csv', csv([ABSENCE_HEADERS.en, ...absenceRows('en')], ','))
write('leave', 'salden-de.csv', csv([BALANCE_HEADERS.de, ...balanceRows('de')], ';'))
write('leave', 'balances-en.csv', csv([BALANCE_HEADERS.en, ...balanceRows('en')], ','))
write('time', 'ueberstunden-de.csv', csv([OVERTIME_HEADERS.de, ...overtimeRows('de')], ';'))
write('time', 'overtime-en.csv', csv([OVERTIME_HEADERS.en, ...overtimeRows('en')], ','))
