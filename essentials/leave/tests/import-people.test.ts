import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { TEST_PAGE_SIZE } from '@openbase/app-sdk/server'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { strings } from '../shared/strings'
import { company, hr, people, plannedDayByDay, settle, type Company } from './helpers'

type Run = { id: string; state: string; counts: Record<string, number>; mapping: Record<string, number>; rows: { line: number; status: string; reason: string | null }[] }
type Item = { key: string; found: 'one' | 'none' | 'several' | 'unknownEntity'; employment?: string }
type Field = { key: string; label: string; hint: string | null }

const en = strings.for('en')
const [E, M, C] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()]
let c: Company

/** HR Core as a fake that answers identify with `items`; the employments keep their ids, so their refs stay. */
function hrCore(items: Item[], birthDates = true) {
  const job = { legalEntity: c.entity, startDate: '2026-01-01', relationship: 'employee' }
  return fakeHolder('employment@1', {
    records: [
      { ...job, id: E, employee: c.employee, manager: c.manager, personnelNumber: 'P-1' },
      { ...job, id: M, employee: c.manager },
      { ...job, id: C, employee: c.colleague, manager: c.manager },
    ],
    answers: { identify: { result: { items, birthDates } } },
  })
}

beforeAll(async () => {
  c = await company()
  const [eEmployee, eManager, eColleague] = (await hrCore([])).refs as [string, string, string]
  await plannedDayByDay({ eEmployee, eManager, eColleague })
}, 60_000)

const upload = (name: string, body: string): Promise<FileRef> => hr.files.upload(new Blob([body], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name })

async function dryRun(body: string): Promise<Run> {
  const run = await hr.action<Run>('importStart', { target: 'absences', file: await upload('absences.csv', body) })
  await hr.action('importCheck', { run: run.id })
  await settle()
  return hr.action<Run>('importStatus', { run: run.id })
}

const asked = async (fake: Awaited<ReturnType<typeof hrCore>>) => (await fake.calls()).filter((x) => x.action === 'identify').map((x) => x.input.people)

