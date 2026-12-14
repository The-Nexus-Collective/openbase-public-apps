import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import type { FileRef } from '@openbase/app-sdk'
import { entities, hr, people, settle } from './helpers'

type Run = { id: string; state: string; counts: Record<string, number>; rows: { line: number; status: string; reason: string | null }[] }
type Waiting = { id: string; run: string; line: number; named: string | null; values: Record<string, unknown>; state: string; reason: string | null }
type Booking = { hours: number; date: string; person: string; reverses?: string | null }

const MAIL = '@waits.test'

async function imported(name: string, csv: string): Promise<{ checked: Run; done: Run }> {
  const file: FileRef = await hr.files.upload(new Blob([csv], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name })
  const run = await hr.action<Run>('importStart', { target: 'balances', file })
  await hr.action('importCheck', { run: run.id })
  await settle()
  const checked = await hr.action<Run>('importStatus', { run: run.id, limit: 50 })
  await hr.action('importRun', { run: run.id, create: [] })
  await settle()
  return { checked, done: await hr.action<Run>('importStatus', { run: run.id, limit: 50 }) }
}

const waiting = async (run?: string) => (await hr.action<{ rows: Waiting[] }>('waitingRows', run ? { run } : {})).rows
const openings = async (employment: string) => (await hr.collection('account').list({ where: { employment, kind: 'opening' }, limit: 5 })) as unknown as Booking[]

const ids = Array.from({ length: 4 }, () => crypto.randomUUID())

/** Four people HR Core imported; none has signed in yet. */
const WHO = [
  { id: ids[0]!, firstName: 'Ada', lastName: 'Booked', workEmail: `ada${MAIL}` },
  { id: ids[1]!, firstName: 'Ben', lastName: 'Undone', workEmail: `ben${MAIL}` },
  { id: ids[2]!, firstName: 'Cleo', lastName: 'Erased', workEmail: `cleo${MAIL}` },
  { id: ids[3]!, firstName: 'Dan', lastName: 'Clash', workEmail: `dan${MAIL}` },
]

const seen = {
  first: null as unknown as { checked: Run; done: Run },
  undone: null as unknown as { checked: Run; done: Run },
  again: null as unknown as Run,
  before: [] as Waiting[],
  afterUndo: [] as Waiting[],
  afterErase: [] as Waiting[],
  booked: [] as Waiting[],
  everyone: [] as Waiting[],
  refsKept: false,
}
const refs = { persons: [] as string[], jobs: [] as string[] }

beforeAll(async () => {
  const { de } = await entities()
  await fakeHolder('working-time@1', { records: [] })
  const persons = await fakeHolder('employee@1', { records: WHO })
  refs.persons = persons.refs
  refs.jobs = (await fakeHolder('employment@1', { records: persons.refs.map((employee) => ({ employee, legalEntity: de, startDate: '2024-01-01' })) })).refs

  const csv = ['Email,Balance,Date', `ada${MAIL},"12,5",2026-12-31`, `cleo${MAIL},3,2026-12-31`, `dan${MAIL},-2,2026-12-31`].join('\n')
  seen.first = await imported('overtime.csv', csv)
  seen.again = (
    await (async () => {
      const file: FileRef = await hr.files.upload(new Blob([csv], { type: 'text/csv' }), { collection: 'importRuns', field: 'source', name: 'overtime.csv' })
      const run = await hr.action<Run>('importStart', { target: 'balances', file })
      await hr.action('importCheck', { run: run.id })
      await settle()
      return { checked: await hr.action<Run>('importStatus', { run: run.id, limit: 50 }) }
    })()
  ).checked
  seen.undone = await imported('later.csv', ['Email,Balance,Date', `ben${MAIL},8,2026-12-31`].join('\n'))
  seen.before = await waiting(seen.first.done.id)

  // HR undoes one import before Ben signs in; HR Core erases Cleo before she ever signs in.
  await hr.action('importUndo', { run: seen.undone.done.id })
  await settle()
  seen.afterUndo = await waiting(seen.undone.done.id)
  await persons.raise('erased', refs.persons[2]!)
  await settle()
  seen.afterErase = (await hr.collection('importWaits').list({ where: { employee: refs.persons[2]! }, limit: 5 })) as unknown as Waiting[]

  // Ada, Ben and Dan get their accounts (first sign-in); before Dan's balance is booked, HR books him another opening balance by hand.
  const accounts = [people.employee.id, people.manager.id, null, people.colleague.id]
  const again = await fakeHolder('employee@1', { records: WHO.map((p, i) => ({ ...p, ...(accounts[i] ? { account: accounts[i] } : {}) })) })
  seen.refsKept = again.refs.every((r, i) => r === refs.persons[i])
  await hr.action('bookAccount', { person: people.colleague.id, employment: refs.jobs[3]!, kind: 'opening', hours: 5, date: '2026-12-31', note: 'Typed in by HR' })
  for (const i of [0, 1, 3]) await again.raise('changed', refs.persons[i]!)
  await settle()
  seen.booked = await waiting(seen.first.done.id)
  seen.everyone = await waiting()
}, 60_000)

