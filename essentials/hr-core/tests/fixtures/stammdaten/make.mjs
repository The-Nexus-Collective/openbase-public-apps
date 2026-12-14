// Writes a synthetic master-data spreadsheet as a small German company keeps it in Excel instead of an HR tool
// (docs/designs/hr-bundle/personio-migration.md, "Spreadsheets kept by hand"). SYNTHETIC: every person, address and
// number is made up; tax IDs, social security numbers and IBANs carry valid check digits so the payroll checks pass.
// Cells are typed as Excel types them: personnel numbers, postal codes, tax IDs, hours and pay as numbers (a postal
// code loses its leading zero), dates as date-formatted serial days, a few as text.
// Run: node essentials/hr-core/tests/fixtures/stammdaten/make.mjs
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { strToU8, zipSync } from 'fflate'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../../..')

const HEADERS = ['Pers.-Nr.', 'Status', 'Anrede', 'Vorname', 'Nachname', 'Position', 'Beschäftigungsart', 'Personengruppe', 'Eintritt', 'Ersteintritt', 'Std./Woche', 'Brutto mtl. (€)', 'Straße', 'PLZ', 'Ort', 'Geburtsdatum', 'Steuer-ID', 'Steuerklasse', 'Kinderfreibeträge', 'Konfession', 'SV-Nummer', 'Krankenkasse', 'KV-Satz %', 'Bank', 'IBAN', 'BIC', 'EGYM Wellpass', 'bKV', 'bAV (AN/AG mtl.)', 'Jobticket', 'Sachbezug 50 €', 'Jobrad', 'Offene Punkte']

