import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { coerceCell, formatFor, proposeMapping, readXlsx, type ImportField } from '@openbase/app-sdk/import'
import { derive, masterData } from '../server/import'
import { dePack } from '../rules/de/pack'
import { validDeSvNumber, validDeTaxId, validIban } from '../rules/fields'
import { entities, hr, settle } from './helpers'

type Run = { id: string; state: string; mapping: Record<string, number>; counts: Record<string, number>; rows: { line: number; status: string; reason: string | null }[] }

/** The synthetic export in the real export's columns (tests/fixtures/personio-export/README.md): made up, no real person. */
const FILE = 'personio-people.xlsx'
const bytes = () => new Uint8Array(readFileSync(new URL(`./fixtures/personio-export/${FILE}`, import.meta.url)))
const sheet = readXlsx(bytes())
const col = (name: string) => sheet.headers.indexOf(name)
/** The second column of a header the export has twice. */
const second = (name: string) => sheet.headers.lastIndexOf(name)

let fields: Record<string, ImportField>
const read = (key: string, text: string) => coerceCell(text, fields[key]!, formatFor('de'))

beforeAll(async () => {
  fields = (await (masterData.fields as () => Promise<Record<string, ImportField>>)()) as Record<string, ImportField>
})

describe('Personio migration: payroll columns of a real export', () => {
  it('[S112] the fixture is made up with valid check digits', () => {
    expect(sheet.headers).toHaveLength(208)
    const numbered = sheet.rows.filter((r) => r[col('DATEV Personalnummer')])
    expect(numbered).toHaveLength(5)
    for (const r of numbered) {
      expect(validDeTaxId(r[col('Steueridentifikationsnummer')]!)).toBe(true)
      expect(validDeSvNumber(r[col('Sozialversicherungsnummer')]!)).toBe(true)
      expect(validIban(r[col('IBAN')]!)).toBe(true)
    }
  })

  it('[S112] proposes the tax, insurance and bank columns: the insurer’s name, its kind and the four contribution digits apart', () => {
    expect(proposeMapping(sheet.headers, fields)).toEqual({
      person: col('E-Mail'), firstName: col('Vorname (bürgerlich)'), lastName: col('Nachname (bürgerlich)'), birthDate: col('Geburtsdatum'), category: col('Beschäftigungsart'),
      taxId: col('Steueridentifikationsnummer'), taxClass: col('Lohnsteuerklasse'), employer: col('Haupt- oder Nebenarbeitgeber'),
      allowanceYear: col('Jährlicher Steuerfreibetrag'), allowanceMonth: col('Monatlicher Steuerfreibetrag'), factor: col('Faktor'),
      // TODO: the SDK proposes the first of two columns with the same name, here the empty one (docs/designs/hr-bundle/personio-migration.md, F15).
      childAllowances: col('Kinderfreibetrag'), confession: col('Steuerpflichtige Kirchenzugehörigkeit'), spouseConfession: col('Konfession Ehepartner'),
      svNumber: col('Sozialversicherungsnummer'), insurerName: col('Krankenversicherung'), insuranceKind: col('Art der Krankenversicherung'), personGroup: col('Personengruppenschlüssel'),
      contributionHealth: col('Beitragsgruppe Krankenversicherung'), contributionPension: col('Beitragsgruppe Rentenversicherung'),
      contributionUnemployment: col('Beitragsgruppe Arbeitslosenversicherung'), contributionCare: col('Beitragsgruppe Pflegeversicherung'),
      activityKey: col('Tätigkeitsschlüssel'), agencyWork: col('Arbeitnehmerüberlassung'), trainingStart: col('Ausbildungsbeginn'), trainingEnd: col('Ausbildungsende'),
      disabilityAuthority: col('Schwerbehindertenausweis: Ausstellende Behörde'), disabilityFile: col('Schwerbehindertenausweis: Ausweis-Nr./Aktenzeichen'),
      iban: col('IBAN'), bic: col('BIC'), holder: col('Abweichender Kontoinhaber'),
    })
    expect(col('Kinderfreibetrag')).toBeLessThan(second('Kinderfreibetrag'))
  })

  it('[S112] reads Personio’s values: Festanstellung and Werkstudenten, the kind of insurance, a key with its meaning, four contribution digits', () => {
    expect(read('category', 'Festanstellung')).toEqual({ value: 'de.regular' })
    expect(read('category', 'Werkstudenten')).toEqual({ value: 'de.working-student' })
    expect(read('insuranceKind', 'Gesetzlich krankenversichert')).toEqual({ value: 'statutory' })
    expect(read('insuranceKind', 'Privat krankenversichert')).toEqual({ value: 'private' })
    expect(read('employer', 'Hauptarbeitgeber')).toEqual({ value: 'main' })
    expect(derive(dePack, { confession: 'ev - Evangelische Kirchensteuer' })).toEqual({ confession: 'ev' })
    expect(derive(dePack, { confession: 'rk - Römisch-Katholische Kirchensteuer' })).toEqual({ confession: 'rk' })
    expect(derive(dePack, { confession: '(Nicht kirchensteuerpflichtig)' })).toEqual({ confession: 'none' })
    expect(derive(dePack, { confession: 'keine', spouseConfession: 'römisch-katholisch' })).toEqual({ confession: 'none', spouseConfession: 'rk' })
    // A value no confession has stays as written, so the check names it.
    expect(derive(dePack, { confession: 'xy - Unbekannt' })).toEqual({ confession: 'xy - Unbekannt' })
    expect(derive(dePack, { personGroup: '106 - Werkstudenten', contributionHealth: '0 - kein Beitrag (private KV oder frw. KV als Selbstzahler)', contributionPension: '1 - voller Beitrag', contributionUnemployment: '0 - kein Beitrag', contributionCare: '0 - kein Beitrag' })).toEqual({ personGroup: '106', contributionGroup: '0100', category: 'de.working-student' })
    // Three of four digits make no key: it fails the check.
    expect(derive(dePack, { contributionHealth: '1 - allgemeiner Beitrag', contributionPension: '1 - voller Beitrag', contributionCare: '1 - voller Beitrag' })).toEqual({ contributionGroup: '111' })
  })
})

