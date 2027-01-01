import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { hr, LAST_YEAR, people, settle, YEAR } from './helpers'
import absencesDe from './fixtures/personio/abwesenheiten-de.csv?raw'
import absencesEn from './fixtures/personio/absences-en.csv?raw'
import balancesDe from './fixtures/personio/salden-de.csv?raw'
import balancesEn from './fixtures/personio/balances-en.csv?raw'

type Run = { id: string; state: string; columns: string[]; mapping: Record<string, number>; counts: Record<string, number>; rows: { line: number; status: string; reason: string | null; issues: string[] }[] }

/** The files are written for 2026 and 2027: their absences are read as last year's and this year's, their balances as this year's, which have not expired. */
const from2026 = (text: string, first: number) => text.replace(/\b202[67]\b/g, (year) => String(Number(year) - 2026 + first))

/** The synthetic Personio exports (tests/fixtures/personio/README.md): made up, no real person. */
const FIXTURES: Record<string, string> = { 'abwesenheiten-de.csv': from2026(absencesDe, LAST_YEAR), 'absences-en.csv': from2026(absencesEn, LAST_YEAR), 'salden-de.csv': from2026(balancesDe, YEAR), 'balances-en.csv': from2026(balancesEn, YEAR) }

async function dryRun(target: string, name: string): Promise<Run> {
  const file: FileRef = await hr.files.upload(new Blob([FIXTURES[name]!], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name })
  const run = await hr.action<Run>('importStart', { target, file })
  await hr.action('importCheck', { run: run.id })
  await settle()
  return hr.action<Run>('importStatus', { run: run.id, limit: 100 })
}

async function runIt(run: Run): Promise<Run> {
  await hr.action('importRun', { run: run.id, create: [] })
  await settle()
  return hr.action<Run>('importStatus', { run: run.id, limit: 100 })
}

const MAIL = '@lindenhof-demo.test'

/** Every day from June 2026 to May 2027, the synthetic absences' span, as HR Core plans it for a full-time week without holidays; the weekdays of 2026 keep the files' days. */
const WEEKDAYS = Array.from({ length: 365 }, (_, i) => {
  const date = new Date(Date.UTC(2026, 5, 1 + i))
  const work = date.getUTCDay() !== 0 && date.getUTCDay() !== 6
  return { date: from2026(date.toISOString().slice(0, 10), LAST_YEAR), hours: work ? 8 : 0, scheduled: work ? 8 : 0, reason: work ? 'working' : 'day-off' }
})
const left = (run: Run) => run.columns.filter((_, i) => !Object.values(run.mapping).includes(i))
const byLine = (run: Run) => Object.fromEntries(run.rows.map((r) => [r.line, `${r.status}${r.reason ? `: ${r.reason}` : ''}`]))

let jobs: Record<string, string> = {}
beforeAll(async () => {
  if (!(await hr.roleMembers('leaveHealth')).some((r) => r.userId === people.admin.id)) await hr.assignRole('leaveHealth', people.admin.id)
  const entities = await fakeHolder('legal-entity@1', { records: [{ name: 'Lindenhof Demo GmbH', country: 'DE' }, { name: 'Lindenhof Demo sp. z o.o.', country: 'PL' }] })
  const [de, pl] = entities.refs as [string, string]
  // The people of the synthetic export as HR Core holds them after its import: five have signed in (accounts no other test file reads sick notes or balances of), the others not yet.
  const who = [
    ['juergen.weiss', 'Jürgen', 'Weiß', people.member.id, de, '2019-04-01'],
    ['zoe.lukasiewicz', 'Zoë', 'Łukasiewicz', people.admin.id, de, '2024-02-15'],
    ['malgorzata.wisniewska', 'Małgorzata', 'Wiśniewska', people.manager.id, pl, '2022-09-01'],
    ['kai.neumann', 'Kai', 'Neumann', people.guest.id, de, '2018-05-01'],
    ['lena.kroeger', 'Lena', 'Kröger', people.employee.id, de, '2025-01-01'],
    ['ana-sofia.nunez', 'Ana-Sofía', 'Núñez', null, de, '2021-05-01'],
    ['tobias.brandt', 'Tobias', 'Brandt', null, de, '2020-02-01'],
    ['ewa.kowalczyk', 'Ewa', 'Kowalczyk', null, pl, '2024-06-01'],
  ] as const
  const persons = await fakeHolder('employee@1', { records: who.map(([email, firstName, lastName, account]) => ({ firstName, lastName, workEmail: `${email}${MAIL}`, ...(account ? { account } : {}) })) })
  const employments = await fakeHolder('employment@1', { records: who.map(([, , , , legalEntity, startDate], i) => ({ employee: persons.refs[i]!, legalEntity, startDate, relationship: 'employee' })) })
  jobs = Object.fromEntries(who.map(([email], i) => [email, employments.refs[i]!]))
  await fakeHolder('working-time@1', {
    records: employments.refs.map((employment) => ({ employment, validFrom: '2018-01-01', weeklyHours: 40, fullTimeHours: 40, fte: 1, daysPerWeek: 5, leaveEntitlement: 30 })),
    // HR Core answers a range of days in one call; a fake answers the same days for every range, Monday to Friday 8 hours.
    answers: { plannedHours: { result: { date: `${LAST_YEAR}-08-03`, hours: 8, scheduled: 8, reason: 'working' } }, personDays: { result: { employment: employments.refs[0]!, from: WEEKDAYS[0]!.date, to: WEEKDAYS[WEEKDAYS.length - 1]!.date, total: WEEKDAYS.reduce((t, d) => t + d.hours, 0), days: WEEKDAYS } } },
  })
})

