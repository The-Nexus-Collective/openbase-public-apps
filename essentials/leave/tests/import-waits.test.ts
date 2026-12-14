import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { hr, people, settle } from './helpers'

type Run = { id: string; state: string; counts: Record<string, number>; rows: { line: number; status: string; reason: string | null }[] }
type Waiting = { id: string; run: string; line: number; target: string; named: string | null; values: Record<string, unknown>; state: string; reason: string | null }

const MAIL = '@waits.test'

async function imported(target: 'absences' | 'balances', name: string, csv: string): Promise<{ checked: Run; done: Run }> {
  const file: FileRef = await hr.files.upload(new Blob([csv], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name })
  const run = await hr.action<Run>('importStart', { target, file })
  await hr.action('importCheck', { run: run.id })
  await settle()
  const checked = await hr.action<Run>('importStatus', { run: run.id, limit: 50 })
  await hr.action('importRun', { run: run.id, create: [] })
  await settle()
  return { checked, done: await hr.action<Run>('importStatus', { run: run.id, limit: 50 }) }
}

const waiting = async (run?: string) => (await hr.action<{ rows: Waiting[] }>('waitingRows', run ? { run } : {})).rows

/** Every day from June 2026 to May 2027, as HR Core plans it for a full-time week without holidays. */
const WEEKDAYS = Array.from({ length: 365 }, (_, i) => {
  const date = new Date(Date.UTC(2026, 5, 1 + i))
  const work = date.getUTCDay() !== 0 && date.getUTCDay() !== 6
  return { date: date.toISOString().slice(0, 10), hours: work ? 8 : 0, scheduled: work ? 8 : 0, reason: work ? 'working' : 'day-off' }
})

const ids = Array.from({ length: 4 }, () => crypto.randomUUID())

/** Four people HR Core imported; none has signed in yet. */
const WHO = [
  { id: ids[0]!, firstName: 'Ada', lastName: 'Booked', workEmail: `ada${MAIL}` },
  { id: ids[1]!, firstName: 'Ben', lastName: 'Undone', workEmail: `ben${MAIL}` },
  { id: ids[2]!, firstName: 'Cleo', lastName: 'Erased', workEmail: `cleo${MAIL}` },
  { id: ids[3]!, firstName: 'Dan', lastName: 'Clash', workEmail: `dan${MAIL}` },
] as const

const seen = {
  absences: null as unknown as { checked: Run; done: Run },
  undone: null as unknown as { checked: Run; done: Run },
  balances: null as unknown as { checked: Run; done: Run },
  before: [] as Waiting[],
  afterUndo: [] as Waiting[],
  afterErase: [] as Waiting[],
  booked: [] as Waiting[],
  everyone: [] as Waiting[],
  refsKept: false,
}
const refs = { persons: [] as string[], jobs: [] as string[] }

beforeAll(async () => {
  const [entity] = (await fakeHolder('legal-entity@1', { records: [{ name: 'Waits GmbH', country: 'DE' }] })).refs as [string]
  const persons = await fakeHolder('employee@1', { records: WHO.map((p) => ({ ...p })) })
  refs.persons = persons.refs
  refs.jobs = (await fakeHolder('employment@1', { records: persons.refs.map((employee) => ({ employee, legalEntity: entity, startDate: '2024-01-01', relationship: 'employee' })) })).refs
  await fakeHolder('working-time@1', {
    records: refs.jobs.map((employment) => ({ employment, validFrom: '2024-01-01', weeklyHours: 40, fullTimeHours: 40, fte: 1, daysPerWeek: 5, leaveEntitlement: 30 })),
    answers: { plannedHours: { result: { date: '2026-09-14', hours: 8, scheduled: 8, reason: 'working' } }, personDays: { result: { employment: refs.jobs[0]!, from: WEEKDAYS[0]!.date, to: WEEKDAYS[WEEKDAYS.length - 1]!.date, total: WEEKDAYS.reduce((t, d) => t + d.hours, 0), days: WEEKDAYS } } },
  })

  seen.absences = await imported('absences', 'absences.csv', ['Email,Type,Start date,End date', `ada${MAIL},vacation,2026-09-14,2026-09-18`, `cleo${MAIL},vacation,2026-11-02,2026-11-06`, `dan${MAIL},vacation,2026-10-05,2026-10-09`].join('\n'))
  seen.undone = await imported('absences', 'later.csv', ['Email,Type,Start date,End date', `ben${MAIL},vacation,2026-09-21,2026-09-25`].join('\n'))
  seen.balances = await imported('balances', 'balances.csv', ['Email,Leave year,Balance', `ada${MAIL},2026,20`].join('\n'))
  seen.before = await waiting(seen.absences.done.id)

  // HR undoes one import before Ben signs in; HR Core erases Cleo before she ever signs in.
  await hr.action('importUndo', { run: seen.undone.done.id })
  await settle()
  seen.afterUndo = await waiting(seen.undone.done.id)
  await persons.raise('erased', refs.persons[2]!)
  await settle()
  seen.afterErase = (await hr.collection('importWaits').list({ where: { employee: refs.persons[2]! }, limit: 5 })) as unknown as Waiting[]

  // Ada, Ben and Dan get their accounts (first sign-in); before Dan's waiting row is booked, HR books him an absence over the same days.
  const accounts = [people.employee.id, people.manager.id, null, people.colleague.id]
  const again = await fakeHolder('employee@1', { records: WHO.map((p, i) => ({ ...p, ...(accounts[i] ? { account: accounts[i] } : {}) })) })
  seen.refsKept = again.refs.every((r, i) => r === refs.persons[i])
  await hr.action('requestAbsence', { person: people.colleague.id, employment: refs.jobs[3]!, type: 'vacation', startDate: '2026-10-07', endDate: '2026-10-08' })
  for (const i of [0, 1, 3]) await again.raise('changed', refs.persons[i]!)
  await settle()
  seen.booked = await waiting(seen.absences.done.id)
  seen.everyone = await waiting()
}, 60_000)

