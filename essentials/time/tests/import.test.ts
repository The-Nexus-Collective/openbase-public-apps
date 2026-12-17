import { fakeHolder, TEST_PAGE_SIZE } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { parseHours } from '../shared/hours'
import { as, entities, hr, people, settle } from './helpers'

type Run = { id: string; state: string; mapping: Record<string, number>; columns: string[]; counts: Record<string, number>; rows: { line: number; status: string; reason: string | null }[] }
type Client = typeof hr

import overtimeDe from './fixtures/personio/ueberstunden-de.csv?raw'
import overtimeEn from './fixtures/personio/overtime-en.csv?raw'

/** The synthetic Personio exports (tests/fixtures/personio/README.md): made up, no real person. */
const FIXTURES: Record<string, string> = { 'ueberstunden-de.csv': overtimeDe, 'overtime-en.csv': overtimeEn }
const fixture = (name: string) => new TextEncoder().encode(FIXTURES[name]!)

const upload = (client: Client, name: string, body: Uint8Array): Promise<FileRef> =>
  client.files.upload(new Blob([new Uint8Array(body)], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name })

async function dryRun(client: Client, name: string): Promise<Run> {
  const run = await client.action<Run>('importStart', { target: 'balances', file: await upload(client, name, fixture(name)) })
  await client.action('importCheck', { run: run.id })
  await settle()
  return client.action<Run>('importStatus', { run: run.id })
}

async function runIt(client: Client, run: string): Promise<Run> {
  await client.action('importRun', { run, create: [] })
  await settle()
  return client.action<Run>('importStatus', { run })
}

let jobs: string[] = []
beforeAll(async () => {
  const { de, pl } = await entities()
  await fakeHolder('working-time@1', { records: [] })
  // The people of the synthetic export as HR Core knows them after its import: two have signed in, one not yet.
  const employees = await fakeHolder('employee@1', {
    records: [
      { firstName: 'Jürgen', lastName: 'Weiß', workEmail: 'juergen.weiss@lindenhof-demo.test', account: people.employee.id },
      { firstName: 'Małgorzata', lastName: 'Wiśniewska', workEmail: 'malgorzata.wisniewska@lindenhof-demo.test', account: people.colleague.id },
      { firstName: 'Zoë', lastName: 'Łukasiewicz', workEmail: 'zoe.lukasiewicz@lindenhof-demo.test' },
    ],
  })
  const [juergen, malgorzata, zoe] = employees.refs as [string, string, string]
  const employments = await fakeHolder('employment@1', {
    records: [
      { employee: juergen, legalEntity: de, startDate: '2019-04-01', personnelNumber: '1004' },
      { employee: malgorzata, legalEntity: pl, startDate: '2022-09-01', personnelNumber: '2001' },
      { employee: zoe, legalEntity: de, startDate: '2024-02-15', personnelNumber: '1011' },
    ],
  })
  jobs = employments.refs
})

