import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { coerceCell, formatFor, proposeMapping, type ImportField } from '@openbase/app-sdk/import'
import { addressOf, personFields } from '../server/import'
import { statusOf } from '../shared/personio'
import { importMessage } from '../shared/import-messages'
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

/** The synthetic spreadsheet (tests/fixtures/stammdaten/README.md): made up, no real person. */
const FILE = 'stammdaten.xlsx'
const fixture = () => readFileSync(new URL(`./fixtures/stammdaten/${FILE}`, import.meta.url))
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

async function dryRun(): Promise<Run> {
  const file = await hr.files.upload(new Blob([new Uint8Array(fixture())], { type: XLSX }), { collection: 'importRuns', field: 'source', name: FILE })
  const run = await hr.action<Run>('importStart', { target: 'people', file })
  await hr.action('importCheck', { run: run.id })
  await settle()
  return hr.action<Run>('importStatus', { run: run.id, limit: 100 })
}

async function runIt(run: Run): Promise<Run> {
  await hr.action('importRun', { run: run.id, create: [] })
  await settle()
  return hr.action<Run>('importStatus', { run: run.id, limit: 100 })
}

const fields: Record<string, ImportField> = personFields
const de = formatFor('de')
const read = (key: string, text: string) => coerceCell(text, fields[key]!, de)

async function personNamed(first: string, last: string): Promise<{ person: Rec<'employees'>; job: Rec<'employments'> }> {
  const found = await hr.collection('employees').list({ where: { firstName: first, lastName: last }, limit: 5 })
  expect(found).toHaveLength(1)
  const [job] = await hr.collection('employments').list({ where: { employee: found[0]!.id }, limit: 5 })
  return { person: found[0]!, job: job! }
}

describe('master data kept in a spreadsheet: the spellings it reads', () => {
  it('[S310] proposes every column it keeps and leaves payroll, bank and benefit columns out', () => {
    const headers = ['Pers.-Nr.', 'Status', 'Anrede', 'Vorname', 'Nachname', 'Position', 'Beschäftigungsart', 'Personengruppe', 'Eintritt', 'Ersteintritt', 'Std./Woche', 'Brutto mtl. (€)', 'Straße', 'PLZ', 'Ort', 'Geburtsdatum', 'Steuer-ID', 'Steuerklasse', 'Kinderfreibeträge', 'Konfession', 'SV-Nummer', 'Krankenkasse', 'KV-Satz %', 'Bank', 'IBAN', 'BIC', 'EGYM Wellpass', 'bKV', 'bAV (AN/AG mtl.)', 'Jobticket', 'Sachbezug 50 €', 'Jobrad', 'Offene Punkte']
    expect(proposeMapping(headers, fields)).toEqual({
      personnelNumber: 0, status: 1, gender: 2, firstName: 3, lastName: 4, jobTitle: 5, relationship: 6, startDate: 8, seniorityDate: 9,
      weeklyHours: 10, salary: 11, privateAddress: 12, privatePostalCode: 13, privateCity: 14, dateOfBirth: 15,
    })
    expect(proposeMapping(['Strasse', 'Postleitzahl', 'Wohnort', 'Land'], fields)).toEqual({ privateAddress: 0, privatePostalCode: 1, privateCity: 2, privateCountry: 3 })
    expect(proposeMapping(['Street', 'Postal code', 'City', 'Country'], fields)).toEqual({ privateAddress: 0, privatePostalCode: 1, privateCity: 2, privateCountry: 3 })
  })

  it('[S310] reads the salutation as the gender, a mini job as an employee and a status with a note in brackets', () => {
    expect(read('gender', 'Herr')).toEqual({ value: 'male' })
    expect(read('gender', 'Frau')).toEqual({ value: 'female' })
    expect(read('relationship', 'Minijob')).toEqual({ value: 'employee' })
    expect(read('relationship', 'Teilzeit')).toEqual({ value: 'employee' })
    expect(read('relationship', 'Geschäftsführer')).toEqual({ value: 'managing-director' })
    expect(statusOf('Elternzeit (10/2026)')).toBe('leave')
    expect(statusOf('aktiv')).toBe('active')
    expect(statusOf('Mutterschutz')).toBe('leave')
    expect(statusOf('irgendwas (10/2026)')).toBeUndefined()
  })

  it('[S310] gives a German postal code back the zero a spreadsheet number lost, and keeps the country as its code', () => {
    expect(addressOf({ privateAddress: ' Prager Straße 200 ', privatePostalCode: '4299', privateCity: 'Leipzig' }, 'DE')).toEqual({ privateAddress: 'Prager Straße 200', privatePostalCode: '04299', privateCity: 'Leipzig' })
    expect(addressOf({ privatePostalCode: '1010', privateCountry: 'at' }, 'DE')).toEqual({ privatePostalCode: '1010', privateCountry: 'AT' })
    expect(addressOf({ privatePostalCode: '4299' }, 'PL')).toEqual({ privatePostalCode: '4299' })
  })

  it('[S310] says why a new person without email or number needs a name and birth date, in every language', () => {
    expect(importMessage('en', 'needsKey')).toMatch(/date of birth/)
    expect(importMessage('de', 'needsKey')).toMatch(/Geburtsdatum/)
    expect(importMessage('pl', 'needsKey')).toMatch(/daty urodzenia/)
    expect(importMessage('nb', 'needsKey')).toMatch(/fødselsdato/)
    expect(importMessage('de', 'countryCode', 'Deutschland')).toMatch(/Deutschland/)
  })
})

