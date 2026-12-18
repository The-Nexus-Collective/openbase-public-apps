import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { coerceCell, formatFor, proposeMapping, readXlsx, type ImportField } from '@openbase/app-sdk/import'
import { derive, masterData } from '../server/import'
import { dePack } from '../rules/de/pack'
import { validDeSvNumber, validDeTaxId, validIban } from '../rules/fields'
import { entities, hr, settle } from './helpers'

type Run = { id: string; state: string; mapping: Record<string, number>; counts: Record<string, number>; rows: { line: number; status: string; reason: string | null }[] }

/** The synthetic spreadsheet (tests/fixtures/stammdaten/README.md): made up, no real person. */
const FILE = 'stammdaten.xlsx'
const bytes = () => new Uint8Array(readFileSync(new URL(`./fixtures/stammdaten/${FILE}`, import.meta.url)))
const sheet = readXlsx(bytes())
const col = (name: string) => sheet.headers.indexOf(name)

let fields: Record<string, ImportField>
const de = formatFor('de')
const read = (key: string, text: string) => coerceCell(text, fields[key]!, de)

beforeAll(async () => {
  fields = (await (masterData.fields as () => Promise<Record<string, ImportField>>)()) as Record<string, ImportField>
})

describe('payroll master data kept in a spreadsheet: the spellings it reads', () => {
  it('[S111] the fixture is made up with valid check digits', () => {
    expect(sheet.rows).toHaveLength(18)
    for (const r of sheet.rows) {
      expect(validDeTaxId(r[col('Steuer-ID')]!)).toBe(true)
      expect(validDeSvNumber(r[col('SV-Nummer')]!)).toBe(true)
      expect(validIban(r[col('IBAN')]!)).toBe(true)
    }
  })

  it('[S111] proposes the person, tax, insurance and bank columns and leaves the rest out', () => {
    const mapping = proposeMapping(sheet.headers, fields)
    expect(mapping).toEqual({
      person: col('Pers.-Nr.'), firstName: col('Vorname'), lastName: col('Nachname'), birthDate: col('Geburtsdatum'), category: col('Beschäftigungsart'), personGroup: col('Personengruppe'),
      taxId: col('Steuer-ID'), taxClass: col('Steuerklasse'), childAllowances: col('Kinderfreibeträge'), confession: col('Konfession'),
      svNumber: col('SV-Nummer'), insurerName: col('Krankenkasse'), iban: col('IBAN'), bic: col('BIC'),
    })
    expect(proposeMapping(['Personalnr', 'Pers.Nr.'], fields)).toEqual({ person: 0 })
  })

  it('[S111] reads keine, the flat-rate tax class G, Roman tax classes and the employment form as the category', () => {
    // The confession is read as text and resolved by derive, which also takes Personio's `ev - Evangelische Kirchensteuer`.
    expect(derive(dePack, { confession: 'keine' })).toEqual({ confession: 'none' })
    expect(derive(dePack, { confession: 'ev' })).toEqual({ confession: 'ev' })
    expect(derive(dePack, { confession: 'römisch-katholisch' })).toEqual({ confession: 'rk' })
    expect(read('taxClass', 'G')).toEqual({ value: 'flat' })
    expect(read('taxClass', 'IV')).toEqual({ value: '4' })
    expect(read('taxClass', '1')).toEqual({ value: '1' })
    expect(read('category', 'Minijob')).toEqual({ value: 'de.mini-job' })
    expect(read('category', 'Teilzeit')).toEqual({ value: 'de.regular' })
    expect(read('category', 'Geschäftsführer')).toEqual({ value: 'de.regular' })
    expect(read('childAllowances', 'keine')).toEqual({ value: 'keine' })
  })

  it('[S111] derives what the country keeps: no tax class but a flat tax, zero allowances, the group’s digits, the category and the insurance', () => {
    expect(derive(dePack, { taxClass: 'flat', childAllowances: 'keine', personGroup: '109 Minijob (lt. Fragebogen)', insurerName: 'AOK PLUS' })).toEqual({
      flatTax: true, childAllowances: 0, personGroup: '109', category: 'de.mini-job', insurerName: 'AOK PLUS', insuranceKind: 'statutory',
    })
    expect(derive(dePack, { childAllowances: '1,0', personGroup: '101 SV-pflichtig' })).toEqual({ childAllowances: 1, personGroup: '101', category: 'de.regular' })
    expect(derive(dePack, { childAllowances: '0.5', personGroup: '999 Gesellschafter-GF (SV-frei)', category: 'de.regular', insurerName: 'privat' })).toEqual({ childAllowances: 0.5, personGroup: '999', category: 'de.regular', insuranceKind: 'private' })
    expect(derive(dePack, { contributionGroup: '1111 (KV/RV/AV/PV)', insurerName: 'TK', insuranceKind: 'private' })).toEqual({ contributionGroup: '1111', insurerName: 'TK', insuranceKind: 'private' })
    // A value that is no number stays as written, so the check names it.
    expect(derive(dePack, { childAllowances: 'zwei' })).toEqual({ childAllowances: 'zwei' })
  })
})