describe('import of opening overtime balances (T11, ADR 0014)', () => {
  it('reads hours as other tools write them', () => {
    expect(parseHours('12,5')).toBe(12.5)
    expect(parseHours('12:30')).toBe(12.5)
    expect(parseHours('-3:15')).toBe(-3.25)
    expect(parseHours('−4,75 Std.')).toBe(-4.75)
    expect(parseHours('7.5 h')).toBe(7.5)
    expect(parseHours('acht')).toBeNull()
  })

  let checked: Run
  it('[S152] HR imports the overtime balances of a synthetic Personio export in German: the columns map on their own, a person without an account waits for it', async () => {
    checked = await dryRun(hr, 'ueberstunden-de.csv')
    expect(checked.state).toBe('checked')
    expect(Object.keys(checked.mapping).sort()).toEqual(['hours', 'person'])
    expect(checked.counts).toMatchObject({ create: 3 })
    expect(checked.counts.failed ?? 0).toBe(0)
    expect(checked.rows.find((r) => r.line === 4)).toMatchObject({ status: 'create', reason: expect.stringMatching(/^Waits for the person’s Openbase account/) })
    expect(await hr.collection('account').list({ where: { employment: jobs[0]!, kind: 'opening' }, limit: 5 })).toEqual([])
  })

  it('[S152] the run books the opening balances; the one of someone without an account waits', async () => {
    const done = await runIt(hr, checked.id)
    expect(done.counts).toMatchObject({ created: 3 })
    expect(done.rows.find((r) => r.line === 4)?.reason).toMatch(/Waits for the person’s Openbase account/)
    const [[juergen], [malgorzata]] = await Promise.all([
      hr.collection('account').list({ where: { employment: jobs[0]!, kind: 'opening' }, limit: 5 }),
      hr.collection('account').list({ where: { employment: jobs[1]!, kind: 'opening' }, limit: 5 }),
    ])
    expect(juergen).toMatchObject({ person: people.employee.id, hours: 12.5 })
    expect(malgorzata).toMatchObject({ person: people.colleague.id, hours: -3.25 })
  })

  it('[S152] undoing the run reverses what it booked', async () => {
    await hr.action('importUndo', { run: checked.id })
    await settle()
    const after = (await hr.collection('account').list({ where: { employment: jobs[0]!, kind: 'opening' }, limit: 5 })) as { reverses?: string | null }[]
    expect(after.some((b) => b.reverses)).toBe(true)
    expect(await hr.collection('importWaits').list({ where: { run: checked.id }, limit: 5 })).toEqual([])
  })

  it('[S165] a file whose table starts below a title and an empty row is read from its column names, and HR may pick another row', async () => {
    const file = new TextEncoder().encode(['Überstunden zum Start', '', 'Vorname;Nachname;E-Mail;Überstunden (bestätigt)', 'Jürgen;Weiß;juergen.weiss@lindenhof-demo.test;12,5'].join('\n'))
    const run = await hr.action<Run & { headerRow: number }>('importStart', { target: 'balances', file: await upload(hr, 'ueberstunden.csv', file) })
    expect(run).toMatchObject({ headerRow: 3, columns: ['Vorname', 'Nachname', 'E-Mail', 'Überstunden (bestätigt)'] })
    expect(Object.keys(run.mapping).sort()).toEqual(['hours', 'person'])
    expect(await hr.action('importHeaderRow', { run: run.id, headerRow: 1 })).toMatchObject({ headerRow: 1, columns: ['Überstunden zum Start'], mapping: {} })
  })

})

describe('import of opening overtime balances again, in English', () => {
  // The imports run once, after the German one; the test reads what they did.
  const seen = { first: {} as Record<string, number>, booked: false, again: {} as Record<string, number>, fields: [] as string[], stopped: '', continued: '' }
  beforeAll(async () => {
    seen.first = (await runIt(hr, (await dryRun(hr, 'overtime-en.csv')).id)).counts
    const booked = await hr.collection('account').list({ where: { employment: jobs[1]!, kind: 'opening' }, limit: 5 })
    seen.booked = booked.some((b) => b.date === '2026-12-31' && b.hours === -3.25)
    seen.again = (await dryRun(hr, 'overtime-en.csv')).counts
    seen.fields = (await hr.action<{ fields: { key: string }[] }>('importDescribe', { target: 'balances' })).fields.map((f) => f.key)
    // More rows than a step takes: a stop counts only while rows are left, and the background dispatcher may take the first step before it.
    const [header, ...lines] = FIXTURES['overtime-en.csv']!.trim().split('\n')
    const long = [header, ...Array.from({ length: 2 * TEST_PAGE_SIZE + 1 }, (_, i) => lines[i % lines.length])].join('\n')
    const run = await hr.action<Run>('importStart', { target: 'balances', file: await upload(hr, 'overtime-en.csv', new TextEncoder().encode(long)) })
    await hr.action('importCheck', { run: run.id })
    await hr.action('importStop', { run: run.id })
    await settle()
    seen.stopped = (await hr.action<Run>('importStatus', { run: run.id })).state
    await hr.action('importContinue', { run: run.id })
    await settle()
    seen.continued = (await hr.action<Run>('importStatus', { run: run.id })).state
  }, 60_000)

  it('[S153] the English export maps the same; a second import of the same balances books nothing twice, and only HR Time payroll imports', async () => {
    expect(seen.first).toMatchObject({ created: 3 })
    expect(seen.booked).toBe(true)
    expect(seen.again).toMatchObject({ skip: 3 })
    expect(seen.fields).toEqual(['person', 'hours', 'date', 'note'])
    expect(seen.stopped).toBe('stopped')
    expect(seen.continued).toBe('checked')
    await expect(as('employee').action('importStart', { target: 'balances', file: await upload(as('employee'), 'x.csv', fixture('overtime-en.csv')) })).rejects.toMatchObject({ status: 403 })
  })
})

describe('who reads an import', () => {
  it('[S154] only the person who started a run reads it', async () => {
    const run = await hr.action<Run>('importStart', { target: 'balances', file: await upload(hr, 'overtime-en.csv', fixture('overtime-en.csv')) })
    await expect(as('colleague').action('importStatus', { run: run.id })).rejects.toMatchObject({ status: 404 })
    expect(await as('colleague').collection('importRuns').list({ limit: 50 })).toEqual([])
  })
})
