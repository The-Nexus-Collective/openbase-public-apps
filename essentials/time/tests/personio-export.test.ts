import { readFileSync } from 'node:fs'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { readXlsx } from '@openbase/app-sdk/import'
import { beforeAll, describe, expect, it } from 'vitest'
import { entities, hr, people, settle } from './helpers'

type Run = { id: string; state: string; columns: string[]; mapping: Record<string, number>; counts: Record<string, number>; rows: { line: number; status: string; reason: string | null }[] }

/** The synthetic export in the real export's columns (tests/fixtures/personio-export/README.md): made up, no real person. */
const FILE = 'personio-people.xlsx'
const bytes = () => new Uint8Array(readFileSync(new URL(`./fixtures/personio-export/${FILE}`, import.meta.url)))
const sheet = readXlsx(bytes())
const col = (name: string) => sheet.headers.indexOf(name)

let jobs: Map<string, string>
beforeAll(async () => {
  const { de, pl } = await entities()
  await fakeHolder('working-time@1', { records: [] })
  // HR Core after its import of the same file: two have signed in, the others not yet.
  const accounts: Record<string, string> = { 'henrike.vogel': people.employee.id, 'malte.brandt': people.colleague.id }
  const rows = sheet.rows.map((r) => ({ email: r[col('E-Mail')]!, first: r[col('Vorname (bürgerlich)')]!, last: r[col('Nachname (bürgerlich)')]!, polish: r[col('Standort')] === 'Breslau' }))
  const employees = await fakeHolder('employee@1', { records: rows.map((r) => ({ firstName: r.first, lastName: r.last, workEmail: r.email, ...(accounts[r.email.split('@')[0]!] ? { account: accounts[r.email.split('@')[0]!] } : {}) })) })
  const employments = await fakeHolder('employment@1', { records: rows.map((r, i) => ({ employee: employees.refs[i]!, legalEntity: r.polish ? pl : de, startDate: '2019-04-01' })) })
  jobs = new Map(rows.map((r, i) => [r.email.split('@')[0]!, employments.refs[i]!]))
})

describe('Personio migration: the overtime account of the people list', () => {
  let checked: Run
  let done: Run
  beforeAll(async () => {
    const file = await hr.files.upload(new Blob([bytes()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), { collection: 'importRuns', field: 'source', name: FILE })
    const run = await hr.action<Run>('importStart', { target: 'balances', file })
    await hr.action('importCheck', { run: run.id })
    await settle()
    checked = await hr.action<Run>('importStatus', { run: run.id, limit: 100 })
    await hr.action('importRun', { run: run.id, create: [] })
    await settle()
    done = await hr.action<Run>('importStatus', { run: run.id, limit: 100 })
  }, 60_000)

  it('[S164] the people list maps the person and the overtime account by itself; someone whose time is not tracked is skipped with the reason', () => {
    expect(checked.mapping).toEqual({ person: col('E-Mail'), firstName: col('Vorname (bürgerlich)'), lastName: col('Nachname (bürgerlich)'), birthDate: col('Geburtsdatum'), hours: col('Überstundenkonto') })
    expect(checked.counts).toMatchObject({ create: 7, skip: 1 })
    expect(checked.counts.failed ?? 0).toBe(0)
    expect(done.counts).toMatchObject({ created: 7, skipped: 1 })
    expect(done.rows.find((r) => r.status === 'skipped')?.reason).toMatch(/No overtime balance in this row/)
  })

  it('[S164] the balances of who signed in are booked as opening balances; the others wait for their account', async () => {
    const [malte] = await hr.collection('account').list({ where: { employment: jobs.get('malte.brandt')!, kind: 'opening' }, limit: 5 })
    expect(malte).toMatchObject({ person: people.colleague.id, hours: 25 })
    const waiting = await hr.collection('importWaits').list({ where: { run: checked.id }, limit: 10 })
    expect(waiting).toHaveLength(5)
  })
})