describe('payroll master data kept in a spreadsheet: 18 people of a practice', () => {
  let checked: Run
  let done: Run
  let jobs: Map<string, string>
  beforeAll(async () => {
    const { de: gmbh } = await entities()
    await fakeHolder('working-time@1', { records: [] })
    // HR Core after its import of the same file: everyone numbered but the last, who is found by name and date of birth.
    const rows = sheet.rows.map((r) => ({ number: r[col('Pers.-Nr.')]!, first: r[col('Vorname')]!, last: r[col('Nachname')]!, start: r[col('Eintritt')]! }))
    const employees = rows.map((r) => ({ id: crypto.randomUUID(), firstName: r.first, lastName: r.last }))
    const refs = (await fakeHolder('employee@1', { records: employees })).refs
    const employments = rows.map((r, i) => ({ id: crypto.randomUUID(), employee: refs[i]!, legalEntity: gmbh, startDate: /^\d{4}-/.test(r.start) ? r.start : '2019-03-01', relationship: 'employee', ...(r.number ? { personnelNumber: r.number } : {}) }))
    // HR Core's identify: everyone by number, the one without by first name, last name and date of birth (line 2 is the first row).
    const items = rows.map((r, i) => ({ key: r.number || `line:${i + 2}`, found: 'one', employment: employments[i]!.id }))
    const jobRefs = (await fakeHolder('employment@1', { records: employments, answers: { identify: { result: { items, birthDates: true } } } })).refs
    jobs = new Map(rows.map((r, i) => [`${r.first} ${r.last}`, jobRefs[i]!]))
    const run = await hr.action<Run>('importStart', { target: 'masterData', file: await hr.files.upload(new Blob([bytes()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), { collection: 'importRuns', field: 'source', name: FILE }) })
    await hr.action('importCheck', { run: run.id })
    await settle()
    checked = await hr.action<Run>('importStatus', { run: run.id, limit: 100 })
    await hr.action('importRun', { run: run.id, create: [] })
    await settle()
    done = await hr.action<Run>('importStatus', { run: run.id, limit: 100 })
  }, 60_000)

  const area = async (name: string, of: string) => (await hr.collection('records').list({ where: { employment: jobs.get(name)!, area: of }, limit: 5 }))[0]?.values

  it('[S111] the dry run passes every row without mapping by hand; the run writes all eighteen', () => {
    expect(checked.state).toBe('checked')
    expect(checked.rows.filter((r) => r.status === 'failed')).toEqual([])
    expect(checked.counts).toMatchObject({ create: 18 })
    expect(done.rows.filter((r) => r.status === 'failed')).toEqual([])
    expect(done.counts).toMatchObject({ created: 18 })
  })

  it('[S111] a mini job taxed at a flat rate, found by name and date of birth without a personnel number', async () => {
    expect(await area('Mia Hofmann', 'tax')).toMatchObject({ flatTax: true, confession: 'none' })
    expect(await area('Mia Hofmann', 'tax')).not.toHaveProperty('taxClass')
    expect(await area('Mia Hofmann', 'category')).toEqual({ category: 'de.mini-job' })
    expect(await area('Mia Hofmann', 'insurance')).toMatchObject({ personGroup: '109', insuranceKind: 'statutory', insurerName: 'AOK PLUS' })
    expect(await area('Sophie Klein', 'tax')).toMatchObject({ flatTax: true, childAllowances: 0 })
    expect(await area('Sophie Klein', 'insurance')).toMatchObject({ personGroup: '109' })
  })

  it('[S111] the managing director privately insured, tax class 4 with allowances, keine as no confession and no allowances', async () => {
    expect(await area('Tobias Hartmann', 'category')).toEqual({ category: 'de.regular' })
    expect(await area('Tobias Hartmann', 'insurance')).toMatchObject({ personGroup: '999', insuranceKind: 'private' })
    expect(await area('Tobias Hartmann', 'tax')).toMatchObject({ taxClass: '4', childAllowances: 1, confession: 'ev' })
    expect(await area('Sabine Krüger', 'tax')).toMatchObject({ taxClass: '1', childAllowances: 0, confession: 'none' })
    expect(await area('Marie Schulz', 'tax')).toMatchObject({ childAllowances: 0.5 })
    expect(await area('Sabine Krüger', 'bank')).toMatchObject({ bic: 'TESTDEFFXXX' })
  })
})
