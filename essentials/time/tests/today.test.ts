import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { addDays } from '../rules/core'
import { berlin, entities, hr, people, settle } from './helpers'

/**
 * A day that is not over owes nothing yet (OPEN-290): counted from the
 * morning, today's whole target stood on every German account as a deficit
 * before anyone could work, with a warning to every manager. This file's HR
 * Core: the manager works for the German GmbH in Berlin with eight planned
 * hours on the day before yesterday, yesterday and today.
 */
type Balance = { employment: string; hours: number; open: number; findings: { rule: string; data: Record<string, number> }[] }

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const yesterday = addDays(today, -1)
const dayBefore = addDays(today, -2)

let job = ''
beforeAll(async () => {
  const { de } = await entities()
  const location = (await fakeHolder('location@1', { records: [{ name: 'Berlin', country: 'DE', legalEntity: de, timeZone: 'Europe/Berlin' }] })).refs[0]!
  const employee = (await fakeHolder('employee@1', { records: [{ firstName: 'Mara', lastName: 'Manager', account: people.manager.id }] })).refs[0]!
  job = (await fakeHolder('employment@1', { records: [{ employee, legalEntity: de, location, startDate: dayBefore, personnelNumber: '1000' }] })).refs[0]!
  const days = [dayBefore, yesterday, today].map((date) => ({ date, hours: 8, scheduled: 8, reason: 'working' }))
  await fakeHolder('working-time@1', {
    records: [{ employment: job, validFrom: dayBefore, kind: 'fixed', weeklyHours: 56, daysPerWeek: 7, fte: 1 }],
    answers: { personDays: { result: { employment: job, from: dayBefore, to: today, total: 24, days } } },
  })
  await hr.action('saveEntry', { person: people.manager.id, start: berlin(yesterday, '08:00'), end: berlin(yesterday, '16:30'), breakMinutes: 30, reason: 'Recorded from the paper sheet' })
  await settle()
})

describe('the day that is not over', () => {
  it('[S157] today’s target counts once the day is over; a past day’s deficit still counts, with its warning', async () => {
    const balance = (await hr.action<{ items: Balance[] }>('myBalances', { people: [people.manager.id] })).items.find((b) => b.employment === job)
    expect(balance).toMatchObject({ hours: -8, open: -8 })
    expect(balance!.findings.filter((f) => f.rule === 'time.balance-below-floor')).toEqual([expect.objectContaining({ data: { hours: -8, limit: 0 } })])
  })
})