describe('master data kept in a spreadsheet: 18 people of a practice', () => {
  // The file is checked and run once for the tests below, then checked again.
  let checked: Run
  let done: Run
  let again: Run
  beforeAll(async () => {
    await hr.action('saveLegalEntity', { name: 'Physiotherapie am Auwald GmbH', country: 'DE', currency: 'EUR' })
    checked = await dryRun()
    done = await runIt(checked)
    again = await dryRun()
  }, 60_000)

  it('[S310] the dry run of the spreadsheet maps on its own and passes every row; the run brings all eighteen', () => {
    expect(checked.state).toBe('checked')
    expect(checked.rows.filter((r) => r.status === 'failed')).toEqual([])
    expect(checked.counts).toMatchObject({ create: 18 })
    expect(checked.missing.map((m) => m.lookup)).toEqual(expect.arrayContaining(['jobTitle']))
    expect(done.state).toBe('done')
    expect(done.rows.filter((r) => r.status === 'failed')).toEqual([])
    expect(done.counts).toMatchObject({ created: 18 })
  })

  it('[S310] the managing director, part time, monthly gross pay, gender from the salutation and the private address', async () => {
    const md = await personNamed('Tobias', 'Hartmann')
    expect(md.job).toMatchObject({ relationship: 'managing-director', personnelNumber: '1001', startDate: '2015-04-01' })
    const [mdDetails] = await hr.collection('personalDetails').list({ where: { employee: md.person.id }, limit: 1 })
    expect(mdDetails).toMatchObject({ gender: 'male', dateOfBirth: '1978-03-14', privateAddress: 'Karl-Heine-Straße 112', privatePostalCode: '04229', privateCity: 'Leipzig' })
    const marie = await personNamed('Marie', 'Schulz')
    const [time] = await hr.collection('workingTimes').list({ where: { employment: marie.job.id }, limit: 5 })
    expect(time).toMatchObject({ weeklyHours: 32, validFrom: '2021-05-15' })
    const [pay] = await hr.collection('payEntries').list({ where: { employment: marie.job.id }, limit: 5 })
    expect(pay).toMatchObject({ amount: { amount: '2950.50', currency: 'EUR' }, interval: 'month' })
    const lea = await personNamed('Lea', 'Becker')
    expect(lea.job).toMatchObject({ startDate: '2019-03-01', seniorityDate: '2016-08-01', relationship: 'employee' })
    const sophie = await personNamed('Sophie', 'Klein')
    expect(sophie.job).toMatchObject({ relationship: 'employee' })
    const [sophieDetails] = await hr.collection('personalDetails').list({ where: { employee: sophie.person.id }, limit: 1 })
    expect(sophieDetails).toMatchObject({ gender: 'female', privatePostalCode: '04317' })
  })

  it('[S311] someone without a personnel number is found again by name and birth date: checking the file again creates nobody', async () => {
    const mia = await personNamed('Mia', 'Hofmann')
    expect(mia.job.startDate).toBe('2026-11-01')
    expect(again.rows.filter((r) => r.status === 'failed')).toEqual([])
    expect(again.counts.create ?? 0).toBe(0)
    expect((again.counts.update ?? 0) + (again.counts.skip ?? 0)).toBe(18)
  })

  it('[S311] an address with a moving day is planned as one entered on screen, once', async () => {
    const lea = await personNamed('Lea', 'Becker')
    const csv = ['Vorname;Nachname;Geburtsdatum;Personalnummer;Straße;PLZ;Ort;Adresse ab', 'Lea;Becker;09.02.1990;1004;Neue Straße 1;04109;Leipzig;01.01.2099'].join('\n')
    for (let i = 0; i < 2; i++) {
      const file = await hr.files.upload(new Blob([csv], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name: 'umzug.csv' })
      const run = await hr.action<Run>('importStart', { target: 'people', file })
      await hr.action('importCheck', { run: run.id })
      await settle()
      const result = await runIt(await hr.action<Run>('importStatus', { run: run.id }))
      expect(result.rows.filter((r) => r.status === 'failed')).toEqual([])
    }
    const changes = await hr.collection('personalChanges').list({ where: { employee: lea.person.id, kind: 'address' }, limit: 5 })
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ validFrom: '2099-01-01', applied: false, street: 'Neue Straße 1', postalCode: '04109', city: 'Leipzig' })
    const [details] = await hr.collection('personalDetails').list({ where: { employee: lea.person.id }, limit: 1 })
    expect(details).toMatchObject({ privateAddress: 'Zschochersche Straße 23', privatePostalCode: '04229' })
  })
})
