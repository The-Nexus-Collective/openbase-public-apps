import { createTestClient, fakeHolder, TEST_APPS } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import app from '../openbase.app'
import { assignmentOn, DEFAULTS, withPolicy } from '../shared/settings'
import { as, berlin, daysAgo, entities, hr, people, settle, type EntryRow } from './helpers'

/**
 * Policies for groups (§1, §3, §11). The member is this file's person; every
 * assignment here starts on a day long past and ends on that same day once the
 * test is done, so no other file's days fall under it.
 */
const member = () => as('member')
const leave = createTestClient(app, { app: 'caller' })
let job = ''

beforeAll(async () => {
  const { de } = await entities()
  const emp = (await fakeHolder('employee@1', { records: [{ firstName: 'Mia', lastName: 'Member', account: people.member.id }] })).refs[0]!
  job = (await fakeHolder('employment@1', { records: [{ employee: emp, legalEntity: de, startDate: '2020-01-01', personnelNumber: '5001' }] })).refs[0]!
  await fakeHolder('working-time@1', { records: [] })
})

let n = 0
async function underPolicy<T>(fields: Record<string, unknown>, work: () => Promise<T>): Promise<T> {
  const { id } = await hr.action<{ id: string }>('savePolicy', { name: `Policy ${Math.random().toString(36).slice(2)}`, ...fields })
  const from = daysAgo(400 + ++n)
  await hr.action('assignPolicy', { policy: id, people: [people.member.id], from })
  const [a] = (await hr.collection('assignments').list({ where: { person: people.member.id, from }, limit: 1 })) as unknown as { id: string }[]
  try {
    return await work()
  } finally {
    await hr.action('endAssignment', { id: a!.id, to: from })
  }
}

describe('policies', () => {
  it('[S78] a person without the clock and with a read-only timesheet records nothing; their manager corrects with a reason', async () => {
    const day = daysAgo(2)
    await underPolicy({ clock: false, timesheet: false, managersCorrect: true }, async () => {
      // The clock is not offered where the policy has none (Till, OPEN-274).
      expect((await member().action<{ items: { clock: boolean }[] }>('myEmployments', {})).items).toEqual([expect.objectContaining({ ref: job, clock: false })])
      await expect(member().action('clockIn', {})).rejects.toMatchObject({ status: 403 })
      await expect(member().action('saveEntry', { start: berlin(day, '08:00'), end: berlin(day, '09:00') })).rejects.toMatchObject({ status: 403 })
      await expect(as('manager').action('saveEntry', { person: people.member.id, start: berlin(day, '08:00'), end: berlin(day, '09:00') })).rejects.toMatchObject({ status: 400 })
      const made = await as('manager').action<{ id: string; state: string }>('saveEntry', { person: people.member.id, start: berlin(day, '08:00'), end: berlin(day, '09:00'), reason: 'Paper sheet from the warehouse' })
      expect(made.state).toBe('confirmed')
      expect(((await hr.collection('entries').get(made.id)) as unknown as EntryRow).changedBy).toBe(people.manager.id)
      await expect(as('colleague').action('saveEntry', { person: people.member.id, start: berlin(day, '10:00'), end: berlin(day, '11:00'), reason: 'Not mine' })).rejects.toMatchObject({ status: 403 })
    })
  })

  it('[S83][S84] the manager reads a member’s policy assignments, a colleague does not', async () => {
    await underPolicy({}, async () => {
      expect((await member().action<{ items: { clock: boolean }[] }>('myEmployments', {})).items).toEqual([expect.objectContaining({ ref: job, clock: true })])
      expect((await as('manager').collection('assignments').list({ where: { person: people.member.id }, limit: 50 })).length).toBeGreaterThan(0)
      expect(await as('colleague').collection('assignments').list({ where: { person: people.member.id }, limit: 50 })).toEqual([])
    })
  })

  it('[S79] where the policy says managers do not correct, only HR does', async () => {
    const day = daysAgo(3)
    await underPolicy({ managersCorrect: false }, async () => {
      await expect(as('manager').action('saveEntry', { person: people.member.id, start: berlin(day, '08:00'), end: berlin(day, '09:00'), reason: 'Fix' })).rejects.toMatchObject({ status: 403 })
    })
  })

  it('[S80] without an overtime account (the hourly paid) there is no balance and no time off in lieu', async () => {
    await hr.action('bookAccount', { person: people.member.id, employment: job, kind: 'opening', hours: 5, date: daysAgo(30), note: 'Go-live' })
    expect((await hr.action<{ items: { employment: string }[] }>('myBalances', { people: [people.member.id] })).items.map((b) => b.employment)).toContain(job)
    await hr.action('allowApp', { app: TEST_APPS.caller.id, allowed: true })
    await underPolicy({ account: false }, async () => {
      expect((await hr.action<{ items: { employment: string }[] }>('myBalances', { people: [people.member.id] })).items).toEqual([])
      await expect(leave.action('drawTimeOff', { employment: job, hours: 1, date: daysAgo(1), source: 'absence@1:leave:hourly' })).rejects.toMatchObject({ code: 'conflict' })
    })
  })

  it('[S81] editing one’s time while the clock runs stops the clock first', async () => {
    await member().action('clockIn', {})
    const day = daysAgo(5)
    await member().action('saveEntry', { start: berlin(day, '08:00'), end: berlin(day, '09:00') })
    expect(await member().collection('clocks').list({ limit: 5 })).toEqual([])
    await settle()
  })

  it('[S82] an assignment applies from its day until its last, then the legal entity’s settings again', () => {
    const rows = [{ person: 'p', policy: 'a', from: '2027-01-01', to: '2027-03-31' }]
    expect(assignmentOn(rows, 'p', '2026-12-31')).toBeNull()
    expect(assignmentOn(rows, 'p', '2027-02-01')?.policy).toBe('a')
    expect(assignmentOn(rows, 'p', '2027-04-01')).toBeNull()
    expect(withPolicy(DEFAULTS, { id: 'a', editDays: 3, clock: false, upperCap: null })).toMatchObject({ editDays: 3, clock: false, closeDay: 10, upperCap: null })
  })
})
