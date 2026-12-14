import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { coerceCell, formatFor, proposeMapping, readXlsx, unusedColumns, type ImportField } from '@openbase/app-sdk/import'
import { addressOf, personFields, personalOf } from '../server/import'
import { countryCodeOf } from '../shared/country-names'
import { PERSONIO_EMPLOYMENT_TYPES, folded } from '../shared/personio'
import type { Rec } from '../server/model'
import { hr, settle } from './helpers'

type Run = {
  id: string
  state: string
  columns: string[]
  mapping: Record<string, number>
  counts: Record<string, number>
  missing: { lookup: string; field: string; value: string }[]
  rows: { line: number; status: string; reason: string | null; issues: string[] }[]
}

/** The synthetic export in the real export's columns (tests/fixtures/personio-export/README.md): made up, no real person. */
const FILE = 'personio-people.xlsx'
const fixture = () => new Uint8Array(readFileSync(new URL(`./fixtures/personio-export/${FILE}`, import.meta.url)))
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const MAIL = '@beispiel-software.test'
/** The header row of the real export, column by column (the fixture's generator copies it). */
const HEADERS = readXlsx(fixture()).headers

const fields: Record<string, ImportField> = personFields
const read = (key: string, text: string) => coerceCell(text, fields[key]!, formatFor('de'))
const col = (name: string) => HEADERS.indexOf(name)

async function dryRun(): Promise<Run> {
  const file = await hr.files.upload(new Blob([fixture()], { type: XLSX }), { collection: 'importRuns', field: 'source', name: FILE })
  const run = await hr.action<Run>('importStart', { target: 'people', file })
  await hr.action('importCheck', { run: run.id })
  await settle()
  return hr.action<Run>('importStatus', { run: run.id, limit: 100 })
}

async function personBy(name: string): Promise<{ person: Rec<'employees'>; job: Rec<'employments'>; details: Rec<'personalDetails'> | undefined }> {
  const [person] = await hr.collection('employees').list({ where: { workEmail: `${name}${MAIL}` }, limit: 1 })
  const [job] = await hr.collection('employments').list({ where: { employee: person!.id }, limit: 5 })
  const [details] = await hr.collection('personalDetails').list({ where: { employee: person!.id }, limit: 1 })
  return { person: person!, job: job!, details }
}

describe('Personio migration: the columns of a real export', () => {
  it('[S312] proposes each column HR Core keeps from the real header row, the DATEV number as personnel number, and leaves the rest out', () => {
    expect(HEADERS).toHaveLength(208)
    const mapping = proposeMapping(HEADERS, fields)
    expect(mapping).toEqual({
      displayName: col('Name (bevorzugt)'), firstName: col('Vorname (bürgerlich)'), lastName: col('Nachname (bürgerlich)'), workEmail: col('E-Mail'),
      personnelNumber: col('DATEV Personalnummer'), status: col('Status'), employmentType: col('Anstellungsart'), relationship: col('Beschäftigungsart'),
      location: col('Standort'), team: col('Abteilung'), jobTitle: col('Position'), manager: col('Führungskraft'), costCenter: col('Kostenstelle'),
      startDate: col('Anstelldatum'), seniorityDate: col('Ersteintrittsdatum'), probationEndDate: col('Enddatum der Probezeit'), contractEndDate: col('Vertragsende'),
      exitDate: col('Austrittsdatum (aktueller Beschäftigungszeitraum)'), weeklyHours: col('Wochenstunden'), salary: col('Fixgehalt'), hourlyPay: col('Stundenlohn'),
      gender: col('Geschlecht'), dateOfBirth: col('Geburtsdatum'), birthName: col('Geburtsname'), namePrefix: col('Vorsatzwort'), nameSuffix: col('Namenszusatz'),
      birthPlace: col('Geburtsort'), birthCountry: col('Geburtsland'), nationality: col('Nationalität'),
      privateAddress: col('Straße'), privateHouseNumber: col('Hausnummer'), privatePostalCode: col('Postleitzahl'), privateCity: col('Ort'), privateCountry: col('Land (Adresse)'),
    })
    // The start comes before the current period's entry in this export; Personio's own id, the team beside the department and the pay figures per FTE stay out.
    expect(col('Anstelldatum')).toBeLessThan(col('Eintrittsdatum (aktueller Beschäftigungszeitraum)'))
    expect(unusedColumns(HEADERS, mapping)).toEqual(expect.arrayContaining(['ID', 'Team', 'Eintrittsdatum (aktueller Beschäftigungszeitraum)', 'Monatsgehalt (FTE)', 'Vollzeitstunden', 'Stellenbezeichnung', 'Austrittsdatum', 'MacBook']))
  })

  it('[S312] reads Personio’s values: Festanstellung, Werkstudenten, Intern and Extern, country names, street and house number apart', () => {
    expect(read('relationship', 'Festanstellung')).toEqual({ value: 'employee' })
    expect(read('relationship', 'Werkstudenten')).toEqual({ value: 'working-student' })
    expect(read('gender', 'Männlich')).toEqual({ value: 'male' })
    expect(PERSONIO_EMPLOYMENT_TYPES[folded('Intern')]).toBe('employee')
    expect(PERSONIO_EMPLOYMENT_TYPES[folded('Extern')]).toBe('contractor')
    expect(countryCodeOf('Deutschland')).toBe('DE')
    expect(countryCodeOf('Polen')).toBe('PL')
    expect(countryCodeOf('Poland')).toBe('PL')
    expect(countryCodeOf('Norge')).toBe('NO')
    expect(countryCodeOf('pl')).toBe('PL')
    expect(countryCodeOf('Atlantis')).toBeNull()
    expect(addressOf({ privateAddress: 'Lindenallee', privateHouseNumber: '12', privatePostalCode: '10115', privateCity: 'Berlin', privateCountry: 'Deutschland' }, 'DE')).toEqual({ privateAddress: 'Lindenallee 12', privatePostalCode: '10115', privateCity: 'Berlin', privateCountry: 'DE' })
    // A street that already ends with its number is left as it is.
    expect(addressOf({ privateAddress: 'Am Markt 3a', privateHouseNumber: '3a' }, 'DE')).toEqual({ privateAddress: 'Am Markt 3a' })
    expect(personalOf({ nationality: 'Polen', birthCountry: 'Deutschland', birthPlace: ' Hamburg ' })).toEqual({ nationality: 'PL', birthCountry: 'DE', birthPlace: 'Hamburg' })
  })
})

