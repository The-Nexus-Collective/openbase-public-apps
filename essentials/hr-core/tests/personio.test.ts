import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { amountOf, costSharesOf } from '../server/import'
import { IMPORT_MESSAGES, importMessage } from '../shared/import-messages'
import type { Rec } from '../server/model'
import { hr, settle } from './helpers'

type Run = {
  id: string
  state: string
  columns: string[]
  mapping: Record<string, number>
  counts: Record<string, number>
  missing: { lookup: string; field: string; value: string; rows: number }[]
  rows: { line: number; status: string; reason: string | null; issues: string[] }[]
}

/** The synthetic Personio exports (tests/fixtures/personio/README.md): made up, no real person. */
const fixture = (name: string) => readFileSync(new URL(`./fixtures/personio/${name}`, import.meta.url))

async function dryRun(name: string): Promise<Run> {
  const file = await hr.files.upload(new Blob([new Uint8Array(fixture(name))], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name })
  const run = await hr.action<Run>('importStart', { target: 'people', file })
  await hr.action('importCheck', { run: run.id })
  await settle()
  return hr.action<Run>('importStatus', { run: run.id, limit: 100 })
}

async function runIt(run: Run, create: string[]): Promise<Run> {
  await hr.action('importRun', { run: run.id, create })
  await settle()
  return hr.action<Run>('importStatus', { run: run.id, limit: 100 })
}

const MAIL = '@lindenhof-demo.test'
const left = (run: Run) => run.columns.filter((_, i) => !Object.values(run.mapping).includes(i))

async function personBy(email: string): Promise<{ person: Rec<'employees'>; job: Rec<'employments'> }> {
  const [person] = await hr.collection('employees').list({ where: { workEmail: `${email}${MAIL}` }, limit: 1 })
  const jobs = await hr.collection('employments').list({ where: { employee: person!.id }, limit: 5 })
  return { person: person!, job: jobs.sort((a, b) => b.startDate.localeCompare(a.startDate))[0]! }
}

