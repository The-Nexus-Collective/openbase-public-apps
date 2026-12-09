import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { berlin, entities, hr, people, settle } from './helpers'

/**
 * A person HR Core erases (OPEN-263): the member worked for the German GmbH
 * until June 2025. The fakes here are this file's own; every other file sets
 * HR Core again.
 */
const PAST = '2023-07-03'
const KEPT = '2025-06-02'

let employee = ''
let employment = ''
let employees: Awaited<ReturnType<typeof fakeHolder>>

let site = ''
let de = ''

beforeAll(async () => {
  de = (await entities()).de
  site = (await fakeHolder('location@1', { records: [{ name: 'Berlin', country: 'DE', legalEntity: de, timeZone: 'Europe/Berlin' }] })).refs[0]!
  employees = await fakeHolder('employee@1', { records: [{ firstName: 'Erik', lastName: 'Erased', account: people.member.id }] })
  employee = employees.refs[0]!
  const employments = await fakeHolder('employment@1', { records: [{ employee, legalEntity: de, location: site, startDate: '2020-01-01', exitDate: '2025-06-30', personnelNumber: '1077' }] })
  employment = employments.refs[0]!
  await fakeHolder('working-time@1', { records: [] })
})

const daysOf = async (date: string) => hr.collection('days').list({ where: { person: people.member.id, date }, limit: 5 })

describe('a person HR Core erases (OPEN-263)', () => {
  it('[S140] Time deletes the workday past its retention and the flag, keeps the one still under it, and records both', async () => {
    // The nightly run keeps what the ended employment's retention needs, years before HR Core may delete it.
    await hr.triggers.fire('retention')
    await settle()
    expect(await hr.collection('leavers').list({ where: { employment }, limit: 1 })).toMatchObject([{ employee, person: people.member.id, exitDate: '2025-06-30' }])

    for (const day of [PAST, KEPT]) await hr.action('saveEntry', { person: people.member.id, start: berlin(day, '13:00'), end: berlin(day, '17:00'), reason: 'From the archive' })
    await hr.action('setFlag', { person: people.member.id, kind: 'under-18', from: '2020-01-01', to: '2020-12-31' })
    await settle()
    expect(await daysOf(PAST)).toHaveLength(1)
    expect(await daysOf(KEPT)).toHaveLength(1)

    // HR Core deletes the employments before it erases the person; only the name stays until the next day.
    await fakeHolder('employment@1', { records: [] })
    await employees.raise('erased', employee)
    await settle()

    expect(await daysOf(PAST)).toEqual([])
    expect(await daysOf(KEPT)).toHaveLength(1)
    expect(await hr.collection('flags').list({ where: { person: people.member.id, kind: 'under-18' }, limit: 5 })).toEqual([])
    const [erasure] = await hr.collection('erasures').list({ where: { employee }, limit: 1 })
    // Other files' records of the member count too: at least this test's. Both entries stay for now, as the collection keeps
    // every entry two years from its creation; the nightly run deletes the past one then.
    const removed = erasure?.removed as Record<string, number>
    const kept = erasure?.kept as Record<string, number>
    expect(erasure?.event).toBe('erased')
    for (const name of ['days', 'months', 'flags']) expect(removed[name]).toBeGreaterThanOrEqual(1)
    for (const name of ['days', 'months']) expect(kept[name]).toBeGreaterThanOrEqual(1)
    expect(kept.entries).toBeGreaterThanOrEqual(2)
    expect((erasure?.keptUntil as string) >= '2025-06-30').toBe(true)
    // What stays keeps its retention: Time still knows the employment's legal entity and dates.
    expect(await hr.collection('leavers').list({ where: { employment }, limit: 1 })).toHaveLength(1)
  }, 120_000)
})
