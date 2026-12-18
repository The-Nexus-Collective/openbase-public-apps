import { beforeAll, describe, expect, it } from 'vitest'
import { OpenBaseError } from '@openbase/app-sdk/server'
import { createSettings, type Facts } from '../rules/core'
import type { LeavePack } from '../rules/leave'
import { neutralPack } from '../rules/neutral'
import { syncAccount, type AccountState } from '../server/account'
import type { Employment } from '../server/hr'
import type { Absence, Ctx } from '../server/model'
import { company, hr, people, settle, type Company, type Made } from './helpers'

const facts: Facts = {
  employment: 'e',
  legalEntity: 'le',
  country: 'XX',
  start: '2025-01-01',
  exit: null,
  lastWorkingDay: null,
  relationship: 'employee',
  collectiveAgreement: null,
  workingTime: [{ from: '2025-01-01', to: null, kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1, contractualLeave: 20 }],
  leaveSeniority: null,
  flags: [],
  previous: {},
  settings: createSettings([]),
}

const pack: LeavePack = { ...neutralPack, country: 'XX', entitlement: ({ year }) => [{ year, on: `${year}-01-01`, amount: 20, kind: 'annual', rule: 'xx.grant', keys: [] }] }
const employment: Employment = { ref: 'e', employee: 'p', legalEntity: 'le', start: '2025-01-01', exit: null, lastWorkingDay: null, relationship: 'employee', collectiveAgreement: null, location: null, team: null, leaveSeniorityFrom: null, seniorityMasked: false }

/** 1 July 2026 plus `n` days. */
const july = (n: number) => new Date(Date.UTC(2026, 6, 1 + n)).toISOString().slice(0, 10)

const absence = (id: string, from: number, n: number): Absence =>
  ({
    id,
    state: 'approved',
    type: 'vacation',
    startDate: july(from),
    endDate: july(from + n - 1),
    amount: n,
    days: Array.from({ length: n }, (_, i) => ({ date: july(from + i), share: 1, hours: 8, amount: 1 })),
  }) as unknown as Absence

type Posted = AccountState['posted'][number]

/**
 * The two collections a sync writes, as the platform keeps them: `accountSyncs` with its unique employment and a
 * version that moves with each `book`, refused at another version; the ledger only through `book`'s entries.
 */
function store() {
  const syncs: { id: string; version: number; employment: string; employee?: string }[] = []
  const ledger: Posted[] = []
  let books = 0
  const collection = (name: string) => {
    if (name !== 'accountSyncs') throw new Error(`the sync writes the ledger only through accountSyncs, not ${name}`)
    return {
      list: async ({ where }: { where: { employment: string } }) => syncs.filter((s) => s.employment === where.employment).map((s) => ({ ...s })),
      insert: async (data: { employment: string; employee?: string }) => {
        if (syncs.some((s) => s.employment === data.employment)) throw new OpenBaseError(409, 'conflict', 'unique: employment')
        const row = { id: `sync-${syncs.length + 1}`, version: 1, employment: data.employment, employee: data.employee }
        syncs.push(row)
        return { ...row }
      },
      transition: async (id: string, name: string, opts: { expectedVersion: number; entries: { reverse?: string; data: Record<string, unknown> }[] }) => {
        const row = syncs.find((s) => s.id === id)
        if (!row || name !== 'book' || row.version !== opts.expectedVersion) throw new OpenBaseError(409, 'conflict', 'Record not found or changed')
        if (opts.entries.length > 20) throw new OpenBaseError(400, 'invalid', 'at most 20 entries')
        for (const e of opts.entries) {
          if (e.reverse) {
            const original = ledger.find((x) => x.id === e.reverse)!
            ledger.push({ ...original, id: `l${ledger.length + 1}`, amount: -original.amount, reverses: original.id })
          } else {
            const d = e.data as Omit<Posted, 'id' | 'reverses'>
            ledger.push({ id: `l${ledger.length + 1}`, year: d.year, part: d.part, kind: d.kind, amount: d.amount, label: d.label ?? null, rule: d.rule ?? null, absence: d.absence ?? null, on: d.on ?? null, reverses: null })
          }
        }
        row.version++
        books++
        return { ...row }
      },
    }
  }
  const ctx = { db: { collection } } as unknown as Ctx
  return { ctx, ledger, books: () => books }
}

const stateWith = (ledger: Posted[], absences: Absence[]): AccountState => ({
  employment,
  facts,
  pack,
  unit: { unit: 'days', halfDays: true },
  yearStart: '01-01',
  posted: ledger.map((e) => ({ ...e })),
  absences,
  policies: [],
  types: [],
  notices: [],
  sick: [],
  reductions: [],
  today: '2026-06-01',
})

const bookedFor = (ledger: Posted[], id: string) => ledger.filter((e) => e.absence === id).reduce((s, e) => s + e.amount, 0)