describe('Personio migration: payroll data of eight people in the real export’s columns', () => {
  let checked: Run
  let done: Run
  let jobs: Map<string, string>
  beforeAll(async () => {
    const { de: gmbh } = await entities()
    await fakeHolder('working-time@1', { records: [] })
    // HR Core after its import of the same file: found by work email, numbered only where the export has a DATEV number.
    const rows = sheet.rows.map((r) => ({ email: r[col('E-Mail')]!, first: r[col('Vorname (bürgerlich)')]!, last: r[col('Nachname (bürgerlich)')]!, number: r[col('DATEV Personalnummer')], external: r[col('Anstellungsart')] === 'Extern' }))
    const employees = rows.map((r) => ({ id: crypto.randomUUID(), firstName: r.first, lastName: r.last, workEmail: r.email }))
    const refs = (await fakeHolder('employee@1', { records: employees })).refs
    const employments = rows.map((r, i) => ({ id: crypto.randomUUID(), employee: refs[i]!, legalEntity: gmbh, startDate: '2020-01-01', relationship: r.external ? 'contractor' : 'employee', ...(r.number ? { personnelNumber: r.number } : {}) }))
    const jobRefs = (await fakeHolder('employment@1', { records: employments })).refs
    jobs = new Map(rows.map((r, i) => [r.email.split('@')[0]!, jobRefs[i]!]))
    const run = await hr.action<Run>('importStart', { target: 'masterData', file: await hr.files.upload(new Blob([bytes()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), { collection: 'importRuns', field: 'source', name: FILE }) })
    // HR picks the second copy of the two columns the export has twice (F15).
    await hr.action('importCheck', { run: run.id, mapping: { ...run.mapping, childAllowances: second('Kinderfreibetrag'), confession: second('Steuerpflichtige Kirchenzugehörigkeit') } })
    await settle()
    checked = await hr.action<Run>('importStatus', { run: run.id, limit: 100 })
    await hr.action('importRun', { run: run.id, create: [] })
    await settle()
    done = await hr.action<Run>('importStatus', { run: run.id, limit: 100 })
  }, 60_000)

  const area = async (name: string, of: string) => (await hr.collection('records').list({ where: { employment: jobs.get(name)!, area: of }, limit: 5 }))[0]?.values

  it('[S112] the dry run passes every row; people without payroll data are skipped with the reason; the run writes the five', () => {
    expect(checked.state).toBe('checked')
    expect(checked.rows.filter((r) => r.status === 'failed')).toEqual([])
    expect(checked.counts).toMatchObject({ create: 5, skip: 3 })
    expect(done.rows.filter((r) => r.status === 'failed')).toEqual([])
    expect(done.counts).toMatchObject({ created: 5, skipped: 3 })
    expect(done.rows.filter((r) => r.status === 'skipped').map((r) => r.reason)).toEqual(['No payroll data in this row', 'No payroll data in this row', 'No payroll data in this row'])
  })

  it('[S112] tax class, allowances and confession from the second columns; the insurer by name; the contribution group from four digits', async () => {
    expect(await area('henrike.vogel', 'tax')).toMatchObject({ taxClass: '3', childAllowances: 1, confession: 'ev', employer: 'main' })
    expect(await area('henrike.vogel', 'insurance')).toMatchObject({ insuranceKind: 'statutory', insurerName: 'Techniker Krankenkasse', personGroup: '101', contributionGroup: '1111' })
    expect(await area('henrike.vogel', 'category')).toEqual({ category: 'de.regular' })
    expect(await area('malte.brandt', 'tax')).toMatchObject({ taxClass: '1', childAllowances: 0, confession: 'none' })
    expect(await area('jakob.lindner', 'tax')).toMatchObject({ taxClass: '4', childAllowances: 2, confession: 'rk' })
    expect(await area('tim.albers', 'category')).toEqual({ category: 'de.working-student' })
    expect(await area('tim.albers', 'insurance')).toMatchObject({ insuranceKind: 'private', personGroup: '106', contributionGroup: '0100' })
    expect(await area('tim.albers', 'bank')).toMatchObject({ bic: 'TESTDEFFXXX' })
  })
})