const SV = '101 SV-pflichtig'
const MINI = '109 Minijob'
// One row per person. `no: null` is someone not numbered yet; `zip` as text keeps its zero, as a number loses it.
const people = [
  { no: 1001, status: 'aktiv', sal: 'Herr', first: 'Tobias', last: 'Hartmann', pos: 'Geschäftsführer', kind: 'Geschäftsführer', group: '999 Gesellschafter-GF (SV-frei)', start: '2015-04-01', hours: 40, pay: 6500, street: 'Karl-Heine-Straße 112', zip: 4229, city: 'Leipzig', born: '1978-03-14', taxClass: 4, kids: '1,0', conf: 'ev', insurer: 'privat', rate: '', benefits: ['ja', 'ja', '200 / 100', '', 'ja', 'ja'], open: 'GF-Vertrag an Lohnbüro' },
  { no: 1002, status: 'aktiv', sal: 'Frau', first: 'Sabine', last: 'Krüger', pos: 'Praxismanagerin', kind: 'Vollzeit', group: SV, start: '2016-01-01', hours: 40, pay: 3800, street: 'Gohliser Straße 7', zip: 4155, city: 'Leipzig', born: '1981-11-02', taxClass: 1, kids: 'keine', conf: 'keine', insurer: 'AOK PLUS', rate: 14.6, benefits: ['ja', '', '100 / 50', 'ja', 'ja', ''], open: '' },
  { no: 1003, status: 'aktiv', sal: 'Frau', first: 'Julia', last: 'Neumann', pos: 'Physiotherapeutin', kind: 'Teilzeit', group: SV, start: '2017-09-01', hours: 30, pay: 2850, street: 'Merseburger Straße 40', zip: 4177, city: 'Leipzig', born: '1988-06-21', taxClass: 4, kids: '1,0', conf: 'rk', insurer: 'Barmer', rate: 14.6, benefits: ['ja', 'ja', '', '', 'ja', ''], open: '' },
  { no: 1004, status: 'Elternzeit (10/2026)', sal: 'Frau', first: 'Lea', last: 'Becker', pos: 'Physiotherapeutin', kind: 'Teilzeit', group: SV, start: '2019-03-01', startText: true, first_: '2016-08-01', hours: 25, pay: 2400, street: 'Zschochersche Straße 23', zip: '04229', city: 'Leipzig', born: '1990-02-09', taxClass: 4, kids: '1,0', conf: 'keine', insurer: 'TK', rate: '14,6', benefits: ['', 'ja', '', '', '', ''], open: 'Elternzeit bis 10/2026' },
  { no: 1005, status: 'aktiv', sal: 'Herr', first: 'Jonas', last: 'Wagner', pos: 'Physiotherapeut', kind: 'Vollzeit', group: SV, start: '2020-02-01', hours: 40, pay: 3400, street: 'Eisenbahnstraße 88', zip: 4315, city: 'Leipzig', born: '1993-09-30', taxClass: 1, kids: 'keine', conf: 'ev', insurer: 'DAK', rate: 14.6, benefits: ['ja', '', '', 'ja', 'ja', 'ja'], open: '' },
  { no: 1006, status: 'aktiv', sal: 'Frau', first: 'Marie', last: 'Schulz', pos: 'Ergotherapeutin', kind: 'Teilzeit', group: SV, start: '2021-05-15', hours: 32, pay: 2950.5, street: 'Kochstraße 15', zip: 4275, city: 'Leipzig', born: '1991-04-17', taxClass: 4, kids: 0.5, conf: 'keine', insurer: 'IKK classic', rate: 14.6, benefits: ['', '', '', '', 'ja', ''], open: '' },
  { no: 1007, status: 'aktiv', sal: 'Herr', first: 'David', last: 'Fischer', pos: 'Masseur und med. Bademeister', kind: 'Vollzeit', group: SV, start: '2018-07-01', hours: 40, pay: 3100, street: 'Stötteritzer Straße 3', zip: 4317, city: 'Leipzig', born: '1985-12-05', taxClass: 1, kids: 'keine', conf: 'ev', insurer: 'AOK PLUS', rate: 14.6, benefits: ['ja', '', '', '', 'ja', ''], open: '' },
  { no: 1008, status: 'aktiv', sal: 'Frau', first: 'Anna', last: 'Weber', pos: 'Rezeption', kind: 'Teilzeit', group: SV, start: '2022-01-01', hours: 20, pay: 1650, street: 'Leipziger Straße 9', zip: 4420, city: 'Markranstädt', born: '1997-07-11', taxClass: 1, kids: '', conf: 'keine', insurer: 'BKK24', rate: 14.6, benefits: ['', '', '', 'ja', '', ''], open: '' },
  { no: 1009, status: 'aktiv', sal: 'Frau', first: 'Laura', last: 'Hoffmann', pos: 'Rezeption', kind: 'Minijob', group: MINI, start: '2023-03-01', hours: 6, pay: 520, street: 'Arndtstraße 50', zip: 4275, city: 'Leipzig', born: '2001-01-26', taxClass: 'G', kids: '', conf: 'keine', insurer: 'AOK PLUS', rate: '', benefits: ['', '', '', '', '', ''], open: '' },
  { no: 1010, status: 'aktiv', sal: 'Herr', first: 'Felix', last: 'Schäfer', pos: 'Physiotherapeut', kind: 'Vollzeit', group: SV, start: '2023-09-01', hours: 40, pay: 3300, street: 'Georg-Schwarz-Straße 61', zip: 4179, city: 'Leipzig', born: '1995-05-03', taxClass: 1, kids: 'keine', conf: 'rk', insurer: 'TK', rate: 14.6, benefits: ['ja', '', '', '', 'ja', 'ja'], open: '' },
  { no: 1011, status: 'aktiv', sal: 'Frau', first: 'Katharina', last: 'Koch', pos: 'Physiotherapeutin', kind: 'Teilzeit', group: SV, start: '2024-01-15', first_: '2019-05-01', hours: 28, pay: 2700, street: 'Karl-Liebknecht-Straße 130', zip: 4275, city: 'Leipzig', born: '1987-10-19', taxClass: 4, kids: '2,0', conf: 'ev', insurer: 'Barmer', rate: 14.6, benefits: ['ja', 'ja', '', '', 'ja', ''], open: 'Wiedereintritt' },
  { no: 1012, status: 'aktiv', sal: 'Herr', first: 'Lukas', last: 'Richter', pos: 'Sportphysiotherapeut', kind: 'Vollzeit', group: SV, start: '2024-04-01', hours: 37.5, pay: 3450, street: 'Delitzscher Straße 22', zip: 4129, city: 'Leipzig', born: '1994-08-08', taxClass: 1, kids: 'keine', conf: 'keine', insurer: 'DAK', rate: 14.6, benefits: ['', '', '', '', 'ja', 'ja'], open: '' },
  { no: 1013, status: 'aktiv', sal: 'Frau', first: 'Sophie', last: 'Klein', pos: 'Reinigung', kind: 'Minijob', group: '109 Minijob (lt. Fragebogen)', start: '2024-06-01', hours: 5, pay: 450, street: 'Dresdner Straße 70', zip: '04317', city: 'Leipzig', born: '1968-03-29', taxClass: 'G', kids: 'keine', conf: 'keine', insurer: 'AOK PLUS', rate: '', benefits: ['', '', '', '', '', ''], open: 'Fragebogen Minijob liegt vor' },
  { no: 1014, status: 'aktiv', sal: 'Frau', first: 'Hannah', last: 'Wolf', pos: 'Physiotherapeutin', kind: 'Teilzeit', group: SV, start: '2025-02-01', hours: 35, pay: 3150, street: 'Riebeckstraße 31', zip: 4317, city: 'Leipzig', born: '1992-12-12', taxClass: 4, kids: '1,0', conf: 'ev', insurer: 'TK', rate: 14.6, benefits: ['ja', '', '', '', 'ja', ''], open: '' },
  { no: 1015, status: 'aktiv', sal: 'Herr', first: 'Paul', last: 'Schröder', pos: 'Physiotherapeut', kind: 'Vollzeit', group: SV, start: '2025-07-01', hours: 40, pay: 3250, street: 'Lützner Straße 150', zip: 4179, city: 'Leipzig', born: '1999-02-15', taxClass: 1, kids: 'keine', conf: 'keine', insurer: 'TK', rate: 14.6, benefits: ['', '', '', 'ja', 'ja', ''], open: 'Probezeit bis 31.12.2025' },
  { no: 1016, status: 'aktiv', sal: 'Frau', first: 'Emma', last: 'Zimmermann', pos: 'Rezeption', kind: 'Teilzeit', group: SV, start: '2025-10-01', hours: 24, pay: 1950, street: 'Bornaische Straße 18', zip: 4277, city: 'Leipzig', born: '2000-06-06', taxClass: 1, kids: 'keine', conf: 'rk', insurer: 'Barmer', rate: 14.6, benefits: ['', '', '', '', '', ''], open: '' },
  { no: 1017, status: 'aktiv', sal: 'Herr', first: 'Niklas', last: 'Braun', pos: 'Physiotherapeut', kind: 'Minijob', group: MINI, start: '2026-01-15', hours: 8, pay: 520, street: 'Holbeinstraße 4', zip: 4229, city: 'Leipzig', born: '1998-04-22', taxClass: 'G', kids: 'keine', conf: 'keine', insurer: 'DAK', rate: '', benefits: ['', '', '', '', '', ''], open: 'Hauptjob in anderer Praxis' },
  { no: null, status: 'aktiv', sal: 'Frau', first: 'Mia', last: 'Hofmann', pos: 'Rezeption', kind: 'Minijob', group: MINI, start: '2026-11-01', hours: 6, pay: 520, street: 'Prager Straße 200', zip: 4299, city: 'Leipzig', born: '2003-09-14', taxClass: 'G', kids: '', conf: 'keine', insurer: 'AOK PLUS', rate: '', benefits: ['', '', '', '', '', ''], open: 'Pers.-Nr. vergeben' },
]