describe('two syncs of one account at the same moment (OPEN-199)', () => {
  it('the second sync to book finds the account moved, reads it again and books only what is missing', async () => {
    const { ctx, ledger, books } = store()
    const absences = [absence('rest', 20, 4)]
    // Sync A reads the account and waits before it books; sync B reads the same account and books first.
    let readA!: () => void
    const aRead = new Promise<void>((resolve) => (readA = resolve))
    let goA!: () => void
    const aGo = new Promise<void>((resolve) => (goA = resolve))
    let loadsA = 0
    const a = syncAccount(ctx, employment, 'p', async () => {
      const state = stateWith(ledger, absences)
      if (++loadsA === 1) {
        readA()
        await aGo
      }
      return state
    })
    await aRead
    const b = await syncAccount(ctx, employment, 'p', async () => stateWith(ledger, absences))
    expect(b.posted).toBe(ledger.length)
    expect(bookedFor(ledger, 'rest')).toBe(-4)
    goA()
    // Without the version A would book what it read as missing: the rest's days and the grants a second time.
    expect(await a).toEqual({ posted: 0, reversed: 0 })
    expect(loadsA).toBe(2)
    expect(bookedFor(ledger, 'rest')).toBe(-4)
    expect(ledger.length).toBe(b.posted)
    expect(books()).toBe(1)
  })

  it('more entries than one transition takes are booked in turns, each at the version the last one left', async () => {
    const { ctx, ledger, books } = store()
    const absences = Array.from({ length: 24 }, (_, i) => absence(`a${i}`, 2 * i, 1))
    const res = await syncAccount(ctx, employment, 'p', async () => stateWith(ledger, absences))
    expect(res.posted).toBe(ledger.length)
    expect(res.posted).toBeGreaterThan(20)
    expect(books()).toBe(Math.ceil(res.posted / 20))
    for (const a of absences) expect(bookedFor(ledger, a.id)).toBe(-1)
    expect(await syncAccount(ctx, employment, 'p', async () => stateWith(ledger, absences))).toEqual({ posted: 0, reversed: 0 })
  })

  it('a sync refused again and again stops after five readings and says so; it books nothing it read', async () => {
    const { ctx, ledger } = store()
    let loads = 0
    // Each time it has read the account, another sync books first.
    const res = syncAccount(ctx, employment, 'p', async () => {
      const state = stateWith(ledger, [absence('x', 5, 2)])
      loads++
      await syncAccount(ctx, employment, 'p', async () => stateWith(ledger, [absence(`y${loads}`, 20 + loads, 1)]))
      return state
    })
    await expect(res).rejects.toMatchObject({ status: 409 })
    expect(loads).toBe(5)
    expect(bookedFor(ledger, 'x')).toBe(0)
  })
})

describe('account syncs on the platform', () => {
  let c: Company
  beforeAll(async () => {
    c = await company()
  })

  it('[S73] two absences booked at once and HR recalculating at the same moment: each absence takes its days once', async () => {
    const [first, second] = await Promise.all([
      hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2041-04-08', endDate: '2041-04-11', person: people.employee.id }),
      hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2041-04-15', endDate: '2041-04-16', person: people.employee.id }),
      hr.action('recalculate', { employment: c.eEmployee }),
    ])
    await settle()
    const taken = async (id: string) => ((await hr.collection('ledger').list({ where: { absence: id }, limit: 50 })) as { amount: number }[]).reduce((s, e) => s + e.amount, 0)
    expect(first.amount).toBe(4)
    expect(await taken(first.id)).toBe(-4)
    expect(await taken(second.id)).toBe(-second.amount)
    // A sync of an account in line finds nothing to book or take back.
    const entries = async () => (await hr.collection('ledger').list({ where: { employment: c.eEmployee }, limit: 500 })).length
    const before = await entries()
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    expect(await entries()).toBe(before)
  })

  it('[S74] HR for leave cannot book through the sync record: only the app books the account with it', async () => {
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const [sync] = (await hr.collection('accountSyncs').list({ where: { employment: c.eEmployee }, limit: 1 })) as { id: string; version: number }[]
    expect(sync).toBeTruthy()
    const count = async () => (await hr.collection('ledger').list({ where: { employment: c.eEmployee }, limit: 500 })).length
    const before = await count()
    const entry = { person: people.employee.id, employment: c.eEmployee, account: 'annual', year: 2041, part: 'statutory', kind: 'adjustment', amount: 5, unit: 'days', note: 'Not through the sync' }
    await expect(hr.collection('accountSyncs').transition(sync!.id, 'book', { expectedVersion: sync!.version, entries: [{ collection: 'ledger', data: entry }] })).rejects.toMatchObject({ status: 403 })
    expect(await count()).toBe(before)
  })
})
