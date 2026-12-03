import { beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import type { PlannedDay } from '../rules/core'
import { countDays, countFrom, sameDays } from '../shared/counting'
import { company, hr, people, settle, type Company, type Made } from './helpers'

const day = (date: string, hours = 8, reason: PlannedDay['reason'] = 'working'): PlannedDay => ({ date, hours, scheduled: 8, reason }) as PlannedDay
const unit = { unit: 'days', halfDays: true } as const

describe('counting again (pure, a fixed day)', () => {
  it('keeps the days before the day it counts from and follows the new plan after', () => {
    const stored = countDays({ unit, plan: ['2041-03-04', '2041-03-05', '2041-03-06'].map((d) => day(d)), from: '2041-03-04', to: '2041-03-06', half: 'end', takes: true })
    expect(stored.map((d) => d.amount)).toEqual([1, 1, 0.5])
    const plan = [day('2041-03-05', 0, 'holiday'), day('2041-03-06')]
    const again = countFrom({ stored, unit, plan, start: '2041-03-04', end: '2041-03-06', half: 'end', takes: true, from: '2041-03-05' })
    expect(again.map((d) => [d.date, d.amount])).toEqual([['2041-03-04', 1], ['2041-03-05', 0], ['2041-03-06', 0.5]])
    expect(sameDays(again, stored)).toBe(false)
    expect(sameDays(countFrom({ stored, unit, plan: ['2041-03-05', '2041-03-06'].map((d) => day(d)), start: '2041-03-04', end: '2041-03-06', half: 'end', takes: true, from: '2041-03-05' }), stored)).toBe(true)
  })
})

let c: Company
beforeAll(async () => {
  c = await company()
})

/**
 * HR Core's working time again, the absence's two days answered as `hours` of `reason`. The nightly job runs as
 * the app, which only `personDays` answers (apps: true); `plannedHours` is a person's call.
 */
async function workingTime(hours: number, reason: string): Promise<void> {
  const days = ['2041-03-04', '2041-03-05'].map((date) => ({ date, hours, scheduled: 8, reason }))
  await fakeHolder('working-time@1', {
    records: [c.eEmployee, c.eManager, c.eColleague].map((employment) => ({ employment, validFrom: '2026-01-01', weeklyHours: 40, fullTimeHours: 40, fte: 1, daysPerWeek: 5, leaveEntitlement: 30 })),
    answers: {
      plannedHours: { result: { date: '2041-03-04', hours, scheduled: 8, reason } },
      personDays: { result: { employment: c.eEmployee, from: '2041-03-04', to: '2041-03-05', total: hours * 2, days } },
    },
  })
}

describe('counting again (L1, Till 2026-12-03)', () => {
  it('[S59] when HR Core’s planned days change, absences from today on are counted again, booked again with the reason, and HR is told', async () => {
    const made = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2041-03-04', endDate: '2041-03-05', person: people.employee.id })
    await settle()
    const net = async () => ((await hr.collection('ledger').list({ where: { absence: made.id }, limit: 50 })) as { amount: number }[]).reduce((s, e) => s + e.amount, 0)
    expect(await net()).toBe(-2)
    await workingTime(0, 'holiday')
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const a = (await hr.collection('absences').get(made.id)) as { amount: number; recountedAt: string | null }
    expect(a.amount).toBe(0)
    expect(a.recountedAt).toBeTruthy()
    expect(await net()).toBe(0)
    const notes = ((await hr.collection('ledger').list({ where: { absence: made.id }, limit: 50 })) as { note: string | null }[]).map((e) => e.note)
    expect(notes.some((n) => /Counted again/.test(n ?? ''))).toBe(true)
    expect((await hr.notifications.list({ limit: 100 })).items.some((n) => n.record.id === made.id)).toBe(true)
    await workingTime(8, 'working')
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    expect(await net()).toBe(-2)
  })
})
