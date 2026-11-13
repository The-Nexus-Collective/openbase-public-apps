import { FIELD_KEY, LOCALES, type Locale } from './catalog'

export type ContactRow = {
  emailAddress: string
  firstName: string
  lastName: string
  company: string
  language: Locale | null
  personalLine: string
  groups: string[]
  values: Record<string, string>
}

export type ParsedCsv = { rows: ContactRow[]; invalid: number[]; columns: string[] }

/** Column names people use, in German and English, for the fields a contact has. */
const ALIASES: Record<string, keyof Omit<ContactRow, 'values' | 'groups'> | 'groups'> = {
  email: 'emailAddress',
  'e-mail': 'emailAddress',
  mail: 'emailAddress',
  emailaddress: 'emailAddress',
  'e-mail-adresse': 'emailAddress',
  firstname: 'firstName',
  'first name': 'firstName',
  vorname: 'firstName',
  lastname: 'lastName',
  'last name': 'lastName',
  nachname: 'lastName',
  surname: 'lastName',
  company: 'company',
  companyname: 'company',
  firma: 'company',
  unternehmen: 'company',
  organisation: 'company',
  language: 'language',
  sprache: 'language',
  personalline: 'personalLine',
  'personal line': 'personalLine',
  'persönliche zeile': 'personalLine',
  persoenlichezeile: 'personalLine',
  groups: 'groups',
  group: 'groups',
  gruppen: 'groups',
  gruppe: 'groups',
}

function delimiter(head: string): string {
  const counts = [',', ';', '\t'].map((d) => [d, head.split(d).length] as const)
  return counts.sort((a, b) => b[1] - a[1])[0]![0]
}

/** Rows of a CSV text with quoted fields, doubled quotes and line breaks inside quotes. */
export function csvRecords(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '')
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? ''
  const d = delimiter(firstLine)
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i]!
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === d) {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && clean[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.filter((r) => r.some((v) => v.trim()))
}

/** Own fields from a column header: "Kunde seit" becomes KUNDE_SEIT. */
export function fieldKey(header: string): string | null {
  const key = header
    .trim()
    .toUpperCase()
    .replace(/Ä/g, 'AE')
    .replace(/Ö/g, 'OE')
    .replace(/Ü/g, 'UE')
    .replace(/ß/g, 'SS')
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
  return FIELD_KEY.test(key) ? key : null
}

export function parseContacts(text: string, maxFields = 20): ParsedCsv {
  const [head, ...body] = csvRecords(text)
  if (!head) return { rows: [], invalid: [], columns: [] }
  const columns = head.map((h) => h.trim())
  const known = columns.map((h) => ALIASES[h.toLowerCase().replace(/[_]/g, ' ').trim()] ?? ALIASES[h.toLowerCase().replace(/[\s_-]/g, '')] ?? null)
  const own = columns.map((h, i) => (known[i] ? null : fieldKey(h)))
  const rows: ContactRow[] = []
  const invalid: number[] = []
  body.forEach((cells, index) => {
    const get = (field: string) => {
      const i = known.indexOf(field as never)
      return i >= 0 ? (cells[i] ?? '').trim() : ''
    }
    const email = get('emailAddress').toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      invalid.push(index + 2)
      return
    }
    const lang = get('language').toLowerCase().slice(0, 2)
    const values: Record<string, string> = {}
    own.forEach((key, i) => {
      const v = (cells[i] ?? '').trim()
      if (key && v && Object.keys(values).length < maxFields) values[key] = v.slice(0, 500)
    })
    rows.push({
      emailAddress: email,
      firstName: get('firstName').slice(0, 80),
      lastName: get('lastName').slice(0, 80),
      company: get('company').slice(0, 160),
      language: (LOCALES as readonly string[]).includes(lang) ? (lang as Locale) : null,
      personalLine: get('personalLine').slice(0, 500),
      groups: get('groups')
        .split('|')
        .map((g) => g.trim().slice(0, 80))
        .filter(Boolean),
      values,
    })
  })
  return { rows, invalid, columns }
}

export const SAMPLE_CSV = 'email;firstName;lastName;company;language;personalLine;groups\nanna.weber@example.com;Anna;Weber;Weber GmbH;de;Danke für das tolle Projekt in Hamburg.;Kunden|VIP\n'
