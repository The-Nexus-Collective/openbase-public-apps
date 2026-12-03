import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { berlin, entities, hr, people, settle } from './helpers'

/**
 * Overtime against HR Core's target hours (T11, T12, T14) and the period
 * booked when a month closes (T3), for the manager as an employee of the
 * German GmbH, whose time HR records and closes (nobody closes their own month) with two planned days last month. The fakes here are this
 * file's own; every other file sets HR Core again.
 */
type Balance = { employment: string; hours: number; booked: number; open: number }

const lastMonth = (() => {
  const d = new Date()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() - 1)
  return d.toISOString().slice(0, 7)
})()
const dayA = `${lastMonth}-03`
const dayB = `${lastMonth}-04`

let job = ''
beforeAll(async () => {
  const { de } = await entities()
  const location = (await fakeHolder('location@1', { records: [{ name: 'Berlin', country: 'DE', legalEntity: de, timeZone: 'Europe/Berlin' }] })).refs[0]!
  const employee = (await fakeHolder('employee@1', { records: [{ firstName: 'Mara', lastName: 'Manager', account: people.manager.id }] })).refs[0]!
  job = (await fakeHolder('employment@1', { records: [{ employee, legalEntity: de, location, startDate: `${lastMonth}-01`, personnelNumber: '1000' }] })).refs[0]!
  await fakeHolder('working-time@1', {
    records: [{ employment: job, validFrom: `${lastMonth}-01`, kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1 }],
    answers: {
      personDays: {
        result: {
          employment: job,
          from: `${lastMonth}-01`,
          to: `${lastMonth}-28`,
          total: 16,
          days: [
            { date: dayA, hours: 8, scheduled: 8, reason: 'working' },
            { date: dayB, hours: 8, scheduled: 8, reason: 'working' },
          ],
        },
      },
    },
  })
  // Ten hours on one planned day, seven on the other: two above target, one below.
  await hr.action('saveEntry', { person: people.manager.id, start: berlin(dayA, '07:00'), end: berlin(dayA, '17:30'), breakMinutes: 30, reason: 'Recorded from the paper sheet' })
  await hr.action('saveEntry', { person: people.manager.id, start: berlin(dayB, '08:00'), end: berlin(dayB, '15:30'), breakMinutes: 30, reason: 'Recorded from the paper sheet' })
  await settle()
})

const balance = async (): Promise<Balance | undefined> => (await hr.action<{ items: Balance[] }>('myBalances', { people: [people.manager.id] })).items.find((b) => b.employment === job)

describe('overtime against target hours', () => {
  it('[S68] the open overtime is the daily difference to HR Core’s target hours', async () => {
    expect(await balance()).toMatchObject({ hours: 1, booked: 0, open: 1 })
  })

  it('[S69] closing the month books its overtime once, and the balance stays the same', async () => {
    const [m] = (await hr.collection('months').list({ where: { person: people.manager.id, month: lastMonth }, limit: 5 })) as unknown as { id: string }[]
    await hr.action('closeMonth', { month: m!.id, reason: 'Payroll run' })
    const month = (await hr.collection('months').get(m!.id)) as unknown as { totals: { target: number; worked: number; overtime: number; balance: number } }
    expect(month.totals).toMatchObject({ target: 16, worked: 17, overtime: 1, balance: 1 })
    expect(await balance()).toMatchObject({ hours: 1, booked: 1, open: 0 })
    const periods = await hr.collection('account').list({ where: { employment: job, kind: 'period' }, limit: 5 })
    expect(periods).toHaveLength(1)
    await hr.action('reopenMonth', { month: m!.id, reason: 'Check' })
    expect(await balance()).toMatchObject({ hours: 1, booked: 0, open: 1 })
  })
})
