import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { addDays, lastOfMonth } from '../rules/core'
import { countedUntil } from '../server/recalc'
import { berlin, entities, hr, people, settle } from './helpers'

/**
 * The running month on a person's month by month (Till, OPEN-274): its
 * target and overtime count up to today, not against the whole month. This
 * file's HR Core: the manager works for the German GmbH with eight planned
 * hours on every day of the running month.
 */
type Line = { month: string; employment: string | null; state: string; target: number | null; worked: number; overtime: number }

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
const month = today.slice(0, 7)
const first = `${month}-01`
const last = lastOfMonth(first)
// A day of the running month that has passed: yesterday, or the first minute of today on the first.
const worked = today === first ? { day: today, start: '00:00', end: '00:01' } : { day: addDays(today, -1), start: '09:00', end: '10:00' }

let job = ''
beforeAll(async () => {
  const { de } = await entities()
  const location = (await fakeHolder('location@1', { records: [{ name: 'Berlin', country: 'DE', legalEntity: de, timeZone: 'Europe/Berlin' }] })).refs[0]!
  const employee = (await fakeHolder('employee@1', { records: [{ firstName: 'Mara', lastName: 'Manager', account: people.manager.id }] })).refs[0]!
  job = (await fakeHolder('employment@1', { records: [{ employee, legalEntity: de, location, startDate: '2020-01-01', personnelNumber: '1000' }] })).refs[0]!
  const days: { date: string; hours: number; scheduled: number; reason: string }[] = []
  for (let d = first; d <= last; d = addDays(d, 1)) days.push({ date: d, hours: 8, scheduled: 8, reason: 'working' })
  await fakeHolder('working-time@1', {
    records: [{ employment: job, validFrom: '2020-01-01', kind: 'fixed', weeklyHours: 56, daysPerWeek: 7, fte: 1 }],
    answers: { personDays: { result: { employment: job, from: first, to: last, total: days.length * 8, days } } },
  })
  await hr.action('saveEntry', { person: people.manager.id, start: berlin(worked.day, worked.start), end: berlin(worked.day, worked.end), reason: 'Recorded from the paper sheet' })
  await settle()
})

describe('the running month', () => {
  it('[S147] the running month counts its target and overtime up to today, today only what was worked; a past month counts whole', async () => {
    expect(countedUntil('2026-12', '2026-12-07')).toBe('2026-12-07')
    expect(countedUntil('2026-11', '2026-12-07')).toBe('2026-11-30')
    expect(countedUntil('2026-12', null)).toBe('2026-12-31')
    const items = (await hr.action<{ items: Line[] }>('monthHistory', { person: people.manager.id })).items
    const running = items.find((m) => m.month === month && m.employment === job)
    expect(running).toMatchObject({ state: 'open' })
    // Today is not over: it owes only what was worked on it so far, one minute on the first (OPEN-290).
    const sofar = (Number(today.slice(8, 10)) - 1) * 8 + (worked.day === today ? 0.02 : 0)
    expect(running!.target).toBe(sofar)
    // Against the whole month's target the overtime would be far below what was worked minus the target so far.
    expect(running!.overtime).toBeGreaterThanOrEqual(running!.worked - sofar - 0.01)
  })
})