describe('Personio migration: the people list', () => {
  it('says what it does with a row in the language of the person who imports', () => {
    expect(importMessage('de', 'inactiveNoExit')).toMatch(/Austrittstag/)
    expect(importMessage('pl-PL', 'supervisorNobody', 'Jan Kowalski')).toMatch(/^Nikt .*Jan Kowalski/)
    expect(importMessage('fr', 'payRight')).toBe(IMPORT_MESSAGES.payRight.en)
    for (const m of Object.values(IMPORT_MESSAGES)) expect(Object.keys(m).sort()).toEqual(['de', 'en', 'nb', 'pl'])
  })

  it('reads amounts and cost centre splits as Personio writes them', () => {
    expect(amountOf('4.200,00')).toEqual({ amount: 4200, currency: null })
    expect(amountOf('4,200.00')).toEqual({ amount: 4200, currency: null })
    expect(amountOf('4.500')).toEqual({ amount: 4500, currency: null })
    expect(amountOf('18.500,00 PLN')).toEqual({ amount: 18500, currency: 'PLN' })
    expect(amountOf('15,50 €')).toEqual({ amount: 15.5, currency: 'EUR' })
    expect(costSharesOf('Engineering (60%), Vertrieb (40%)')).toEqual([{ code: 'Engineering', share: 60 }, { code: 'Vertrieb', share: 40 }])
    expect(costSharesOf('Engineering (100%)')).toEqual([{ code: 'Engineering', share: 100 }])
    expect(costSharesOf('4100')).toEqual([{ code: '4100', share: 100 }])
    expect(costSharesOf('A (33,3%), B (66,7%)')).toEqual([{ code: 'A', share: 33.3 }, { code: 'B', share: 66.7 }])
  })

  // The import runs once for the tests below; each test reads what it brought.
  let checked: Run
  let done: Run
  beforeAll(async () => {
    await hr.action('saveLegalEntity', { name: 'Lindenhof Demo GmbH', country: 'DE', currency: 'EUR' })
    await hr.action('saveLegalEntity', { name: 'Lindenhof Demo sp. z o.o.', country: 'PL', currency: 'PLN' })
    checked = await dryRun('mitarbeitende-de.csv')
    // Departments and offices are ticked; job titles and cost centres stay text, as they do while the workspace keeps no list of
    // them (a list would refuse the free cost centres other test files use in this shared environment).
    done = await runIt(checked, checked.missing.filter((m) => m.lookup === 'team' || m.lookup === 'location').map((m) => `${m.lookup}:${m.value}`))
  }, 60_000)

  it('[S306] a synthetic German Personio export maps on its own and lists the columns it leaves out', () => {
    expect(checked.state).toBe('checked')
    expect(checked.mapping).toMatchObject({
      firstName: 1, lastName: 2, workEmail: 3, personnelNumber: 4, gender: 5, dateOfBirth: 6, status: 7, jobTitle: 8, manager: 9, team: 10, location: 12, legalEntity: 13,
      relationship: 14, employmentType: 15, startDate: 16, seniorityDate: 17, probationEndDate: 18, contractEndDate: 19, exitDate: 20, weeklyHours: 21, salary: 22, salaryInterval: 23, hourlyPay: 24, costCenter: 25,
    })
    // Personio's own id, the team beside the department, a custom attribute and the change date stay out, listed.
    expect(left(checked)).toEqual(['ID', 'Team', 'T-Shirt-Größe', 'Zuletzt geändert'])
  })

  it('[S306] the dry run passes every row but one inactive without an exit date, lists the org values to create and writes nothing', () => {
    expect(checked.counts).toMatchObject({ create: 14, failed: 1 })
    expect(checked.rows.find((r) => r.status === 'failed')).toMatchObject({ line: 16, reason: expect.stringMatching(/Inactive in the earlier tool/) })
    expect(checked.missing.map((m) => `${m.lookup}:${m.value}`)).toEqual(expect.arrayContaining(['team:Engineering', 'team:Vertrieb', 'location:Berlin', 'location:Warszawa', 'costCenter:Engineering (60%), Vertrieb (40%)', 'jobTitle:Head of Engineering']))
    expect(done.state).toBe('done')
    expect(done.counts).toMatchObject({ created: 14, failed: 1 })
  })

  it('[S306] supervisors named by name: reports before their supervisor in the file get them once that row is written', async () => {
    const [greta, juergen, zoe, jonas, malgorzata, pawel, ewa, ana] = await Promise.all(['greta.lindenhof', 'juergen.weiss', 'zoe.lukasiewicz', 'jonas.meier', 'malgorzata.wisniewska', 'pawel.zolkiewski', 'ewa.kowalczyk', 'ana-sofia.nunez'].map(personBy))
    expect(jonas!.job.manager).toBe(zoe!.person.id)
    expect(zoe!.job.manager).toBe(juergen!.person.id)
    expect(juergen!.job.manager).toBe(greta!.person.id)
    expect(pawel!.job.manager).toBe(malgorzata!.person.id)
    expect(ewa!.job.manager).toBe(ana!.person.id)
    expect(greta!.job.relationship).toBe('managing-director')
    expect(jonas!.job.relationship).toBe('working-student')
  })

  it('[S306] part time from the weekly hours, pay as base pay from the start in the legal entity’s currency, gender and birth date as personal details', async () => {
    const [zoe, greta, malgorzata, jonas] = await Promise.all(['zoe.lukasiewicz', 'greta.lindenhof', 'malgorzata.wisniewska', 'jonas.meier'].map(personBy))
    const [zoeTime] = await hr.collection('workingTimes').list({ where: { employment: zoe!.job.id }, limit: 5 })
    expect(zoeTime).toMatchObject({ weeklyHours: 30, hoursMon: 6, hoursFri: 6, validFrom: '2024-02-15' })
    const [zoePay] = await hr.collection('payEntries').list({ where: { employment: zoe!.job.id }, limit: 5 })
    expect(zoePay).toMatchObject({ amount: { amount: '4200.00', currency: 'EUR' }, interval: 'month', validFrom: '2024-02-15' })
    const [gretaPay] = await hr.collection('payEntries').list({ where: { employment: greta!.job.id }, limit: 5 })
    expect(gretaPay).toMatchObject({ amount: { amount: '120000.00', currency: 'EUR' }, interval: 'year' })
    const [malgorzataPay] = await hr.collection('payEntries').list({ where: { employment: malgorzata!.job.id }, limit: 5 })
    expect(malgorzataPay!.amount).toEqual({ amount: '18500.00', currency: 'PLN' })
    const [jonasPay] = await hr.collection('payEntries').list({ where: { employment: jonas!.job.id }, limit: 5 })
    expect(jonasPay).toMatchObject({ amount: { amount: '15.50', currency: 'EUR' }, interval: 'hour' })
    const [zoeDetails] = await hr.collection('personalDetails').list({ where: { employee: zoe!.person.id }, limit: 1 })
    expect(zoeDetails).toMatchObject({ gender: 'female', dateOfBirth: '1994-07-12' })
  })

  it('[S306] a cost centre split, a leaver, someone starting next month, an external consultant and a rehire with the first entry date', async () => {
    const juergen = await personBy('juergen.weiss')
    expect(juergen.job.costCenter).toBe('Engineering')
    const shares = await hr.collection('costShares').list({ limit: 500 })
    expect(shares.filter((c) => c.code === 'Vertrieb' && c.share === 40).length).toBeGreaterThan(0)
    expect((await personBy('tobias.brandt')).job).toMatchObject({ exitDate: '2026-09-30' })
    expect((await personBy('nils.brandauer')).job).toMatchObject({ startDate: '2027-01-04' })
    expect((await personBy('fatma.yilmaz')).job).toMatchObject({ relationship: 'contractor', contractEndDate: '2027-02-28' })
    expect((await personBy('lena.kroeger')).job).toMatchObject({ startDate: '2025-01-01', seniorityDate: '2019-03-01' })
  })
})

describe('Personio migration: the people list again, in English', () => {
  let checked: Run
  let done: Run
  let german: Run
  beforeAll(async () => {
    checked = await dryRun('employees-en.csv')
    done = await runIt(checked, [])
    german = await dryRun('mitarbeitende-de.csv')
  }, 60_000)

  it('[S307] the same export in English maps to the same fields and changes nothing for the people already brought over', () => {
    expect(Object.keys(checked.mapping).sort()).toEqual(Object.keys(german.mapping).sort())
    expect(left(checked)).toEqual(['ID', 'Team', 'T-shirt size', 'Last modified'])
    expect(checked.counts).toMatchObject({ update: 14, failed: 1 })
    expect(done.rows.filter((r) => r.status === 'failed').map((r) => r.line)).toEqual([16])
    expect(done.counts).toMatchObject({ skipped: 14, failed: 1 })
  })
})
