import { beforeAll, describe, expect, it } from 'vitest'
import { berlin, daysAgo, hr, hrCore, people, settle, warsaw } from './helpers'

beforeAll(async () => {
  await hrCore()
})

const failedSince = async (since: string) =>
  (await hr.triggers.runs({ limit: 200 })).filter((r) => r.createdAt >= since && r.status === 'failed').map((r) => ({ trigger: r.trigger, error: r.error }))

describe('many entries at the same moment (OPEN-227)', () => {
  it('[S127] a dozen entries saved at once on neighbouring days: every workday is counted and no trigger run fails', async () => {
    const since = new Date().toISOString()
    const days = Array.from({ length: 12 }, (_, i) => daysAgo(130 - i))
    // HR enters them for the person, as a seed or an import does: each starts its own trigger, and their days overlap.
    await Promise.all(days.map((day) => hr.action('saveEntry', { person: people.employee.id, start: berlin(day, '08:00'), end: berlin(day, '16:30'), breakMinutes: 30, reason: 'Paper timesheets' })))
    await settle()
    expect(await failedSince(since)).toEqual([])
    const stored = await hr.collection('days').list({ where: { person: people.employee.id, date: { gte: days[0]!, lte: days.at(-1)! } }, limit: 50 })
    const worked = stored.filter((d) => !d.missing)
    expect(worked.map((d) => d.date).sort()).toEqual(days)
    expect(worked.every((d) => d.workedMinutes === 480)).toBe(true)
  })
})

describe('the nightly sync of the months for payroll (OPEN-227)', () => {
  it('[S128] with more than 50 months it brings every payroll record in step and does not fail', async () => {
    // One entry in each month from January 2023: 24 months of the German employment and 30 of the Polish one.
    const month = (i: number) => `${2023 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
    const saves = [
      ...Array.from({ length: 24 }, (_, i) => ({ person: people.employee.id, start: berlin(`${month(i)}-14`, '09:00'), end: berlin(`${month(i)}-14`, '12:00') })),
      ...Array.from({ length: 30 }, (_, i) => ({ person: people.colleague.id, start: warsaw(`${month(i)}-14`, '09:00'), end: warsaw(`${month(i)}-14`, '12:00') })),
    ]
    // Six at a time: one by one, the platform's test run takes longer than a test may.
    for (let i = 0; i < saves.length; i += 6) await Promise.all(saves.slice(i, i + 6).map((save) => hr.action('saveEntry', { ...save, reason: 'Archive' })))
    await settle()
    const { runId } = await hr.triggers.fire('syncPayrollMonths')
    await settle()
    const ran = (await hr.triggers.runs({ trigger: 'syncPayrollMonths', limit: 20 })).find((r) => r.id === runId)
    expect(ran).toMatchObject({ status: 'done' })
    const held = await hr.collection('payrollMonths').list({ where: { month: { gte: month(0), lte: month(29) } }, limit: 200 })
    const missing = (person: string, n: number) => Array.from({ length: n }, (_, i) => month(i)).filter((m) => !held.some((p) => p.person === person && p.month === m))
    expect(missing(people.employee.id, 24)).toEqual([])
    expect(missing(people.colleague.id, 30)).toEqual([])
  }, 180_000)
})