// --- Identifiers with valid check digits (the payroll app checks them: rules/fields.ts) ---

/** The German tax ID: ten digits and the ISO 7064 MOD 11,10 check digit. */
function taxId(i) {
  const ten = String(5_183_920_461 + i * 7_919_311).slice(0, 10)
  let product = 10
  for (const d of ten) {
    let sum = (Number(d) + product) % 10
    if (sum === 0) sum = 10
    product = (sum * 2) % 11
  }
  return Number(ten + (11 - product === 10 ? 0 : 11 - product))
}

/** The German social security number: area, birth date, birth name's initial, serial (00–49 men, 50–99 women), check digit. */
function svNumber(p, i) {
  const [y, m, d] = p.born.split('-')
  const serial = String((p.sal === 'Frau' ? 50 : 0) + (i % 40)).padStart(2, '0')
  const letter = p.last.normalize('NFKD').replace(/[^A-Za-z]/g, '')[0].toUpperCase()
  const head = `${String(12 + (i % 50)).padStart(2, '0')}${d}${m}${y.slice(2)}`
  const twelve = [...(head + String(letter.charCodeAt(0) - 64).padStart(2, '0') + serial)].map(Number)
  const weights = [2, 1, 2, 5, 7, 1, 2, 1, 2, 1, 2, 1]
  const total = twelve.reduce((sum, n, k) => sum + Math.floor((n * weights[k]) / 10) + ((n * weights[k]) % 10), 0)
  return `${head}${letter}${serial}${total % 10}`
}