describe('Personio migration: eight people in the real export’s columns', () => {
  let checked: Run
  let done: Run
  beforeAll(async () => {
    await hr.action('saveLegalEntity', { name: 'Beispiel Software GmbH', country: 'DE', currency: 'EUR' })
    checked = await dryRun()
    await hr.action('importRun', { run: checked.id, create: checked.missing.map((m) => `${m.lookup}:${m.value}`) })
    await settle()
    done = await hr.action<Run>('importStatus', { run: checked.id, limit: 100 })
  }, 120_000)

  it('[S312] the dry run maps on its own and passes every row; the run brings all eight, departments and locations ticked', () => {
    expect(checked.state).toBe('checked')
    expect(checked.rows.filter((r) => r.status === 'failed')).toEqual([])
    expect(checked.counts).toMatchObject({ create: 8 })
    expect(checked.missing.filter((m) => m.lookup === 'team').map((m) => m.value).sort()).toEqual(['Entwicklung', 'Geschäftsleitung', 'Kundenservice', 'Studierende', 'Vertrieb'])
    expect(done.state).toBe('done')
    expect(done.rows.filter((r) => r.status === 'failed')).toEqual([])
    expect(done.counts).toMatchObject({ created: 8 })
  })

  it('[S312] the DATEV number, the start, probation, seniority, pay and hours; supervisors by name; externals as contractors', async () => {
    const henrike = await personBy('henrike.vogel')
    expect(henrike.person).toMatchObject({ firstName: 'Henrike', lastName: 'Vogel' })
    expect(henrike.job).toMatchObject({ personnelNumber: '101', startDate: '2019-04-01', relationship: 'employee' })
    const malte = await personBy('malte.brandt')
    expect(malte.job).toMatchObject({ personnelNumber: '102', startDate: '2022-02-01', seniorityDate: '2020-06-01', probationEndDate: '2022-07-31', manager: henrike.person.id })
    const [pay] = await hr.collection('payEntries').list({ where: { employment: malte.job.id }, limit: 5 })
    expect(pay).toMatchObject({ amount: { amount: '5200.00', currency: 'EUR' }, interval: 'month' })
    // Only the start date of the export, no current period's entry: the start is still there.
    const jakob = await personBy('jakob.lindner')
    expect(jakob.job).toMatchObject({ startDate: '2021-01-01', personnelNumber: '104' })
    // A working student on an hourly wage the export does not give: hours, no pay; the supervisor's row comes later.
    const tim = await personBy('tim.albers')
    expect(tim.job).toMatchObject({ relationship: 'working-student', manager: jakob.person.id })
    expect(await hr.collection('payEntries').list({ where: { employment: tim.job.id }, limit: 5 })).toEqual([])
    const [time] = await hr.collection('workingTimes').list({ where: { employment: tim.job.id }, limit: 5 })
    expect(time).toMatchObject({ weeklyHours: 20 })
    const piotr = await personBy('piotr.zielinski')
    expect(piotr.job).toMatchObject({ relationship: 'contractor', manager: jakob.person.id })
    expect(piotr.job.personnelNumber ?? null).toBeNull()
  })

  it('[S312] the private address from street and house number, countries by name as codes, birth and nationality', async () => {
    const henrike = await personBy('henrike.vogel')
    expect(henrike.details).toMatchObject({ gender: 'female', dateOfBirth: '1980-05-12', privateAddress: 'Lindenallee 12', privatePostalCode: '10115', privateCity: 'Berlin', privateCountry: 'DE', nationality: 'DE', birthPlace: 'Hamburg', birthCountry: 'DE' })
    const agnieszka = await personBy('agnieszka.nowak')
    expect(agnieszka.details).toMatchObject({ privateAddress: 'ulica Długa 5', privatePostalCode: '31-147', privateCountry: 'PL', nationality: 'PL' })
  })
})
