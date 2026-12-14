import { f } from '@openbase/app-sdk'
import { defineImport, normalizeName, parseNumber, type ImportField, type ImportLookup, type ImportRow, type ImportTarget } from '@openbase/app-sdk/import'
import app from '../openbase.app'
import { employmentOf, quietly } from '../shared/hr'
import { optionKey, strings, type Key } from '../shared/strings'
import { AREAS, checkValues, type Area, type FieldDef, type Values } from '../rules/fields'
import type { PayrollPack } from '../rules/payroll'
import { neutralPack } from '../rules/neutral'
import { PACKS } from '../rules/registry'
import { areaRecord, rowsOf, subjectOf } from './master'
import { canPayroll, forbidden, invalid, reader, requireAnyPayroll, scopeOf, type Collections, type Ctx, type Rec } from './model'
import { todayOfEmployment } from './zones'

type Target = ImportTarget<Collections>
type Lookup = ImportLookup<Collections>

const L = (key: Key) => strings.byLanguage(key)

const runLanguages = new Map<string, string>()

/** A row's message in the language of the person who runs the import. */
async function say(ctx: Ctx, row: ImportRow, key: Key): Promise<string> {
  let lang = runLanguages.get(row.run)
  if (!lang) {
    const run = await ctx.db.collection('importRuns').get(row.run).catch(() => null)
    lang = (run?.language as string | null | undefined) ?? 'en'
    if (runLanguages.size > 100) runLanguages.clear()
    runLanguages.set(row.run, lang)
  }
  return strings.for(lang)(key)
}

/**
 * Column names other tools export (DATEV, Personio, Polish payroll programs), so the mapping finds them. Personio's
 * German people list (checked against a real export, docs/designs/hr-bundle/personio-migration.md): `Lohnsteuerklasse`,
 * `Steuerpflichtige Kirchenzugehörigkeit`, `Krankenversicherung` for the insurer's name and `Art der
 * Krankenversicherung` for the kind, `Haupt- oder Nebenarbeitgeber`, `Abweichender Kontoinhaber`.
 */
const ALIASES: Record<string, readonly string[]> = {
  taxId: ['Steuer-ID', 'Steueridentifikationsnummer', 'Identifikationsnummer', 'Tax ID'],
  employer: ['Haupt-/Nebenarbeitgeber', 'Haupt- oder Nebenarbeitgeber', 'Hauptarbeitgeber'],
  taxClass: ['Lohnsteuerklasse', 'Steuerklasse', 'Tax class'],
  childAllowances: ['Kinderfreibeträge', 'Kinderfreibetrag'],
  confession: ['Konfession', 'Steuerpflichtige Kirchenzugehörigkeit', 'Kirchenzugehörigkeit', 'Religion'],
  spouseConfession: ['Konfession Ehepartner', 'Konfession des Ehepartners'],
  svNumber: ['Sozialversicherungsnummer', 'SV-Nummer', 'Rentenversicherungsnummer', 'Social security number'],
  insuranceKind: ['Art der Krankenversicherung', 'Health insurance type'],
  insurerName: ['Krankenkasse', 'Krankenversicherung', 'Health insurer'],
  insurerNumber: ['Betriebsnummer der Krankenkasse'],
  personGroup: ['Personengruppe', 'Personengruppenschlüssel'],
  contributionGroup: ['Beitragsgruppe', 'Beitragsgruppenschlüssel'],
  activityKey: ['Tätigkeitsschlüssel'],
  factor: ['Faktor'],
  allowanceYear: ['Jährlicher Steuerfreibetrag'],
  allowanceMonth: ['Monatlicher Steuerfreibetrag'],
  trainingStart: ['Ausbildungsbeginn'],
  trainingEnd: ['Ausbildungsende'],
  disabilityAuthority: ['Schwerbehindertenausweis: Ausstellende Behörde'],
  disabilityFile: ['Schwerbehindertenausweis: Ausweis-Nr./Aktenzeichen'],
  iban: ['IBAN', 'Bank account'],
  bic: ['BIC', 'SWIFT'],
  holder: ['Kontoinhaber', 'Abweichender Kontoinhaber', 'Account holder', 'Właściciel rachunku'],
  category: ['Beschäftigungsart', 'Employment type', 'Personio employment type', 'Kategorie', 'Category'],
  maritalStatus: ['Familienstand', 'Marital status'],
  taxOffice: ['Urząd skarbowy', 'Kod urzędu skarbowego', 'Tax office'],
  zusTitle: ['Kod tytułu ubezpieczenia', 'Tytuł ubezpieczenia', 'ZUS title code'],
  pit2: ['PIT-2'],
  ppk: ['PPK', 'Uczestnik PPK'],
}

