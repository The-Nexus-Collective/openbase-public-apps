import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { fakeHolder, TEST_PAGE_SIZE } from '@openbase/app-sdk/testing'
import { strings } from '../shared/strings'
import { entities, hr, people, settle } from './helpers'

type Run = { id: string; counts: Record<string, number>; mapping: Record<string, number>; rows: { line: number; status: string; reason: string | null }[] }
type Item = { key: string; found: 'one' | 'none' | 'several' | 'unknownEntity'; employment?: string }

const en = strings.for('en')
const [E, C] = [crypto.randomUUID(), crypto.randomUUID()]
let records: Record<string, unknown>[] = []

/** HR Core as a fake that answers identify with `items`; the employments keep their ids, so their refs stay. */
const hrCore = (items: Item[], birthDates = true) => fakeHolder('employment@1', { records, answers: { identify: { result: { items, birthDates } } } })

beforeAll(async () => {
  const { de } = await entities()
  await fakeHolder('working-time@1', { records: [] })
  const [employee, colleague] = (await fakeHolder('employee@1', { records: [{ firstName: 'Jürgen', lastName: 'Weiß', account: people.employee.id }, { firstName: 'Kim', lastName: 'Lager', account: people.colleague.id }] })).refs as [string, string]
  records = [
    { id: E, employee, legalEntity: de, startDate: '2019-04-01', personnelNumber: '1004' },
    { id: C, employee: colleague, legalEntity: de, startDate: '2020-04-01' },
  ]
})

const upload = (name: string, body: string): Promise<FileRef> => hr.files.upload(new Blob([body], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name })

async function dryRun(body: string): Promise<Run> {
  const run = await hr.action<Run>('importStart', { target: 'balances', file: await upload('overtime.csv', body) })
  await hr.action('importCheck', { run: run.id })
  await settle()
  return hr.action<Run>('importStatus', { run: run.id })
}

const asked = async (fake: Awaited<ReturnType<typeof hrCore>>) => (await fake.calls()).filter((x) => x.action === 'identify').map((x) => x.input.people)

describe('import of overtime balances: a person by personnel number, work email, or name and date of birth', () => {
  it('[S169] finds people by personnel number and work email, one question to HR Core for the step', async () => {
    const fake = await hrCore([{ key: '1004', found: 'one', employment: E }, { key: 'kim@lager.test', found: 'one', employment: C }, { key: '9999', found: 'none' }])
    const run = await dryRun(['person;hours;date', '1004;12,5;2026-12-01', 'kim@lager.test;3;2026-12-01', '9999;1;2026-12-01'].join('\n'))
    expect(run.rows.map((r) => [r.status, r.reason])).toEqual([['create', null], ['create', null], ['failed', en('importPersonNotFound')]])
    expect(await asked(fake)).toEqual([[{ key: '1004', personnelNumber: '1004' }, { key: 'kim@lager.test', workEmail: 'kim@lager.test' }, { key: '9999', personnelNumber: '9999' }]])
  })

  it('[S169] finds a person without number or email by first name, last name and date of birth, and the run books the balance', async () => {
    const fake = await hrCore([{ key: 'line:2', found: 'one', employment: E }])
    const run = await dryRun(['Vorname;Nachname;Geburtsdatum;Überstunden;Stichtag', 'Jürgen;Weiß;03.02.1980;12,5;01.12.2026'].join('\n'))
    expect(Object.keys(run.mapping).sort()).toEqual(['birthDate', 'date', 'firstName', 'hours', 'lastName'])
    expect(await asked(fake)).toEqual([[{ key: 'line:2', firstName: 'Jürgen', lastName: 'Weiß', dateOfBirth: '1980-02-03' }]])
    await hr.action('importRun', { run: run.id, create: [] })
    await settle()
    expect(await hr.collection('account').list({ where: { employment: (await hrCore([])).refs[0]!, kind: 'opening' }, limit: 5 })).toMatchObject([{ hours: 12.5 }])
  })

  it('[S169] a name without a date of birth is refused, and so are nobody and two people with that name and date', async () => {
    await hrCore([{ key: 'line:3', found: 'several' }, { key: 'line:4', found: 'none' }])
    const run = await dryRun(['Vorname;Nachname;Geburtsdatum;Überstunden', 'Jürgen;Weiß;;1', 'Kim;Lager;1991-04-05;2', 'Test;Nobody;1980-02-03;3'].join('\n'))
    expect(run.rows.map((r) => r.reason)).toEqual([en('importNameNeedsBirth'), en('importNameSeveral'), en('importNameNobody')])
  })

  it('[S169] rows named by name across a page: HR Core is asked once a page, never once a row', async () => {
    const lines = Array.from({ length: TEST_PAGE_SIZE + 1 }, (_, i) => i + 2)
    const fake = await hrCore(lines.map((l) => ({ key: `line:${l}`, found: 'none' })))
    const run = await dryRun(['Vorname;Nachname;Geburtsdatum;Überstunden', ...lines.map((l) => `Test${l};Person;1980-02-03;${l}`)].join('\n'))
    expect(run.rows.map((r) => r.reason)).toEqual(lines.map(() => en('importNameNobody')))
    expect((await asked(fake)).map((p) => (p as unknown[]).length)).toEqual([TEST_PAGE_SIZE, 1])
  })

  it('[S170] the same personnel number in a German and a Polish legal entity: refused without the legal entity, found with it', async () => {
    const fake = await hrCore([{ key: '00001', found: 'several' }, { key: 'line:3', found: 'one', employment: C }, { key: 'line:4', found: 'unknownEntity' }])
    const run = await dryRun(['person;Gesellschaft;hours;date', '00001;;5;2026-12-01', '00001;PL;5;2026-12-01', '00001;Atlantis;5;2026-12-01'].join('\n'))
    expect(run.rows.map((r) => [r.status, r.reason])).toEqual([['failed', en('importNumberSeveral', { value: '00001' })], ['create', null], ['failed', en('importEntityUnknown', { value: 'Atlantis' })]])
    expect(await asked(fake)).toEqual([[{ key: '00001', personnelNumber: '00001' }], [{ key: 'line:3', personnelNumber: '00001', legalEntity: 'PL' }, { key: 'line:4', personnelNumber: '00001', legalEntity: 'Atlantis' }]])
  })
})
