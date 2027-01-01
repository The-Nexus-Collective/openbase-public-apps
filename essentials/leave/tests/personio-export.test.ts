import { readFileSync } from 'node:fs'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { readXlsx } from '@openbase/app-sdk/import'
import { beforeAll, describe, expect, it } from 'vitest'
import { hr, people, settle, YEAR } from './helpers'

type Run = { id: string; state: string; columns: string[]; mapping: Record<string, number>; counts: Record<string, number>; rows: { line: number; status: string; reason: string | null }[] }

/** The synthetic export in the real export's columns (tests/fixtures/personio-export/README.md): made up, no real person. */
const FILE = 'personio-people.xlsx'
const bytes = () => new Uint8Array(readFileSync(new URL(`./fixtures/personio-export/${FILE}`, import.meta.url)))
const sheet = readXlsx(bytes())
const col = (name: string) => sheet.headers.indexOf(name)

/** Every day of 2026, as HR Core plans it for a full-time week without holidays. */
const WEEKDAYS = Array.from({ length: 365 }, (_, i) => {
  const date = new Date(Date.UTC(2026, 0, 1 + i))
  const work = date.getUTCDay() !== 0 && date.getUTCDay() !== 6
  return { date: date.toISOString().slice(0, 10), hours: work ? 8 : 0, scheduled: work ? 8 : 0, reason: work ? 'working' : 'day-off' }
})

let jobs: Map<string, string>
beforeAll(async () => {
  const entities = await fakeHolder('legal-entity@1', { records: [{ name: 'Beispiel Software GmbH', country: 'DE' }, { name: 'Beispiel Software sp. z o.o.', country: 'PL' }] })
  const [de, pl] = entities.refs as [string, string]
  // HR Core after its import of the same file: three have signed in, the others not yet.
  const accounts: Record<string, string> = { 'henrike.vogel': people.member.id, 'malte.brandt': people.admin.id, 'agnieszka.nowak': people.manager.id }
  const rows = sheet.rows.map((r) => ({ name: r[col('E-Mail')]!.split('@')[0]!, email: r[col('E-Mail')]!, first: r[col('Vorname (bürgerlich)')]!, last: r[col('Nachname (bürgerlich)')]!, polish: r[col('Standort')] === 'Breslau' }))
  const persons = await fakeHolder('employee@1', { records: rows.map((r) => ({ firstName: r.first, lastName: r.last, workEmail: r.email, ...(accounts[r.name] ? { account: accounts[r.name] } : {}) })) })
  const employments = await fakeHolder('employment@1', { records: rows.map((r, i) => ({ employee: persons.refs[i]!, legalEntity: r.polish ? pl : de, startDate: '2019-04-01', relationship: 'employee' })) })
  jobs = new Map(rows.map((r, i) => [r.name, employments.refs[i]!]))
  await fakeHolder('working-time@1', {
    records: employments.refs.map((employment) => ({ employment, validFrom: '2018-01-01', weeklyHours: 40, fullTimeHours: 40, fte: 1, daysPerWeek: 5, leaveEntitlement: 30 })),
    answers: { plannedHours: { result: { date: '2026-08-03', hours: 8, scheduled: 8, reason: 'working' } }, personDays: { result: { employment: employments.refs[0]!, from: WEEKDAYS[0]!.date, to: WEEKDAYS[WEEKDAYS.length - 1]!.date, total: WEEKDAYS.reduce((t, d) => t + d.hours, 0), days: WEEKDAYS } } },
  })
})

describe('Personio migration: the vacation balance of the people list', () => {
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

  it('[S134] the people list maps the person and the paid vacation’s three balance columns by itself, not another type', () => {
    expect(checked.mapping).toEqual({ person: col('E-Mail'), firstName: col('Vorname (bürgerlich)'), lastName: col('Nachname (bürgerlich)'), birthDate: col('Geburtsdatum'), left: col('Verbleibender Kontostand von Bezahlter Urlaub'), beforePlanned: col('Effektiver Kontostand von Bezahlter Urlaub'), planned: col('Von Bezahlter Urlaub geplante Tage') })
    expect(checked.columns.filter((_, i) => !Object.values(checked.mapping).includes(i))).toEqual(expect.arrayContaining(['Verbleibender Kontostand von Vacation Poland', 'Bezahlter Urlaub/Richtlinie']))
  })

  it('[S134] a balance per person is booked or waits for the account; an empty remaining balance is the one before planned days less those; no balance at all is skipped', async () => {
    expect(checked.counts).toMatchObject({ create: 7, skip: 1 })
    expect(checked.counts.failed ?? 0).toBe(0)
    expect(done.counts).toMatchObject({ created: 7, skipped: 1 })
    expect(done.rows.filter((r) => r.status === 'skipped').map((r) => r.reason)).toEqual([expect.stringMatching(/No balance in this row/)])
    const acc = await hr.action<{ lines: { year: number; left: number }[] }>('account', { person: people.member.id })
    expect(acc.lines.filter((l) => l.year === YEAR).reduce((sum, l) => sum + l.left, 0)).toBeCloseTo(12.5)
    // Jakob's remaining cell is empty: 1 day before planned days, 1 planned, so none left; he has no account yet, so it waits.
    const [jakob] = await hr.collection('importWaits').list({ where: { employment: jobs.get('jakob.lindner')! }, limit: 1 })
    expect(jakob?.values).toMatchObject({ left: 0 })
  })
})