/**
 * How people write values in a spreadsheet kept by hand, beyond the value and its names in every language: `keine`
 * for no confession, `G` for a mini job taxed at a flat rate (no tax class), tax classes in Roman numerals, the
 * employment form for the category. `flat` is a tax class of the import only (see `derive`).
 */
const SPELLINGS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  confession: {
    none: ['keine', 'kein', 'ohne', 'konfessionslos', 'nicht kirchensteuerpflichtig', '--', 'none', 'brak', 'ingen'],
    ev: ['ev', 'ev.', 'evang.', 'lt', 'rf', 'protestantisch'],
    rk: ['rk', 'kath.', 'katholisch', 'römisch-katholisch', 'catholic'],
    ak: ['altkatholisch'],
    fr: ['französisch-reformiert'],
    jd: ['jüdisch', 'is', 'israelitisch'],
  },
  taxClass: {
    '1': ['I', 'StKl 1', 'Klasse 1'],
    '2': ['II', 'StKl 2', 'Klasse 2'],
    '3': ['III', 'StKl 3', 'Klasse 3'],
    '4': ['IV', 'StKl 4', 'Klasse 4'],
    '5': ['V', 'StKl 5', 'Klasse 5'],
    '6': ['VI', 'StKl 6', 'Klasse 6'],
    flat: ['G', 'Pauschal', 'pauschal versteuert', 'Pauschalsteuer', 'Pauschalversteuerung', 'flat rate', 'flat-rate tax', 'ryczałt'],
  },
  category: {
    'de.regular': ['Vollzeit', 'Teilzeit', 'Festanstellung', 'Festangestellt', 'Festangestellte', 'sozialversicherungspflichtig', 'SV-pflichtig', 'Geschäftsführer', 'Geschäftsführerin', 'Full-time', 'Part-time'],
    'de.mini-job': ['Minijob', 'Mini-Job', 'Minijobber', 'Minijobberin', 'geringfügig beschäftigt', 'geringfügige Beschäftigung', 'Mini job'],
    'de.midijob': ['Midijob', 'Übergangsbereich', 'Gleitzone'],
    'de.short-term': ['kurzfristig beschäftigt', 'kurzfristige Beschäftigung'],
    'de.trainee': ['Auszubildende', 'Auszubildender', 'Azubi', 'Ausbildung'],
    'de.working-student': ['Werkstudenten', 'Werkstudent', 'Werkstudentin', 'Werkstudierende'],
  },
  insuranceKind: {
    statutory: ['gesetzlich versichert', 'gesetzlich krankenversichert', 'freiwillig gesetzlich krankenversichert', 'GKV', 'pflichtversichert', 'freiwillig gesetzlich'],
    private: ['privat versichert', 'privat krankenversichert', 'PKV'],
  },
}

/**
 * Enums another tool writes as a key with its meaning (Personio: `ev - Evangelische Kirchensteuer`): read as text and
 * resolved in `derive`, by the value, its names and spellings, or the key before ` - `.
 */
const CODED = new Set(['confession', 'spouseConfession'])

/**
 * The contribution group key in four columns, one digit each, as Personio exports it (`Beitragsgruppe
 * Krankenversicherung` … `1 - allgemeiner Beitrag`): health, pension, unemployment and care insurance, in the key's order.
 */
const CONTRIBUTION_PARTS = ['contributionHealth', 'contributionPension', 'contributionUnemployment', 'contributionCare'] as const
const PART_LABELS: Record<(typeof CONTRIBUTION_PARTS)[number], Key> = {
  contributionHealth: 'importContributionHealth',
  contributionPension: 'importContributionPension',
  contributionUnemployment: 'importContributionUnemployment',
  contributionCare: 'importContributionCare',
}

/** A tax class the import reads for "flat-rate taxed, no tax class" (German mini jobs: `G`). */
const FLAT = 'flat'

/** Words for "none" in a number column, e.g. child allowances `keine`: zero. */
const NONE = new Set(['keine', 'kein', 'none', 'nein', 'no', 'brak', 'ingen', ''])