describe('import: a person by personnel number, work email, or name and date of birth', () => {
  it('[S141] the template and the mapping say what names a person, and a German file maps its name columns on its own', async () => {
    const d = await hr.action<{ fields: Field[] }>('importDescribe', { target: 'absences' })
    const by = Object.fromEntries(d.fields.map((f) => [f.key, f]))
    expect(d.fields.slice(0, 5).map((f) => f.label)).toEqual([en('importPerson'), en('importLegalEntity'), en('importFirstName'), en('importLastName'), en('importBirthDate')])
    expect(by.person!.hint).toBe(en('importPersonHint'))
    expect(by.birthDate!.hint).toBe(en('importNameHint'))
    expect(by.legalEntity!.hint).toBe(en('importLegalEntityHint'))
    const run = await hr.action<Run>('importStart', { target: 'absences', file: await upload('urlaub.csv', 'Vorname;Nachname;Geburtsdatum;Abwesenheitsart;Beginn;Ende\nTest;Employee;03.02.1980;vacation;2030-06-03;2030-06-03') })
    expect(Object.keys(run.mapping).sort()).toEqual(['birthDate', 'endDate', 'firstName', 'lastName', 'startDate', 'type'])
  })

  it('[S141] finds people by personnel number and work email, one question to HR Core for the step', async () => {
    const fake = await hrCore([{ key: 'P-1', found: 'one', employment: E }, { key: 'colleague@acme.test', found: 'one', employment: C }, { key: 'P-404', found: 'none' }])
    const run = await dryRun(['person;type;from;until', 'P-1;vacation;2030-06-03;2030-06-03', 'colleague@acme.test;vacation;2030-06-04;2030-06-04', 'P-404;vacation;2030-06-05;2030-06-05'].join('\n'))
    expect(run.rows.map((r) => [r.status, r.reason])).toEqual([['create', null], ['create', null], ['failed', en('importPersonNotFound')]])
    expect(await asked(fake)).toEqual([[{ key: 'P-1', personnelNumber: 'P-1' }, { key: 'colleague@acme.test', workEmail: 'colleague@acme.test' }, { key: 'P-404', personnelNumber: 'P-404' }]])
  })

  it('[S141] finds a person by first name, last name and date of birth, in columns of their own or as the name in the person column', async () => {
    const fake = await hrCore([{ key: 'line:2', found: 'one', employment: E }, { key: 'line:3', found: 'one', employment: C }])
    const run = await dryRun(['person;Vorname;Nachname;Geburtsdatum;type;from;until', ';Test;Employee;03.02.1980;vacation;2030-06-10;2030-06-10', 'Colleague, Test;;;1985-01-31;vacation;2030-06-11;2030-06-11'].join('\n'))
    expect(run.counts).toMatchObject({ create: 2 })
    expect(await asked(fake)).toEqual([[{ key: 'line:2', firstName: 'Test', lastName: 'Employee', dateOfBirth: '1980-02-03' }, { key: 'line:3', name: 'Colleague, Test', dateOfBirth: '1985-01-31' }]])
  })

  it('[S141] the run books the absence of a person found by name and date of birth', async () => {
    await hrCore([{ key: 'line:2', found: 'one', employment: E }])
    const run = await dryRun(['Vorname;Nachname;Geburtsdatum;type;from', 'Test;Employee;1980-02-03;vacation;2030-06-12'].join('\n'))
    await hr.action('importRun', { run: run.id, create: [] })
    await settle()
    expect(await hr.collection('absences').list({ where: { person: people.employee.id, startDate: '2030-06-12' }, limit: 5 })).toHaveLength(1)
  })

  it('[S141] a name without a date of birth is refused, and so are nobody and two people with that name and date', async () => {
    await hrCore([{ key: 'line:3', found: 'several' }, { key: 'line:4', found: 'none' }])
    const run = await dryRun(['Vorname;Nachname;Geburtsdatum;type;from', 'Test;Employee;;vacation;2030-06-17', 'Kim;Lager;1991-04-05;vacation;2030-06-18', 'Test;Nobody;1980-02-03;vacation;2030-06-19', 'Test;;1980-02-03;vacation;2030-06-20'].join('\n'))
    expect(run.rows.map((r) => r.reason)).toEqual([en('importNameNeedsBirth'), en('importNameSeveral'), en('importNameNobody'), en('importNameBoth')])
  })

  it('[S141] HR without HR Core’s personal-details right is told that names need it', async () => {
    await hrCore([{ key: 'line:2', found: 'none' }], false)
    const run = await dryRun(['Vorname;Nachname;Geburtsdatum;type;from', 'Test;Employee;03.02.1980;vacation;2030-06-24'].join('\n'))
    expect(run.rows.map((r) => r.reason)).toEqual([en('importNameNoRight')])
  })

  it('[S141] rows named by name across a page: HR Core is asked once a page, never once a row', async () => {
    const lines = Array.from({ length: TEST_PAGE_SIZE + 1 }, (_, i) => i + 2)
    const fake = await hrCore(lines.map((l) => ({ key: `line:${l}`, found: 'one', employment: E })))
    const run = await dryRun(['Vorname;Nachname;Geburtsdatum;type;from', ...lines.map((l) => `Test;Employee;03.02.1980;vacation;2030-07-${String(l).padStart(2, '0')}`)].join('\n'))
    expect(run.counts).toMatchObject({ create: TEST_PAGE_SIZE + 1 })
    expect((await asked(fake)).map((p) => (p as unknown[]).length)).toEqual([TEST_PAGE_SIZE, 1])
  })

  it('[S142] the same personnel number in a German and a Polish legal entity: refused without the legal entity, found with it', async () => {
    const fake = await hrCore([{ key: '00001', found: 'several' }, { key: 'line:3', found: 'one', employment: C }, { key: 'line:4', found: 'unknownEntity' }])
    const run = await dryRun(['person;Gesellschaft;type;from', '00001;;vacation;2030-06-25', '00001;PL;vacation;2030-06-26', '00001;Atlantis;vacation;2030-06-27'].join('\n'))
    expect(run.rows.map((r) => [r.status, r.reason])).toEqual([['failed', en('importNumberSeveral', { value: '00001' })], ['create', null], ['failed', en('importEntityUnknown', { value: 'Atlantis' })]])
    expect(await asked(fake)).toEqual([[{ key: '00001', personnelNumber: '00001' }], [{ key: 'line:3', personnelNumber: '00001', legalEntity: 'PL' }, { key: 'line:4', personnelNumber: '00001', legalEntity: 'Atlantis' }]])
  })
})
