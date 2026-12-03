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

/** An instant on a day at a UTC time, e.g. at(daysAgo(3), '07:00'). */
export const at = (day: string, time: string) => `${day}T${time}:00.000Z`

/**
 * HR Core as fake holders: the employee works for the German GmbH in Berlin
 * and the colleague for the Polish company in Warsaw, both managed by the
 * manager. The member has no employment in HR Core.
 */
export async function hrCore() {
  const { de, pl } = await entities()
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
  })
  const [employeeJob, colleagueJob] = employments.refs as [string, string]
  return { de, pl, berlin, warsaw, employeeJob, colleagueJob }
}

export type EntryRow = { id: string; person: string; employment: string | null; legalEntity: string | null; start: string; end: string; breakMinutes: number; workday: string; state: string; source: string; reason: string | null; changedBy: string | null; timeZone: string | null }