/** Every simple field of every country, once, an enum with the values of every country: lists (children, family members, establishments) are entered on screen. */
function allFields(): Map<string, FieldDef> {
  const out = new Map<string, FieldDef>()
  for (const pack of [...Object.values(PACKS), neutralPack])
    for (const area of AREAS)
      for (const d of pack.fields[area]) {
        if (['children', 'members', 'establishments'].includes(d.kind)) continue
        const had = out.get(d.key)
        if (!had) out.set(d.key, d)
        else if (had.kind === 'enum' && d.kind === 'enum') out.set(d.key, { ...had, values: [...new Set([...(had.values ?? []), ...(d.values ?? [])])] })
      }
  return out
}

/** An enum's values, each with its names in every language and the spellings above. */
function enumValues(d: FieldDef): { values: string[]; names: Record<string, ImportField['labels']> } {
  const spelled = SPELLINGS[d.key === 'spouseConfession' ? 'confession' : d.key] ?? {}
  const values = [...(d.values ?? []), ...(d.key === 'taxClass' ? [FLAT] : [])]
  const names = Object.fromEntries(values.map((v) => [v, { ...(v === FLAT ? {} : L(optionKey(d.key, v))), ...Object.fromEntries((spelled[v] ?? []).map((w, i) => [`spelling${i}`, w])) }]))
  return { values, names }
}

function fieldOf(d: FieldDef): ImportField {
  const labels = L(`field_${d.key}` as Key)
  const aliases = ALIASES[d.key] ? { aliases: ALIASES[d.key] } : {}
  if (d.kind === 'enum' && CODED.has(d.key)) return { input: f.string({ maxLength: 120 }), labels, ...aliases }
  if (d.kind === 'enum') {
    const { values, names } = enumValues(d)
    return { input: f.enum(values as [string, ...string[]]), labels, values: names, ...aliases }
  }
  // Child allowances are a number or a word for none (`keine`); read in derive.
  if (d.key === 'childAllowances') return { input: f.string({ maxLength: 20 }), labels, ...aliases }
  const input = d.kind === 'date' ? f.date() : d.kind === 'number' ? f.number({ ...(d.min !== undefined ? { min: d.min } : {}), ...(d.max !== undefined ? { max: d.max } : {}) }) : d.kind === 'boolean' ? f.boolean() : f.string({ maxLength: d.maxLength ?? 120 })
  return { input, labels, ...aliases }
}

/** The value of an enum a cell names: the value, one of its names or spellings, or the key before ` - ` (`ev - Evangelische Kirchensteuer`). */
function enumOf(d: FieldDef, text: string): string | null {
  const { values, names } = enumValues(d)
  const n = normalizeName(text)
  const named = values.find((v) => normalizeName(v) === n || Object.values(names[v] ?? {}).some((w) => normalizeName(w) === n))
  if (named) return named
  const lead = /^\s*([A-Za-z0-9]{1,4})\s+-\s/.exec(text)?.[1]?.toLowerCase()
  return lead && values.includes(lead) ? lead : null
}

/**
 * The values of a row as the country keeps them, where a spreadsheet writes them otherwise: tax class `G` is a
 * flat-rate tax without a class; `keine` child allowances are none; a key with its meaning after it (`109 Minijob`,
 * `ev - Evangelische Kirchensteuer`) is its key; the contribution group's four digits from four columns are one key;
 * without a category, the first one the country suggests the person group for (101 → regular, 109 → mini job); a
 * health insurer named without the kind of insurance is a statutory one, `privat` a private one.
 */
export function derive(pack: Pick<PayrollPack, 'fields' | 'categories' | 'suggest'>, given: Readonly<Values>): Values {
  const v: Values = { ...given }
  const defs = AREAS.flatMap((a) => pack.fields[a])
  const def = (key: string) => defs.find((d) => d.key === key)
  if (v.taxClass === FLAT) {
    delete v.taxClass
    v.flatTax ??= true
  }
  for (const key of CODED) {
    const d = def(key)
    if (typeof v[key] === 'string' && d?.kind === 'enum') v[key] = enumOf(d, v[key] as string) ?? v[key]
  }
  if (CONTRIBUTION_PARTS.some((k) => v[k] !== undefined)) {
    // A part without its digit stays as written, so the key fails the check and says so.
    const digit = (x: unknown) => (typeof x === 'number' ? String(x) : typeof x === 'string' ? (/^\s*(\d)(?!\d)/.exec(x)?.[1] ?? x.trim()) : '')
    if (v.contributionGroup === undefined) v.contributionGroup = CONTRIBUTION_PARTS.map((k) => digit(v[k])).join('')
    for (const k of CONTRIBUTION_PARTS) delete v[k]
  }
  if (typeof v.childAllowances === 'string') {
    const text = v.childAllowances
    v.childAllowances = NONE.has(normalizeName(text)) ? 0 : (parseNumber(text, ',') ?? text)
  }
  for (const d of defs) {
    const text = v[d.key]
    if (d.check !== 'digits' || typeof text !== 'string') continue
    const lead = new RegExp(`^\\s*(\\d{${d.digits ?? 1}})(?!\\d)`).exec(text)
    if (lead) v[d.key] = lead[1]
  }
  if ((v.category === undefined || v.category === null) && typeof v.personGroup === 'string' && def('category')) {
    const category = pack.categories.find((c) => pack.suggest({ category: c.key, insurance: {} }).personGroup === v.personGroup)
    if (category) v.category = category.key
  }
  const kinds = def('insuranceKind')?.values ?? []
  // "privat" in the insurer column names no insurer: the person is insured privately.
  if (typeof v.insurerName === 'string' && v.insuranceKind === undefined && kinds.includes('private') && /^(privat|private|pkv)\b/i.test(v.insurerName.trim())) {
    delete v.insurerName
    v.insuranceKind = 'private'
  }
  if (v.insurerName && v.insuranceKind === undefined && kinds.includes('statutory')) v.insuranceKind = 'statutory'
  return v
}