/** A German IBAN of a made-up bank code 12345678, with its two check digits (mod 97). */
function iban(i) {
  const bban = `12345678${String(3_000_000_000 + i * 104_729).padStart(10, '0')}`
  const moved = `${bban}131400`
  let rest = 0
  for (const ch of moved) rest = (rest * 10 + Number(ch)) % 97
  const check = String(98 - rest).padStart(2, '0')
  return `DE${check}${bban}`.replace(/(.{4})/g, '$1 ').trim()
}

// --- The workbook ---

const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const column = (n) => (n < 26 ? String.fromCharCode(65 + n) : column(Math.floor(n / 26) - 1) + String.fromCharCode(65 + (n % 26)))
const serial = (iso) => (Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86_400_000
const german = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`

/** A cell as Excel keeps it: a number, a date (serial day in a date style), or text. */
function cell(ref, value, kind) {
  if (value === '' || value === null || value === undefined) return ''
  if (kind === 'date') return `<c r="${ref}" s="1"><v>${serial(value)}</v></c>`
  if (typeof value === 'number') return `<c r="${ref}"><v>${value}</v></c>`
  return `<c r="${ref}" t="inlineStr"><is><t>${escape(value)}</t></is></c>`
}

function rowOf(p, i) {
  const values = [
    p.no, p.status, p.sal, p.first, p.last, p.pos, p.kind, p.group,
    p.startText ? german(p.start) : p.start, p.first_ ?? '', p.hours, p.pay, p.street, p.zip, p.city, p.born,
    taxId(i), p.taxClass, p.kids, p.conf, svNumber(p, i), p.insurer, p.rate, 'Musterbank Leipzig', iban(i), 'TESTDEFFXXX',
    ...p.benefits, p.open,
  ]
  const dates = new Set([9, 15, ...(p.startText ? [] : [8])])
  return values.map((v, c) => cell(`${column(c)}${i + 2}`, v, dates.has(c) ? 'date' : null)).join('')
}

const header = HEADERS.map((h, c) => cell(`${column(c)}1`, h)).join('')
const sheet = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${header}</row>${people.map((p, i) => `<row r="${i + 2}">${rowOf(p, i)}</row>`).join('')}</sheetData></worksheet>`
const xml = (s) => strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${s}`)
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const PKG = 'http://schemas.openxmlformats.org/package/2006/relationships'
const files = {
  '[Content_Types].xml': xml(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
  '_rels/.rels': xml(`<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
  'xl/workbook.xml': xml(`<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="Mitarbeiter" sheetId="1" r:id="rId1"/></sheets></workbook>`),
  'xl/_rels/workbook.xml.rels': xml(`<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`),
  'xl/worksheets/sheet1.xml': xml(sheet),
  'xl/styles.xml': xml(`<styleSheet xmlns="${MAIN}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`),
}
const bytes = zipSync(files, { mtime: new Date('2026-12-14T00:00:00Z') })

const README = `# Synthetic master-data spreadsheet

\`stammdaten.xlsx\`: 18 made-up people of a made-up physiotherapy practice, in the columns a small German company keeps
in Excel when it has no HR tool. No real person, address or number; identifiers carry valid check digits. Written by
\`essentials/hr-core/tests/fixtures/stammdaten/make.mjs\`; HR Core and HR Payroll data read the same file.
`

for (const app of ['hr-core', 'payroll-data']) {
  const dir = join(ROOT, 'essentials', app, 'tests/fixtures/stammdaten')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'stammdaten.xlsx'), bytes)
  writeFileSync(join(dir, 'README.md'), README)
}
console.log(`stammdaten.xlsx: ${people.length} people`)
