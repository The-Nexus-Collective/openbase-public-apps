import { createTestClient, fakeHolder, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'
import { localDay } from '../shared/day'

export const hr = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE
/** Another app of the workspace calling as itself, e.g. Time asking absence@1. */
export const caller = createTestClient(app, { app: 'caller' })

/**
 * The leave year running today. What an account holds and which year a notice names follow today, so tests count
 * years from here: one written out is right only until New Year.
 */
export const YEAR = Number(localDay(null).slice(0, 4))
/** The year the test people start in: over, so a day in it is always past. */
export const LAST_YEAR = YEAR - 1

export async function settle(): Promise<void> {
  const res = await hr.triggers.settle()
  if (!res.settled) throw new Error(`${res.open} trigger run(s) still open`)
}

/**
 * HR Core as Leave reads it: one legal entity in a country without a pack, the employee and the manager of the
 * test people with an employment since the start of last year, full time with 30 contractual days. Every day is a working day of
 * 8 hours (a fake holder answers the same for every day), so tests ask for Monday to Friday.
 */
let healthGiven = false
/**
 * `member` as HR for leave, with or without the health role. Every test file shares one environment and runs in
 * an order that changes, so a file that uses `member` sets both roles itself instead of relying on what an earlier
 * file left (S77 failed whenever health.test.ts had run first).
 */
export async function memberAsHr(health: boolean): Promise<void> {
  const holds = async (role: string) => (await hr.roleMembers(role)).some((r) => r.userId === people.member.id)
  if (!(await holds('leaveAdmin'))) await hr.assignRole('leaveAdmin', people.member.id)
  if (health && !(await holds('leaveHealth'))) await hr.assignRole('leaveHealth', people.member.id)
  if (!health && (await holds('leaveHealth'))) await hr.revokeRole('leaveHealth', people.member.id)
}

/** The test admin acts as HR with the health role, as most HR desks will be set up. */
async function giveHealth(): Promise<void> {
  if (healthGiven) return
  const holders = await hr.roleMembers('leaveHealth')
  if (!holders.some((r) => r.userId === people.admin.id)) await hr.assignRole('leaveHealth', people.admin.id)
  healthGiven = true
}

export async function company(country = 'FR', employeeFields: Record<string, unknown> = {}, colleagueFields: Record<string, unknown> = {}, employmentAnswers: Record<string, { result: Record<string, unknown> }> = {}, entityId?: string) {
  await giveHealth()
  const entities = await fakeHolder('legal-entity@1', { records: [{ ...(entityId ? { id: entityId } : {}), name: 'Acme SAS', country }] })
  const [entity] = entities.refs as [string]
  const persons = await fakeHolder('employee@1', {
    records: [
      { firstName: 'Test', lastName: 'Employee', account: people.employee.id, workEmail: 'employee@acme.test' },
      { firstName: 'Test', lastName: 'Manager', account: people.manager.id },
      { firstName: 'Test', lastName: 'Colleague', account: people.colleague.id },
    ],
  })
  const [employee, manager, colleague] = persons.refs as [string, string, string]
  const employeeJob = employeeFields
  const jobs = await fakeHolder('employment@1', {
    records: [
      { employee, legalEntity: entity, startDate: `${LAST_YEAR}-01-01`, relationship: 'employee', manager, personnelNumber: 'P-1', ...employeeJob },
      { employee: manager, legalEntity: entity, startDate: `${LAST_YEAR}-01-01`, relationship: 'employee' },
      { employee: colleague, legalEntity: entity, startDate: `${LAST_YEAR}-01-01`, relationship: 'employee', manager, ...colleagueFields },
    ],
    answers: employmentAnswers,
  })
  const [eEmployee, eManager, eColleague] = jobs.refs as [string, string, string]
  await plannedDayByDay({ eEmployee, eManager, eColleague })
  return { entity, employee, manager, colleague, eEmployee, eManager, eColleague, jobs, persons }
}

export type Company = Awaited<ReturnType<typeof company>>

/** The first Monday of this year's March plus `n` days. */
export const day = (n: number) => {
  const first = new Date(Date.UTC(YEAR, 2, 1)).getUTCDay()
  return new Date(Date.UTC(YEAR, 2, 1 + ((8 - first) % 7) + n)).toISOString().slice(0, 10)
}

export type Made = { id: string; state: string; amount: number; unit: string; warning: string | null }

export async function plannedEveryDay(c: Pick<Company, 'eEmployee' | 'eManager' | 'eColleague'>, from: string, to: string): Promise<void> {
  const days: Record<string, unknown>[] = []
  for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) days.push({ date: d.toISOString().slice(0, 10), hours: 8, scheduled: 8, reason: 'working' })
  await fakeHolder('working-time@1', {
    records: [c.eEmployee, c.eManager, c.eColleague].map((employment) => ({ employment, validFrom: `${LAST_YEAR}-01-01`, weeklyHours: 40, fullTimeHours: 40, fte: 1, daysPerWeek: 5, leaveEntitlement: 30 })),
    answers: { plannedHours: { result: { date: from, hours: 8, scheduled: 8, reason: 'working' } }, personDays: { result: { employment: c.eEmployee, from, to, total: days.length * 8, days } } },
  })
}

export async function plannedDayByDay(c: Pick<Company, 'eEmployee' | 'eManager' | 'eColleague'>): Promise<void> {
  await fakeHolder('working-time@1', {
    records: [c.eEmployee, c.eManager, c.eColleague].map((employment) => ({ employment, validFrom: `${LAST_YEAR}-01-01`, weeklyHours: 40, fullTimeHours: 40, fte: 1, daysPerWeek: 5, leaveEntitlement: 30 })),
    // A fake answers one fixed result, which cannot follow a range: personDays answers "not here", so Leave asks day by day.
    answers: { plannedHours: { result: { date: day(0), hours: 8, scheduled: 8, reason: 'working' } }, personDays: { error: { status: 404, message: 'Not in this fake' } } },
  })
}