/** The employment a person cell names: a personnel number or a work email (their running employment). */
const findEmployment: Lookup['find'] = async (values, ctx) => {
  const out = new Map<string, string>()
  const formats = reader(ctx)
  for (const v of values) {
    if (v.includes('@')) {
      const people = (await quietly(() => formats.list('employee@1', { where: { workEmail: v.trim() }, limit: 5 }), { items: [] })).items
      for (const p of people) {
        const jobs = (await quietly(() => formats.list('employment@1', { where: { employee: p.ref }, limit: 20 }), { items: [] })).items.map(employmentOf)
        const running = jobs.find((j) => !j.exitDate) ?? jobs[jobs.length - 1]
        if (running) out.set(v, running.ref)
      }
    } else {
      const [job] = (await quietly(() => formats.list('employment@1', { where: { personnelNumber: v.trim() }, limit: 1 }), { items: [] })).items
      if (job) out.set(v, job.ref)
    }
  }
  return out
}

/**
 * The employment of a row whose person cell is empty, as a spreadsheet kept by hand has for someone not numbered
 * yet: the one person in HR Core with its first and last name, their running employment.
 */
async function byName(ctx: Ctx, values: Readonly<Record<string, unknown>>): Promise<string | undefined> {
  const first = typeof values.firstName === 'string' ? values.firstName.trim() : ''
  const last = typeof values.lastName === 'string' ? values.lastName.trim() : ''
  if (!first || !last) return undefined
  const formats = reader(ctx)
  const people = (await quietly(() => formats.list('employee@1', { where: { firstName: first, lastName: last }, limit: 2 }), { items: [] })).items
  if (people.length !== 1) return undefined
  const jobs = (await quietly(() => formats.list('employment@1', { where: { employee: people[0]!.ref }, limit: 20 }), { items: [] })).items.map(employmentOf)
  return (jobs.find((j) => !j.exitDate) ?? jobs[jobs.length - 1])?.ref
}

const ROW_ONLY = new Set(['person', 'validFrom', 'firstName', 'lastName', ...CONTRIBUTION_PARTS])

/** The row's values sorted into the areas of its country; a field the country does not keep refuses the row. */
async function prepare(ctx: Ctx, found: string | undefined, given: Readonly<Record<string, unknown>>) {
  const employment = found ?? (await byName(ctx, given))
  if (!employment) throw invalid('No employment for this person in HR Core')
  const s = await subjectOf(ctx, employment)
  const values = derive(s.pack, given)
  if (!(await canPayroll(ctx, s.entity.ref))) throw forbidden('Only payroll of this legal entity imports its master data')
  const validFrom = typeof values.validFrom === 'string' ? values.validFrom : await todayOfEmployment(ctx, s.employment)
  const byArea = new Map<Area, Values>()
  const issues: string[] = []
  for (const [key, v] of Object.entries(values)) {
    if (ROW_ONLY.has(key)) continue
    const area = AREAS.find((a) => s.pack.fields[a].some((d) => d.key === key))
    if (!area) {
      issues.push(`${key}: not kept for ${s.entity.country ?? 'this legal entity'}`)
      continue
    }
    byArea.set(area, { ...(byArea.get(area) ?? {}), [key]: v })
  }
  for (const [area, v] of byArea) {
    const checked = checkValues(s.pack.fields[area], v)
    issues.push(...checked.issues)
    byArea.set(area, checked.values)
  }
  if (issues.length) throw invalid('Some values are not valid here', issues)
  return { s, validFrom, byArea }
}