describe('imports before people sign in (personio-migration.md, F3)', () => {
  it('[S129] absences and balances of someone without an account are planned and kept, each row saying it waits, in the dry run already', () => {
    expect(seen.absences.checked.counts).toMatchObject({ create: 3 })
    expect(seen.absences.checked.counts.failed ?? 0).toBe(0)
    expect(seen.absences.checked.rows.map((r) => [r.line, r.status, r.reason])).toEqual([2, 3, 4].map((line) => [line, 'create', expect.stringMatching(/^Waits for the person’s Openbase account/)]))
    expect(seen.absences.done.counts).toMatchObject({ created: 3 })
    expect(seen.absences.done.rows.every((r) => /Waits for the person’s Openbase account/.test(r.reason ?? ''))).toBe(true)
    expect(seen.balances.done.counts).toMatchObject({ created: 1 })
    expect(seen.before.map((w) => [w.line, w.named, w.state])).toEqual([
      [2, `ada${MAIL}`, 'waiting'],
      [3, `cleo${MAIL}`, 'waiting'],
      [4, `dan${MAIL}`, 'waiting'],
    ])
    expect(seen.before[0]!.values).toEqual({ type: 'vacation', startDate: '2026-09-14', endDate: '2026-09-18' })
  })

  it('[S129] the first sign-in books them with the import’s rules: the absence approved, booked by HR, the balance after it', async () => {
    expect(seen.refsKept).toBe(true)
    const [absence] = await hr.collection('absences').list({ where: { employment: refs.jobs[0]! }, limit: 5 })
    expect(absence).toMatchObject({ person: people.employee.id, startDate: '2026-09-14', endDate: '2026-09-18', state: 'approved', bookedBy: people.admin.id, amount: 5 })
    const opening = await hr.collection('ledger').list({ where: { employment: refs.jobs[0]!, rule: 'core.L23.opening' }, limit: 5 })
    expect(opening.length).toBeGreaterThan(0)
    const balance = (await waiting(seen.balances.done.id))[0]!
    expect(balance.state).toBe('booked')
    expect(seen.booked.find((w) => w.line === 2)).toMatchObject({ state: 'booked' })
  })

  it('[S130] an import undone before the sign-in takes its waiting rows with it, and the sign-in books nothing', async () => {
    expect(seen.undone.done.counts).toMatchObject({ created: 1 })
    expect(seen.afterUndo).toEqual([])
    expect(await hr.collection('absences').list({ where: { employment: refs.jobs[1]! }, limit: 5 })).toEqual([])
  })

  it('[S131] HR Core’s erasure of someone who never signed in removes their waiting rows for good', () => {
    expect(seen.afterErase).toEqual([])
    expect(seen.booked.find((w) => w.line === 3)).toBeUndefined()
  })

  it('[S132] a row that no longer fits when the account comes is not booked, and the run shows why; HR sees it among what still needs them', () => {
    const clash = seen.booked.find((w) => w.line === 4)
    expect(clash).toMatchObject({ state: 'failed' })
    expect(clash?.reason).toMatch(/Another absence covers some of these days/)
    expect(seen.everyone.map((w) => [w.named, w.state])).toEqual([[`dan${MAIL}`, 'failed']])
  })

  it('[S133] undoing the run after the sign-in removes the absence the app booked and the rows', async () => {
    await hr.action('importUndo', { run: seen.absences.done.id })
    await settle()
    expect(await waiting(seen.absences.done.id)).toEqual([])
    expect(await hr.collection('absences').list({ where: { employment: refs.jobs[0]! }, limit: 5 })).toEqual([])
    expect(await hr.collection('absences').list({ where: { employment: refs.jobs[3]! }, limit: 5 })).toHaveLength(1)
  })
})
