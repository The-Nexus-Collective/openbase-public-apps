import { createTestClient, TEST_APPS } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { as, daysAgo, hr, hrCore, people } from './helpers'

/** Leave, calling as itself (overtime-account@1 draw and release). */
const leave = createTestClient(app, { app: 'caller' })
const LEAVE = TEST_APPS.caller

type Balance = { person: string; employment: string; hours: number; booked: number; open: number; floor: number }

let job: Awaited<ReturnType<typeof hrCore>>
beforeAll(async () => {
  job = await hrCore()
  await hr.action('bookAccount', { person: people.employee.id, employment: job.employeeJob, kind: 'opening', hours: 12, date: daysAgo(200), note: 'Balance from Personio at go-live' })
})

const balance = async (persona: Parameters<typeof as>[0], person: string): Promise<number | undefined> => {
  const { items } = await as(persona).action<{ items: Balance[] }>('myBalances', { people: [person] })
  return items.find((b) => b.employment === job.employeeJob)?.hours
}

describe('the overtime account', () => {
  it('[S46][S47] HR books an opening balance; the person and the manager read it, a colleague does not', async () => {
    expect(await balance('employee', people.employee.id)).toBe(12)
    expect(await balance('manager', people.employee.id)).toBe(12)
    // HR books on the employment by its legal entity's name, not a number, when a person has several.
    const read = await hr.action<{ items: (Balance & { legalEntityName: string })[] }>('myBalances', { people: [people.employee.id] })
    expect(read.items.find((b) => b.employment === job.employeeJob)?.legalEntityName).toBe('Acme GmbH')
    expect((await as('colleague').action<{ items: Balance[] }>('myBalances', { people: [people.employee.id] })).items).toEqual([])
    expect(await as('colleague').collection('account').list({ where: { person: people.employee.id }, limit: 5 })).toEqual([])
  })
})

describe('the overtime account', () => {
  beforeAll(async () => {
    await hr.action('bookAccount', { person: people.employee.id, employment: job.employeeJob, kind: 'payout', hours: -4, date: daysAgo(40), factor: 1.25, note: 'Paid in November' })
    await hr.action('allowApp', { app: LEAVE.id, allowed: true })
  })

  it('[S48] one opening balance per account, payouts take hours with their factor', async () => {
    await expect(hr.action('bookAccount', { person: people.employee.id, employment: job.employeeJob, kind: 'opening', hours: 3, date: daysAgo(150), note: 'Twice' })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('bookAccount', { person: people.employee.id, employment: job.employeeJob, kind: 'payout', hours: -4, date: daysAgo(40), note: 'Paid in November' })).rejects.toMatchObject({ status: 400, issues: [expect.stringContaining('factor')] })
    expect(await balance('employee', people.employee.id)).toBe(8)
    await expect(as('employee').action('bookAccount', { person: people.employee.id, employment: job.employeeJob, kind: 'adjustment', hours: 40, date: daysAgo(40), note: 'More please' })).rejects.toMatchObject({ status: 403 })
  })

  it('[S49][S54][S98][S104] Leave draws time off in lieu only once HR allows it, once per absence, never below the floor', async () => {
    const input = { employment: job.employeeJob, hours: 5, date: daysAgo(-3), source: 'absence@1:leave:a1' }
    await hr.action('allowApp', { app: LEAVE.id, allowed: false })
    await expect(leave.action('drawTimeOff', input)).rejects.toMatchObject({ status: 403 })
    await hr.action('allowApp', { app: LEAVE.id, allowed: true })
    const first = await leave.action<{ id: string; balance: number }>('drawTimeOff', input)
    expect(first.balance).toBe(3)
    const mine = (await as('employee').action<{ items: { employment: string; upcoming: number }[] }>('myBalances', {})).items
    expect(mine.find((b) => b.employment === job.employeeJob)?.upcoming).toBe(5)
    expect((await leave.action<{ id: string }>('drawTimeOff', input)).id).toBe(first.id)
    await expect(leave.action('drawTimeOff', { ...input, hours: 10, source: 'absence@1:leave:a2' })).rejects.toMatchObject({ code: 'conflict' })
    expect(await leave.action('accountBalance', { employment: job.employeeJob })).toMatchObject({ hours: 3, floor: 0 })
    expect(await leave.action('accountBalance', { employment: job.employeeJob, hours: 2 })).toMatchObject({ hours: 3, floor: 0, cost: 2 })
    expect(await leave.action('accountBalance', { employment: job.colleagueJob, hours: 3, by: 'employer' })).toMatchObject({ cost: 2 })
    expect(await leave.action('accountBalance', { employment: job.colleagueJob, hours: 3, by: 'person' })).toMatchObject({ cost: 3 })
    expect(await leave.action('accountBalance', { employment: job.employeeJob })).not.toHaveProperty('cost')
    await expect(as('employee').action('drawTimeOff', input)).rejects.toMatchObject({ status: 403 })
  })

  it('[S50] a cancelled absence gives its time off back', async () => {
    await leave.action('drawTimeOff', { employment: job.employeeJob, hours: 5, date: daysAgo(-3), source: 'absence@1:leave:a1' })
    expect(await leave.action('releaseTimeOff', { source: 'absence@1:leave:a1' })).toEqual({ released: true })
    expect(await leave.action('releaseTimeOff', { source: 'absence@1:leave:a1' })).toEqual({ released: false })
    expect(await balance('employee', people.employee.id)).toBe(8)
  })

  it('[S51] HR reverses a wrong correction; it stays in the history', async () => {
    const { id } = await hr.action<{ id: string }>('bookAccount', { person: people.employee.id, employment: job.employeeJob, kind: 'adjustment', hours: 100, date: daysAgo(20), note: 'Typo' })
    expect(await balance('employee', people.employee.id)).toBe(108)
    await hr.action('reverseBooking', { id, note: 'Meant 10' })
    expect(await balance('employee', people.employee.id)).toBe(8)
    expect((await hr.collection('account').list({ where: { employment: job.employeeJob, kind: 'adjustment' }, limit: 5 })).length).toBe(2)
  })

  it('[S52] HR sees which apps may draw time off, and stops one', async () => {
    const { items } = await hr.action<{ items: { id: string; allowed: boolean }[] }>('drawingApps', {})
    expect(items.find((a) => a.id === LEAVE.id)).toMatchObject({ allowed: true })
    await hr.action('allowApp', { app: LEAVE.id, allowed: false })
    await expect(leave.action('accountBalance', { employment: job.employeeJob })).rejects.toMatchObject({ status: 403 })
    await hr.action('allowApp', { app: LEAVE.id, allowed: true })
  })
})