describe('Personio migration: absences', () => {
  // The import runs once for the tests below; each test reads what it brought.
  let checked: Run
  let done: Run
  beforeAll(async () => {
    checked = await dryRun('absences', 'abwesenheiten-de.csv')
    done = await runIt(checked)
  }, 60_000)

  it('[S123] a synthetic German Personio export of absences maps on its own, the names of people too (they find someone without email with a date of birth)', () => {
    expect(checked.state).toBe('checked')
    expect(checked.mapping).toMatchObject({ firstName: 0, lastName: 1, person: 2, type: 3, startDate: 4, endDate: 5, halfStart: 6, halfEnd: 7, days: 8, status: 9 })
    expect(left(checked)).toEqual([])
  })

  it('[S123] only approved absences come over; someone without an account waits for it, a type of the customer’s own fails, with the reason', () => {
    const rows = byLine(checked)
    expect(rows[9]).toBe('skip')
    expect(rows[10]).toBe('skip')
    expect(rows[12]).toMatch(/^create: Waits for the person’s Openbase account/)
    expect(rows[13]).toMatch(/failed: Unknown absence type/)
    expect(done.state).toBe('done')
    const after = byLine(done)
    expect(after[9]).toMatch(/skipped: Not approved in the earlier tool \(beantragt\)/)
    expect(after[10]).toMatch(/skipped: Not approved in the earlier tool \(abgelehnt\)/)
    expect(after[12]).toMatch(/created: Waits for the person’s Openbase account/)
  })

  it('[S123] types by their Personio names and half days from two columns, approved and booked by HR', async () => {
    const juergen = await hr.collection('absences').list({ where: { employment: jobs['juergen.weiss']! }, limit: 10 })
    expect(juergen.map((a) => [a.startDate, a.endDate, a.half, a.state, a.type]).sort()).toEqual([
      [`${LAST_YEAR}-08-03`, `${LAST_YEAR}-08-14`, 'none', 'approved', 'vacation'],
      [`${LAST_YEAR}-12-23`, `${LAST_YEAR}-12-24`, 'end', 'approved', 'vacation'],
    ])
    const [zoeHalf] = await hr.collection('absences').list({ where: { employment: jobs['zoe.lukasiewicz']!, startDate: `${YEAR}-01-07` }, limit: 1 })
    expect(zoeHalf).toMatchObject({ half: 'start', amount: 0.5 })
    const [kai] = await hr.collection('absences').list({ where: { employment: jobs['kai.neumann']! }, limit: 1 })
    expect(kai?.type).toBe('de.parental')
  })
})

describe('Personio migration: balances, and the English export of both', () => {
  let balances: Run
  let booked: Run
  let absencesEn: Run
  let balancesEn: Run
  beforeAll(async () => {
    balances = await dryRun('balances', 'salden-de.csv')
    booked = await runIt(balances)
    absencesEn = await dryRun('absences', 'absences-en.csv')
    balancesEn = await dryRun('balances', 'balances-en.csv')
  }, 60_000)

  it('[S124] the year total of the balance export is reached by adjustments; other types are skipped', async () => {
    expect(balances.mapping).toMatchObject({ person: 2, type: 3, year: 4, left: 8 })
    expect(left(balances)).toEqual(['Anspruch', 'Übertrag', 'Genommen'])
    expect(byLine(booked)[5]).toMatch(/skipped: A balance of Überstundenausgleich/)
    expect(booked.counts).toMatchObject({ created: 3 })
    const acc = await hr.action<{ lines: { year: number; part: string; left: number }[] }>('account', { person: people.member.id })
    expect(acc.lines.filter((l) => l.year === YEAR).reduce((sum, l) => sum + l.left, 0)).toBeCloseTo(8.5)
  })

  it('[S124] the English export of both maps to the same fields and brings nothing twice', () => {
    expect(Object.keys(absencesEn.mapping).sort()).toEqual(['days', 'endDate', 'firstName', 'halfEnd', 'halfStart', 'lastName', 'person', 'startDate', 'status', 'type'])
    expect(absencesEn.counts.create ?? 0).toBe(0)
    expect(balancesEn.counts.create ?? 0).toBe(0)
    expect(balancesEn.counts.update ?? 0).toBe(0)
  })
})
