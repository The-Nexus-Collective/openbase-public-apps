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
    // What stays keeps its retention: Time still knows the employment's legal entity and dates, but no more whose it was.
    const stripped = { employment, legalEntity: de, exitDate: '2025-06-30' }
    const named = (row: Record<string, unknown> | undefined) => ({ employee: row?.employee ?? null, person: row?.person ?? null })
    const [row] = await hr.collection('leavers').list({ where: { employment }, limit: 1 })
    expect(row).toMatchObject(stripped)
    expect(named(row)).toEqual({ employee: null, person: null })
    expect(row?.erasedOn).toBeTruthy()

    // A later night, even where HR Core still lists the employment (after `reduced`), never names the person again;
    // the row stays while the employment's working-time records do.
    await fakeHolder('employment@1', { records: [{ employee, legalEntity: de, location: site, startDate: '2020-01-01', exitDate: '2025-06-30', personnelNumber: '1077' }] })
    await hr.triggers.fire('retention')
    await settle()
    const [later] = await hr.collection('leavers').list({ where: { employment }, limit: 1 })
    expect(later).toMatchObject(stripped)
    expect(named(later)).toEqual({ employee: null, person: null })
  })

  it('[S145] with no working-time record left, nothing of the ended employment stays, not even on a later night', async () => {
    const guests = await fakeHolder('employee@1', { records: [{ firstName: 'Greta', lastName: 'Gone', account: people.guest.id }] })
    const guest = guests.refs[0]!
    const ended = { employee: guest, legalEntity: de, location: site, startDate: '2021-01-01', exitDate: '2024-03-31', personnelNumber: '1143' }
    const job = (await fakeHolder('employment@1', { records: [ended] })).refs[0]!
    await hr.triggers.fire('retention')
    await settle()
    expect(await hr.collection('leavers').list({ where: { employment: job }, limit: 1 })).toHaveLength(1)
    await hr.action('setFlag', { person: people.guest.id, kind: 'under-18', from: '2021-01-01', to: '2021-12-31' })
    await settle()

    await guests.raise('reduced', guest)
    await settle()
    expect(await hr.collection('leavers').list({ where: { employment: job }, limit: 1 })).toEqual([])
    expect(await hr.collection('flags').list({ where: { person: people.guest.id, kind: 'under-18' }, limit: 5 })).toEqual([])
    const [erasure] = await hr.collection('erasures').list({ where: { employee: guest }, limit: 1 })
    expect(erasure?.event).toBe('reduced')
    expect(erasure?.keptUntil ?? null).toBeNull()

    // HR Core keeps the reduced person's employment: the nightly run does not take it up again.
    await hr.triggers.fire('retention')
    await settle()
    expect(await hr.collection('leavers').list({ where: { employment: job }, limit: 1 })).toEqual([])
  })

  it('[S146] an account goes as a whole once HR Core erased the person and every booking is past the retention, else it stays as a whole', async () => {
    const someone = await fakeHolder('employee@1', { records: [{ firstName: 'Anna', lastName: 'Account', account: people.colleague.id }] })
    const anna = someone.refs[0]!
    const older = { employee: anna, legalEntity: de, location: site, startDate: '2023-02-01', exitDate: '2023-09-30', personnelNumber: '1144' }
    const newer = { employee: anna, legalEntity: de, location: site, startDate: '2023-10-01', exitDate: '2025-12-31', personnelNumber: '1145' }
    const [gone, kept] = (await fakeHolder('employment@1', { records: [older, newer] })).refs as [string, string]
    await hr.triggers.fire('retention')
    await settle()
    const book = (employment: string, kind: 'opening' | 'payout', hours: number, date: string) =>
      hr.action('bookAccount', { person: people.colleague.id, employment, kind, hours, date, note: 'S144', ...(kind === 'payout' ? { factor: 1 } : {}) })
    await book(gone, 'opening', 12, '2023-07-03')
    await book(gone, 'payout', -12, '2023-09-29')
    await book(kept, 'opening', 5, '2023-10-02')
    await book(kept, 'payout', -5, '2025-12-31')
    const account = (employment: string) => hr.collection('account').list({ where: { employment }, limit: 10 })

    await someone.raise('erased', anna)
    await settle()

    expect(await account(gone)).toEqual([])
    expect(await account(kept)).toHaveLength(2)
    const [erasure] = await hr.collection('erasures').list({ where: { employee: anna }, limit: 1 })
    expect(erasure?.removed).toMatchObject({ account: 2 })
    expect(erasure?.kept).toMatchObject({ account: 2 })
    expect((erasure?.keptUntil as string) >= '2025-12-31').toBe(true)
    const [row] = await hr.collection('leavers').list({ where: { employment: kept }, limit: 1 })
    expect(row).toMatchObject({ employment: kept, exitDate: '2025-12-31' })
    expect({ employee: row?.employee ?? null, person: row?.person ?? null }).toEqual({ employee: null, person: null })
  })

  it('[S156] what the platform still keeps two years from its creation stays, and the erasure record names the day it goes', async () => {
    const someone = await fakeHolder('employee@1', { records: [{ firstName: 'Lena', lastName: 'Late', account: people.employee.id }] })
    const lena = someone.refs[0]!
    const job = (await fakeHolder('employment@1', { records: [{ employee: lena, legalEntity: de, location: site, startDate: '2022-01-01', exitDate: '2024-03-31', personnelNumber: '1156' }] })).refs[0]!
    await hr.triggers.fire('retention')
    await settle()
    const inTwoYears = () => {
      const d = new Date()
      d.setUTCFullYear(d.getUTCFullYear() + 2)
      return d.toISOString().slice(0, 10)
    }
    const from = inTwoYears()
    await hr.action('bookAccount', { person: people.employee.id, employment: job, kind: 'opening', hours: 8, date: '2023-05-02', note: 'S156' })
    await hr.action('saveEntry', { person: people.employee.id, start: berlin('2023-05-08', '08:00'), end: berlin('2023-05-08', '12:00'), reason: 'Recorded late' })
    await settle()

    await someone.raise('reduced', lena)
    await settle()
    const until = inTwoYears()

    expect(await hr.collection('account').list({ where: { employment: job }, limit: 5 })).toHaveLength(1)
    const [erasure] = await hr.collection('erasures').list({ where: { employee: lena }, limit: 1 })
    expect(erasure?.kept).toMatchObject({ account: 1 })
    expect((erasure?.kept as Record<string, number>).entries).toBeGreaterThanOrEqual(1)
    const retainedUntil = erasure?.retainedUntil as string
    expect(retainedUntil >= from && retainedUntil <= until).toBe(true)
  })
})