/** What the check of a row read, for its write right after it in the same step (the run checks every row again first). */
type Checked = Awaited<ReturnType<typeof prepare>> & { rows: Rec<'records'>[] }
const checkedRows = new WeakMap<ImportRow, Checked>()

async function checked(ctx: Ctx, row: ImportRow): Promise<Checked> {
  const known = checkedRows.get(row)
  if (known) return known
  const prepared = await prepare(ctx, row.refs.person, row.values)
  return { ...prepared, rows: await rowsOf(ctx, prepared.s.employment.ref) }
}

export const masterData: Target = {
  labels: L('importMasterData'),
  fields: async () => {
    const out: Record<string, ImportField> = {
      person: {
        input: f.string({ maxLength: 320 }),
        labels: L('importPerson'),
        aliases: ['Employee', 'Email', 'Personnel number', 'Mitarbeiter', 'Personalnummer', 'DATEV Personalnummer', 'Personalnr', 'Personalnr.', 'Pers.-Nr.', 'Pers.Nr.', 'Mitarbeiter-ID', 'Mitarbeiternummer', 'Employee ID', 'Employee number', 'Pracownik', 'Numer ewidencyjny'],
        lookup: 'person',
      },
      firstName: { input: f.string({ maxLength: 100 }), labels: L('importFirstName'), hints: L('importNameHint'), aliases: ['Vorname', 'Vorname (bürgerlich)', 'First name', 'Imię', 'Fornavn'] },
      lastName: { input: f.string({ maxLength: 100 }), labels: L('importLastName'), hints: L('importNameHint'), aliases: ['Nachname', 'Nachname (bürgerlich)', 'Last name', 'Nazwisko', 'Etternavn'] },
      validFrom: { input: f.date(), labels: L('validFrom'), aliases: ['Gültig ab', 'Valid from', 'Od'] },
    }
    for (const [key, d] of allFields()) out[key] = fieldOf(d)
    for (const k of CONTRIBUTION_PARTS) out[k] = { input: f.string({ maxLength: 120 }), labels: L(PART_LABELS[k]), hints: L('importContributionPartHint') }
    return out
  },
  lookups: { person: { labels: L('importPerson'), find: findEmployment } },
  needs: [['person']],
  key: (v, texts) => texts.person ?? (typeof v.firstName === 'string' && typeof v.lastName === 'string' ? `${v.firstName} ${v.lastName}`.toLowerCase() : null),
  allowed: async (ctx) => requireAnyPayroll(ctx),
  check: async (row, ctx) => {
    checkedRows.delete(row)
    const c = await checked(ctx, row)
    if (!row.dryRun) checkedRows.set(row, c)
    // A people list of every attribute has rows without payroll data (external people): nothing to bring over.
    if (!c.byArea.size) return 'skip'
    // A row dated on a new day is a new record (undone with the run); the same day again replaces its row.
    const exists = [...c.byArea.keys()].some((area) => c.rows.some((r) => r.area === area && r.validFrom === c.validFrom))
    return exists ? (row.existing === 'skip' ? 'skip' : 'update') : 'create'
  },
  write: async (row, ctx) => {
    const { s, validFrom, byArea, rows } = await checked(ctx, row)
    checkedRows.delete(row)
    if (!byArea.size) return { status: 'skipped', message: await say(ctx, row, 'importNothing') }
    const existed = [...byArea.keys()].some((area) => rows.some((r) => r.area === area && r.validFrom === validFrom))
    if (existed && row.existing === 'skip') return { status: 'skipped', message: 'Already in HR Payroll data' }
    // The rows and the team are read once for every area (records keep a file, so no atomic write).
    const team = (await scopeOf(ctx, s.entity.ref)).team
    const records = []
    for (const [area, values] of byArea) {
      const { data, same } = areaRecord(s, rows, area, validFrom, values, { source: 'import', note: 'Import at go-live' }, team)
      const made = same ? await ctx.db.collection('records').update(same.id, data, { expectedVersion: same.version }) : await ctx.db.collection('records').insert(data)
      records.push({ collection: 'records', id: made.id, version: made.version })
    }
    return { status: existed ? 'updated' : 'created', records }
  },
  reverse: async (records, ctx) => {
    for (const r of records) if (r.collection === 'records') await ctx.db.collection('records').delete(r.id)
  },
}

export const payrollImport = defineImport(app, { targets: { masterData } })
