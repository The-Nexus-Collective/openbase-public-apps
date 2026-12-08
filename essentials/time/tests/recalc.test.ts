import { fakeHolder } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { driftOf } from '../server/recalc'
import { berlin, daysAgo, entities, hr, people, settle } from './helpers'

/** Recalculation (T12, T14). This file's HR Core: the member works for the German GmbH. */
const lastMonth = (() => {
  const d = new Date()
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() - 1)
  return d.toISOString().slice(0, 7)
})()
const absentDay = `${lastMonth}-12`
const planned = `${lastMonth}-13`

let job = ''
beforeAll(async () => {
  const { de } = await entities()
  const emp = (await fakeHolder('employee@1', { records: [{ firstName: 'Mia', lastName: 'Member', account: people.member.id }] })).refs[0]!
  job = (await fakeHolder('employment@1', { records: [{ employee: emp, legalEntity: de, startDate: '2020-01-01', personnelNumber: '6001' }] })).refs[0]!
})

const plan = (hours: number) =>
  fakeHolder('working-time@1', {
    records: [{ employment: job, validFrom: '2020-01-01', kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1 }],
    answers: { personDays: { result: { employment: job, from: `${lastMonth}-01`, to: `${lastMonth}-28`, total: hours, days: [{ date: planned, hours, scheduled: 8, reason: 'working' }] } } },
  })

describe('recalculation', () => {
  it('[S85] an absence approved in Leave makes work on its day an exception', async () => {
    await plan(8)
    await hr.action('saveEntry', { person: people.member.id, start: berlin(absentDay, '08:00'), end: berlin(absentDay, '10:00'), reason: 'Called in during leave' })
    await settle()
    const leave = await fakeHolder('absence@1', {
      records: [{ person: people.member.id, employment: job, startDate: absentDay, endDate: absentDay, half: 'none', away: 'yes' }],
      answers: { days: { result: { days: [{ date: absentDay, share: 1, hours: 8, away: true }] } } },
    })
    await leave.raise('approved', leave.refs[0]!)
    await settle()
    const weeks = (await hr.collection('weeks').list({ where: { person: people.member.id }, limit: 50 })) as unknown as { reasons: { kind: string; date: string }[] }[]
    expect(weeks.flatMap((w) => w.reasons)).toContainEqual({ kind: 'absence-day', date: absentDay })
    await fakeHolder('absence@1', { records: [] })
  })

  it('[S86] after a closed month’s target changes in HR Core, the nightly run shows what would change; reopening clears it', async () => {
    await plan(8)
    await hr.action('saveEntry', { person: people.member.id, start: berlin(planned, '08:00'), end: berlin(planned, '16:00'), reason: 'From the paper sheet' })
    await settle()
    const [m] = (await hr.collection('months').list({ where: { person: people.member.id, month: lastMonth }, limit: 5 })) as unknown as { id: string }[]
    await hr.action('closeMonth', { month: m!.id, reason: 'Payroll run' })
    await plan(6)
    await hr.triggers.fire('recompute')
    await settle()
    const changed = (await hr.collection('months').get(m!.id)) as unknown as { drift: Record<string, { closed: number; now: number }> }
    expect(changed.drift.target).toEqual({ closed: 8, now: 6 })
    expect(changed.drift.overtime!.now - changed.drift.overtime!.closed).toBe(2)
    await hr.action('reopenMonth', { month: m!.id, reason: 'Target corrected in HR Core' })
    expect(((await hr.collection('months').get(m!.id)) as unknown as { drift: unknown }).drift ?? null).toBeNull()
  })

  it('[S135] the nightly run takes a changed target from HR Core into an open day, each employment in a run of its own', async () => {
    const day = daysAgo(5)
    const target = (hours: number) =>
      fakeHolder('working-time@1', {
        records: [{ employment: job, validFrom: '2020-01-01', kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1 }],
        answers: { personDays: { result: { employment: job, from: day, to: day, total: hours, days: [{ date: day, hours, scheduled: 8, reason: 'working' }] } } },
      })
    await target(8)
    // In the evening: another file records the member's morning of the same day.
    await hr.action('saveEntry', { person: people.member.id, start: berlin(day, '18:00'), end: berlin(day, '20:00'), reason: 'From the paper sheet' })
    await settle()
    const dayOf = async () => ((await hr.collection('days').list({ where: { person: people.member.id, date: day }, limit: 5 })) as unknown as { plannedHours: number }[])[0]
    expect(await dayOf()).toMatchObject({ plannedHours: 8 })
    await target(6)
    await hr.triggers.fire('recompute')
    await settle()
    expect(await dayOf()).toMatchObject({ plannedHours: 6 })
    const runs = await hr.triggers.runs({ trigger: 'recomputeOne', limit: 50 })
    expect(runs.some((r) => r.status === 'done')).toBe(true)
  })

  it('[S87] only figures that differ are listed', () => {
    expect(driftOf({ target: 8, worked: 8, overtime: 0 }, { target: 8, worked: 8, overtime: 0 })).toBeNull()
    expect(driftOf({ target: 8, worked: 8, overtime: 0 }, { target: 8, worked: 9, overtime: 1 })).toEqual({ worked: { closed: 8, now: 9 }, overtime: { closed: 0, now: 1 } })
  })
})