describe('opening balances imported before people sign in (personio-migration.md, F3)', () => {
  it('[S159] the balances of someone without an account are planned and kept, each row saying it waits; the same file again changes nothing', () => {
    expect(seen.first.checked.counts).toMatchObject({ create: 3 })
    expect(seen.first.checked.counts.failed ?? 0).toBe(0)
    expect(seen.first.checked.rows.map((r) => [r.line, r.status, r.reason])).toEqual([2, 3, 4].map((line) => [line, 'create', expect.stringMatching(/^Waits for the person’s Openbase account/)]))
    expect(seen.first.done.counts).toMatchObject({ created: 3 })
    expect(seen.first.done.rows.every((r) => /Waits for the person’s Openbase account/.test(r.reason ?? ''))).toBe(true)
    expect(seen.again.counts).toMatchObject({ skip: 3 })
    expect(seen.again.rows.every((r) => r.reason === 'Already waits for the person’s Openbase account')).toBe(true)
    expect(seen.before.map((w) => [w.line, w.named, w.state])).toEqual([
      [2, `ada${MAIL}`, 'waiting'],
      [3, `cleo${MAIL}`, 'waiting'],
      [4, `dan${MAIL}`, 'waiting'],
    ])
    expect(seen.before[0]!.values).toEqual({ hours: '12,5', date: '2026-12-31' })
  })

  it('[S159] the first sign-in books the opening balance with the import’s rules', async () => {
    expect(seen.refsKept).toBe(true)
    expect(await openings(refs.jobs[0]!)).toMatchObject([{ person: people.employee.id, hours: 12.5, date: '2026-12-31' }])
    expect(seen.booked.find((w) => w.line === 2)).toMatchObject({ state: 'booked' })
  })

  it('[S160] an import undone before the sign-in takes its waiting rows with it, and the sign-in books nothing', async () => {
    expect(seen.undone.done.counts).toMatchObject({ created: 1 })
    expect(seen.afterUndo).toEqual([])
    expect(await openings(refs.jobs[1]!)).toEqual([])
  })

  it('[S161] HR Core’s erasure of someone who never signed in removes their waiting rows for good', () => {
    expect(seen.afterErase).toEqual([])
    expect(seen.booked.find((w) => w.line === 3)).toBeUndefined()
  })

  it('[S162] a balance that no longer fits when the account comes is not booked, and the run shows why; HR sees it among what still needs them', async () => {
    const clash = seen.booked.find((w) => w.line === 4)
    expect(clash).toMatchObject({ state: 'failed' })
    expect(clash?.reason).toMatch(/another opening balance/)
    expect(await openings(refs.jobs[3]!)).toMatchObject([{ hours: 5 }])
    expect(seen.everyone.map((w) => [w.named, w.state])).toEqual([[`dan${MAIL}`, 'failed']])
  })

  it('[S163] undoing the run after the sign-in reverses the balance the app booked and removes the rows', async () => {
    await hr.action('importUndo', { run: seen.first.done.id })
    await settle()
    expect(await waiting(seen.first.done.id)).toEqual([])
    expect((await openings(refs.jobs[0]!)).some((b) => b.reverses)).toBe(true)
  })
})
