import { createTestClient, fakeHolder, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

/** Every test file shares one environment: refs and days carry a run-unique part where it matters. */
export const hr = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE

/** HR Core's legal entities as a fake holder: a German GmbH and a Polish sp. z o.o. */
export async function entities() {
  const holder = await fakeHolder('legal-entity@1', {
    records: [
      { name: 'Acme GmbH', country: 'DE', fullTimeHours: 40, currency: 'EUR' },
      { name: 'Acme sp. z o.o.', country: 'PL', fullTimeHours: 40, currency: 'PLN' },
    ],
  })
  const [de, pl] = holder.refs as [string, string]
  return { holder, de, pl }
}

/** A day counted back from today, as `YYYY-MM-DD` in UTC. */
export function daysAgo(n: number): string {
  const d = new Date()
  d.setUTCDate(d.getUTCDate() - n)
  return d.toISOString().slice(0, 10)
}

/** Yesterday as the morning jobs see it: in Berlin, which is a day ahead of UTC just after midnight. */
export function berlinYesterday(): string {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const d = new Date(`${today}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

/** An instant on a day at a UTC time, e.g. at(daysAgo(3), '07:00'). */
export const at = (day: string, time: string) => `${day}T${time}:00.000Z`

/**
 * HR Core as fake holders: the employee works for the German GmbH in Berlin
 * and the colleague for the Polish company in Warsaw, both managed by the
 * manager. The member has no employment in HR Core.
 */
export async function hrCore(answers: Record<string, { result: Record<string, unknown> }> = {}) {
  const { de, pl } = await entities()
  // No target hours unless a file sets them: a fake's answer stays for every file after it.
  await fakeHolder('working-time@1', { records: [] })
  const locations = await fakeHolder('location@1', {
    records: [
      { name: 'Berlin', country: 'DE', legalEntity: de, timeZone: 'Europe/Berlin' },
      { name: 'Warsaw', country: 'PL', legalEntity: pl, timeZone: 'Europe/Warsaw' },
    ],
  })
  const [berlin, warsaw] = locations.refs as [string, string]
  const employees = await fakeHolder('employee@1', {
    records: [
      { firstName: 'Emil', lastName: 'Employee', account: people.employee.id },
      { firstName: 'Cora', lastName: 'Colleague', account: people.colleague.id },
      { firstName: 'Mara', lastName: 'Manager', account: people.manager.id },
    ],
  })
  const [employee, colleague, manager] = employees.refs as [string, string, string]
  const employments = await fakeHolder('employment@1', {
    records: [
      { employee, legalEntity: de, location: berlin, manager, startDate: '2020-01-01', personnelNumber: '1001' },
      { employee: colleague, legalEntity: pl, location: warsaw, manager, startDate: '2021-01-01', personnelNumber: '2001' },
      { employee: manager, legalEntity: de, location: berlin, startDate: '2019-01-01', personnelNumber: '1000' },
    ],
    answers,
  })
  const [employeeJob, colleagueJob] = employments.refs as [string, string]
  return { de, pl, berlin, warsaw, employeeJob, colleagueJob }
}

export type EntryRow = { id: string; person: string; employment: string | null; legalEntity: string | null; start: string; end: string; breakMinutes: number; workday: string; state: string; source: string; reason: string | null; changedBy: string | null; timeZone: string | null }

/** An instant for a wall-clock time on a day in a time zone, e.g. inZone(daysAgo(9), '22:00', 'Europe/Berlin'). */
export function inZone(day: string, time: string, zone: string): string {
  const asUtc = Date.parse(`${day}T${time}:00Z`)
  const parts = new Intl.DateTimeFormat(undefined, { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', numberingSystem: 'latn' }).formatToParts(new Date(asUtc))
  const p = (t: string) => parts.find((x) => x.type === t)?.value ?? '00'
  const shown = Date.parse(`${p('year')}-${p('month')}-${p('day')}T${p('hour')}:${p('minute')}:00Z`)
  return new Date(asUtc - (shown - asUtc)).toISOString()
}

export const berlin = (day: string, time: string) => inZone(day, time, 'Europe/Berlin')
export const warsaw = (day: string, time: string) => inZone(day, time, 'Europe/Warsaw')

export type DayRow = { id: string; key: string; person: string; date: string; workedMinutes: number; breakMinutes: number; deductedMinutes: number; warnings: number; findings: { rule: string; data: Record<string, number> }[]; hrFindings?: { rule: string }[]; windows: Record<string, number>; masked?: string[] }

export async function settle(): Promise<void> {
  const res = await hr.triggers.settle()
  if (!res.settled) throw new Error(`${res.open} trigger run(s) still open`)
}
