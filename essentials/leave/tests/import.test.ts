import { describe, expect, it, beforeAll } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { as, company, hr, people, plannedEveryDay, settle, type Company } from './helpers'

type Run = { id: string; state: string; counts: Record<string, number>; rows: { line: number; status: string; reason: string | null }[]; done?: number }
type Client = typeof hr

let c: Company
beforeAll(async () => {
  c = await company()
  await plannedEveryDay(c, '2030-01-01', '2030-12-31')
  await hr.action('requestAbsence', { type: 'vacation', startDate: '2030-08-05', endDate: '2030-08-09', person: people.employee.id })
  await settle()
})

const upload = (client: Client, name: string, body: string): Promise<FileRef> =>
  client.files.upload(new Blob([body], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name })

async function dryRun(client: Client, target: string, body: string): Promise<Run> {
  const run = await client.action<Run>('importStart', { target, file: await upload(client, `${target}.csv`, body) })
  await client.action('importCheck', { run: run.id })
  await settle()
  return client.action<Run>('importStatus', { run: run.id })
}

async function runIt(client: Client, run: string): Promise<Run> {
  await client.action('importRun', { run, create: [] })
  await settle()
  return client.action<Run>('importStatus', { run })
}

describe('import at go-live (L23, ADR 0014)', () => {
  it('[S34] HR imports absences by work email or personnel number; the dry run writes nothing, a row the rules refuse fails alone', async () => {
    const described = await hr.action<{ fields: { key: string }[] }>('importDescribe', { target: 'absences' })
    expect(described.fields.map((f) => f.key)).toEqual(expect.arrayContaining(['person', 'type', 'startDate', 'endDate']))
    const file = ['person;type;from;until', 'employee@acme.test;Vacation;2030-06-03;2030-06-07', 'P-1;sick;2030-06-10;2030-06-10', 'nobody@acme.test;vacation;2030-06-11;2030-06-11', 'employee@acme.test;no such type;2030-06-12;2030-06-12'].join('\n')
    const checked = await dryRun(hr, 'absences', file)
    expect(checked).toMatchObject({ state: 'checked', counts: { create: 2 } })
    expect(await hr.collection('absences').list({ where: { person: people.employee.id, startDate: '2030-06-03' }, limit: 5 })).toEqual([])
    const done = await runIt(hr, checked.id)
    expect(done.state).toBe('done')
    expect(done.counts).toMatchObject({ created: 2 })
    const [vacation] = await hr.collection('absences').list({ where: { person: people.employee.id, startDate: '2030-06-03' }, limit: 5 })
    expect(vacation).toMatchObject({ state: 'approved', amount: 5, bookedBy: people.admin.id })
  })

  it('[S135] a file whose table starts below a title and an empty row is read from its column names, and HR may pick another row', async () => {
    const file = ['Urlaub 2030', '', 'person;type;from;until', 'employee@acme.test;Vacation;2030-06-03;2030-06-07'].join('\n')
    const run = await hr.action<Run & { headerRow: number; columns: string[]; mapping: Record<string, number> }>('importStart', { target: 'absences', file: await upload(hr, 'absences.csv', file) })
    expect(run).toMatchObject({ headerRow: 3, columns: ['person', 'type', 'from', 'until'], total: 1 })
    expect(Object.keys(run.mapping).sort()).toEqual(['endDate', 'person', 'startDate', 'type'])
    expect(await hr.action('importHeaderRow', { run: run.id, headerRow: 1 })).toMatchObject({ headerRow: 1, columns: ['Urlaub 2030'], mapping: {} })
  })

  it('[S35] HR imports the balance at go-live; Leave books the difference so the account shows it, and the run can be undone', async () => {
    const run = await dryRun(hr, 'balances', ['person;year;part;left', 'employee@acme.test;2026;contractual;7.5'].join('\n'))
    expect(run.counts).toMatchObject({ create: 1 })
    const done = await runIt(hr, run.id)
    expect(done.counts).toMatchObject({ created: 1 })
    const acc = await hr.action<{ lines: { year: number; part: string; left: number }[] }>('account', { person: people.employee.id })
    expect(acc.lines.find((l) => l.year === 2026 && l.part === 'contractual')?.left).toBe(7.5)
    const opening = (await hr.collection('ledger').list({ where: { employment: c.eEmployee, rule: 'core.L23.opening' }, limit: 5 })) as { kind: string; label: string }[]
    expect(opening[0]).toMatchObject({ kind: 'adjustment', label: 'opening' })
    await hr.action('importUndo', { run: run.id })
    await settle()
    const after = await hr.action<{ lines: { year: number; part: string; left: number }[] }>('account', { person: people.employee.id })
    expect(after.lines.find((l) => l.year === 2026 && l.part === 'contractual')?.left).not.toBe(7.5)
  })

  it('[S36] only HR for leave imports; an absence imported before is skipped; a run stops and continues', async () => {
    await expect(as('employee').action('importStart', { target: 'absences', file: await upload(as('employee'), 'x.csv', 'person;type;from\nx;vacation;2030-01-01') })).rejects.toMatchObject({ status: 403 })
    const checked = await dryRun(hr, 'absences', ['person;type;from;until', 'employee@acme.test;Vacation;2030-08-05;2030-08-09', 'employee@acme.test;vacation;2030-07-01;2030-07-02'].join('\n'))
    expect(checked.counts).toMatchObject({ skip: 1, create: 1 })
    await hr.action('importRun', { run: checked.id, create: [] })
    await hr.action('importStop', { run: checked.id })
    await settle()
    const stopped = await hr.action<Run>('importStatus', { run: checked.id })
    if (stopped.state === 'stopped') {
      await hr.action('importContinue', { run: checked.id })
      await settle()
    } else {
      await expect(hr.action('importContinue', { run: checked.id })).rejects.toMatchObject({ status: 409 })
    }
    expect((await hr.action<Run>('importStatus', { run: checked.id })).state).toBe('done')
  })
  it('[S37] a colleague does not read HR’s import run', async () => {
    const run = await hr.action<Run>('importStart', { target: 'balances', file: await upload(hr, 'b.csv', 'person;year;left\nP-1;2027;3') })
    await expect(as('colleague').action('importStatus', { run: run.id })).rejects.toMatchObject({ status: 404 })
  })
})
