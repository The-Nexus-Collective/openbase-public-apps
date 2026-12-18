import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { fakeHolder, TEST_PAGE_SIZE } from '@openbase/app-sdk/testing'
import { strings } from '../shared/strings'
import { hr, hrCore, settle } from './helpers'

type Run = { id: string; counts: Record<string, number>; mapping: Record<string, number>; rows: { line: number; status: string; reason: string | null }[] }
type Item = { key: string; found: 'one' | 'none' | 'several' | 'unknownEntity'; employment?: string }

const en = strings.for('en')
let job: Awaited<ReturnType<typeof hrCore>>
beforeAll(async () => {
  job = await hrCore()
})

/** HR Core as a fake that answers identify with `items`; the employments keep their ids, so their refs stay. */
const identifying = (items: Item[], birthDates = true) => fakeHolder('employment@1', { records: job.employmentRecords, answers: { identify: { result: { items, birthDates } } } })
const idOf = (i: number) => job.employmentRecords[i]!.id

const upload = (name: string, body: string): Promise<FileRef> => hr.files.upload(new Blob([body], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name })

async function dryRun(body: string): Promise<Run> {
  const run = await hr.action<Run>('importStart', { target: 'masterData', file: await upload('payroll.csv', body) })
  await hr.action('importCheck', { run: run.id })
  await settle()
  return hr.action<Run>('importStatus', { run: run.id })
}

const asked = async (fake: Awaited<ReturnType<typeof identifying>>) => (await fake.calls()).filter((x) => x.action === 'identify').map((x) => x.input.people)

describe('import of master data: a person by personnel number, work email, or name and date of birth', () => {
  it('[S115] finds people by personnel number and work email, one question to HR Core for the step', async () => {
    const fake = await identifying([{ key: '1001', found: 'one', employment: idOf(0) }, { key: 'cora@acme.test', found: 'one', employment: idOf(1) }, { key: '1002', found: 'several' }])
    const run = await dryRun(['Personalnummer;Gültig ab;IBAN', '1001;01.01.2027;DE89370400440532013000', 'cora@acme.test;01.01.2027;PL61109010140000071219812874', '1002;01.01.2027;DE89370400440532013000'].join('\n'))
    expect(run.rows.map((r) => [r.status, r.reason])).toEqual([['create', null], ['create', null], ['failed', en('importNumberSeveral', { value: '1002' })]])
    expect(await asked(fake)).toEqual([[{ key: '1001', personnelNumber: '1001' }, { key: 'cora@acme.test', workEmail: 'cora@acme.test' }, { key: '1002', personnelNumber: '1002' }]])
  })

  it('[S115] finds a person without number or email by first name, last name and date of birth, and the run writes their data', async () => {
    const fake = await identifying([{ key: 'line:2', found: 'one', employment: idOf(0) }])
    const run = await dryRun(['Vorname;Nachname;Geburtsdatum;Gültig ab;Steuer-ID', 'Emil;Employee;03.02.1980;01.01.2027;86095742719'].join('\n'))
    expect(run.mapping).toMatchObject({ firstName: 0, lastName: 1, birthDate: 2 })
    expect(await asked(fake)).toEqual([[{ key: 'line:2', firstName: 'Emil', lastName: 'Employee', dateOfBirth: '1980-02-03' }]])
    await hr.action('importRun', { run: run.id, create: [] })
    await settle()
    expect((await hr.collection('records').list({ where: { employment: job.employeeJob, area: 'tax' }, limit: 5 })).map((r) => r.values)).toContainEqual({ taxId: '86095742719' })
  })

  it('[S115] a name without a date of birth is refused, and so are nobody and two people with that name and date', async () => {
    await identifying([{ key: 'line:3', found: 'several' }, { key: 'line:4', found: 'none' }])
    const run = await dryRun(['Vorname;Nachname;Geburtsdatum;IBAN', 'Emil;Employee;;DE89370400440532013000', 'Kim;Lager;1991-04-05;DE89370400440532013000', 'Test;Nobody;1980-02-03;DE89370400440532013000'].join('\n'))
    expect(run.rows.map((r) => r.reason)).toEqual([en('importNameNeedsBirth'), en('importNameSeveral'), en('importNameNobody')])
  })

  it('[S115] rows named by name across a page: HR Core is asked once a page, never once a row', async () => {
    const lines = Array.from({ length: TEST_PAGE_SIZE + 1 }, (_, i) => i + 2)
    const fake = await identifying(lines.map((l) => ({ key: `line:${l}`, found: 'none' })))
    const run = await dryRun(['Vorname;Nachname;Geburtsdatum;IBAN', ...lines.map((l) => `Test${l};Person;1980-02-03;DE89370400440532013000`)].join('\n'))
    expect(run.rows.map((r) => r.reason)).toEqual(lines.map(() => en('importNameNobody')))
    expect((await asked(fake)).map((p) => (p as unknown[]).length)).toEqual([TEST_PAGE_SIZE, 1])
  })

  it('[S116] the same personnel number in a German and a Polish legal entity: refused without the legal entity, found with it', async () => {
    const fake = await identifying([{ key: '00001', found: 'several' }, { key: 'line:3', found: 'one', employment: idOf(1) }, { key: 'line:4', found: 'unknownEntity' }])
    const run = await dryRun(['Personalnummer;Gesellschaft;IBAN', '00001;;PL61109010140000071219812874', '00001;PL;PL61109010140000071219812874', '00001;Atlantis;PL61109010140000071219812874'].join('\n'))
    expect(run.rows.map((r) => [r.status, r.reason])).toEqual([['failed', en('importNumberSeveral', { value: '00001' })], ['create', null], ['failed', en('importEntityUnknown', { value: 'Atlantis' })]])
    expect(await asked(fake)).toEqual([[{ key: '00001', personnelNumber: '00001' }], [{ key: 'line:3', personnelNumber: '00001', legalEntity: 'PL' }, { key: 'line:4', personnelNumber: '00001', legalEntity: 'Atlantis' }]])
  })
})
