import { f } from '@openbase/app-sdk'
import { defineImport, type ImportLookup, type ImportTarget } from '@openbase/app-sdk/import'
import app from '../openbase.app'
import { employmentOf, quietly } from '../shared/hr'
import { strings, type Key } from '../shared/strings'
import { AREAS, checkValues, type Area, type FieldDef, type Values } from '../rules/fields'
import { neutralPack } from '../rules/neutral'
import { PACKS } from '../rules/registry'
import { rowsOf, subjectOf, writeArea } from './master'
import { canPayroll, forbidden, invalid, reader, requireAnyPayroll, type Collections, type Ctx } from './model'
import { todayOfEmployment } from './zones'

type Target = ImportTarget<Collections>
type Lookup = ImportLookup<Collections>

const L = (key: Key) => strings.byLanguage(key)

/** Column names other tools export (DATEV, Personio, Polish payroll programs), so the mapping finds them. */
const ALIASES: Record<string, readonly string[]> = {
  taxId: ['Steuer-ID', 'Steueridentifikationsnummer', 'Identifikationsnummer', 'Tax ID'],
  employer: ['Haupt-/Nebenarbeitgeber', 'Hauptarbeitgeber'],
  taxClass: ['Steuerklasse', 'Tax class'],
  childAllowances: ['Kinderfreibeträge', 'Kinderfreibetrag'],
  confession: ['Konfession', 'Religion'],
  svNumber: ['Sozialversicherungsnummer', 'SV-Nummer', 'Rentenversicherungsnummer', 'Social security number'],
  insuranceKind: ['Krankenversicherung', 'Art der Krankenversicherung', 'Health insurance type'],
  insurerName: ['Krankenkasse', 'Health insurer'],
  insurerNumber: ['Betriebsnummer der Krankenkasse'],
  personGroup: ['Personengruppe', 'Personengruppenschlüssel'],
  contributionGroup: ['Beitragsgruppe', 'Beitragsgruppenschlüssel'],
  activityKey: ['Tätigkeitsschlüssel'],
  iban: ['IBAN', 'Bank account'],
  bic: ['BIC', 'SWIFT'],
  holder: ['Kontoinhaber', 'Account holder', 'Właściciel rachunku'],
  category: ['Beschäftigungsart', 'Employment type', 'Personio employment type'],
  maritalStatus: ['Familienstand', 'Marital status'],
  taxOffice: ['Urząd skarbowy', 'Kod urzędu skarbowego', 'Tax office'],
  zusTitle: ['Kod tytułu ubezpieczenia', 'Tytuł ubezpieczenia', 'ZUS title code'],
  pit2: ['PIT-2'],
  ppk: ['PPK', 'Uczestnik PPK'],
}

/** Every simple field of every country, once: lists (children, family members, establishments) are entered on screen. */
function allFields(): Map<string, FieldDef> {
  const out = new Map<string, FieldDef>()
  for (const pack of [...Object.values(PACKS), neutralPack])
    for (const area of AREAS)
      for (const d of pack.fields[area]) if (!['children', 'members', 'establishments'].includes(d.kind) && !out.has(d.key)) out.set(d.key, d)
  return out
}

const inputOf = (d: FieldDef) =>
  d.kind === 'date' ? f.date() : d.kind === 'number' ? f.number({ ...(d.min !== undefined ? { min: d.min } : {}), ...(d.max !== undefined ? { max: d.max } : {}) }) : d.kind === 'boolean' ? f.boolean() : f.string({ maxLength: d.maxLength ?? 120 })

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

/** The row's values sorted into the areas of its country; a field the country does not keep refuses the row. */
async function prepare(ctx: Ctx, employment: string | undefined, values: Readonly<Record<string, unknown>>) {
  if (!employment) throw invalid('No employment for this person in HR Core')
  const s = await subjectOf(ctx, employment)
  if (!(await canPayroll(ctx, s.entity.ref))) throw forbidden('Only payroll of this legal entity imports its master data')
  const validFrom = typeof values.validFrom === 'string' ? values.validFrom : await todayOfEmployment(ctx, s.employment)
  const byArea = new Map<Area, Values>()
  const issues: string[] = []
  for (const [key, v] of Object.entries(values)) {
    if (key === 'person' || key === 'validFrom') continue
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
  if (!byArea.size) throw invalid('Nothing to import in this row')
  return { s, validFrom, byArea }
}

const masterData: Target = {
  labels: L('importMasterData'),
  fields: async () => {
    const out: Record<string, { input: ReturnType<typeof inputOf>; labels: ReturnType<typeof L>; aliases?: readonly string[]; lookup?: string }> = {
      person: { input: f.string({ maxLength: 320 }), labels: L('importPerson'), aliases: ['Employee', 'Email', 'Personnel number', 'Mitarbeiter', 'Personalnummer', 'Pracownik', 'Numer ewidencyjny'], lookup: 'person' },
      validFrom: { input: f.date(), labels: L('validFrom'), aliases: ['Gültig ab', 'Valid from', 'Od'] },
    }
    for (const [key, d] of allFields()) out[key] = { input: inputOf(d), labels: L(`field_${key}` as Key), ...(ALIASES[key] ? { aliases: ALIASES[key] } : {}) }
    return out
  },
  lookups: { person: { labels: L('importPerson'), find: findEmployment } },
  needs: [['person']],
  key: (_v, texts) => texts.person ?? null,
  allowed: async (ctx) => requireAnyPayroll(ctx),
  check: async (row, ctx) => {
    const { s, validFrom, byArea } = await prepare(ctx, row.refs.person, row.values)
    const rows = await rowsOf(ctx, s.employment.ref)
    // A row dated on a new day is a new record (undone with the run); the same day again replaces its row.
    const exists = [...byArea.keys()].some((area) => rows.some((r) => r.area === area && r.validFrom === validFrom))
    return exists ? (row.existing === 'skip' ? 'skip' : 'update') : 'create'
  },
  write: async (row, ctx) => {
    const { s, validFrom, byArea } = await prepare(ctx, row.refs.person, row.values)
    const before = await rowsOf(ctx, s.employment.ref)
    const existed = [...byArea.keys()].some((area) => before.some((r) => r.area === area && r.validFrom === validFrom))
    if (existed && row.existing === 'skip') return { status: 'skipped', message: 'Already in HR Payroll data' }
    const records = []
    for (const [area, values] of byArea) {
      const made = await writeArea(ctx, s, area, validFrom, values, { source: 'import', note: 'Import at go-live' })
      records.push({ collection: 'records', id: made.id, version: made.version })
    }
    return { status: existed ? 'updated' : 'created', records }
  },
  reverse: async (records, ctx) => {
    for (const r of records) if (r.collection === 'records') await ctx.db.collection('records').delete(r.id)
  },
}

export const payrollImport = defineImport(app, { targets: { masterData } })
