import { createTestClient, fakeHolder, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

/** Every test file shares one environment: refs and days carry a run-unique part where it matters. */
export const hr = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE

/** HR Core's legal entities as a fake holder: a German GmbH, a Polish sp. z o.o. and a Dutch B.V. without country rules. */
export async function entities() {
  const holder = await fakeHolder('legal-entity@1', {
    records: [
      { name: 'Acme GmbH', country: 'DE', fullTimeHours: 40, currency: 'EUR' },
      { name: 'Acme sp. z o.o.', country: 'PL', fullTimeHours: 40, currency: 'PLN' },
      { name: 'Acme B.V.', country: 'NL', fullTimeHours: 40, currency: 'EUR' },
    ],
  })
  const [de, pl, nl] = holder.refs as [string, string, string]
  return { holder, de, pl, nl }
}

/**
 * HR Core as fake holders: the employee works for the German GmbH, the
 * colleague for the Polish company, the member for the Dutch B.V.; the
 * manager has no employment.
 */
export async function hrCore() {
  const { de, pl, nl } = await entities()
  await fakeHolder('working-time@1', { records: [] })
  const employeeRecords = [
    { id: crypto.randomUUID(), firstName: 'Emil', lastName: 'Employee', account: people.employee.id },
    { id: crypto.randomUUID(), firstName: 'Cora', lastName: 'Colleague', account: people.colleague.id },
    { id: crypto.randomUUID(), firstName: 'Mia', lastName: 'Member', account: people.member.id },
  ]
  const employees = await fakeHolder('employee@1', { records: employeeRecords })
  const [employee, colleague, member] = employees.refs as [string, string, string]
  const records = [
    { id: crypto.randomUUID(), employee, legalEntity: de, startDate: '2020-01-01', personnelNumber: '1001', relationship: 'employee' },
    { id: crypto.randomUUID(), employee: colleague, legalEntity: pl, startDate: '2021-01-01', personnelNumber: '2001', relationship: 'employee' },
    { id: crypto.randomUUID(), employee: member, legalEntity: nl, startDate: '2022-01-01', personnelNumber: '3001', relationship: 'contractor' },
  ]
  const [employeeJob, colleagueJob, memberJob] = (await fakeHolder('employment@1', { records })).refs as [string, string, string]
  // HR Core's narrow questions as an app may ask them (Till, 2026-12-04): the same answer for every employment, details never.
  await fakeHolder('employment@1', {
    records,
    answers: {
      missingPersonalDetails: { result: { employment: employeeJob, missing: ['gender'] } },
      reachesAge: { result: { employment: colleagueJob, age: 26, from: '2026-11-01', to: '2026-11-30', reached: false, reaches: true } },
    },
  })
  return { de, pl, nl, employee, colleague, member, employeeJob, colleagueJob, memberJob, employeeRecords, employmentRecords: records }
}

export async function settle(rounds = 1): Promise<void> {
  let open = 0
  for (let round = 0; round < rounds; round++) {
    const res = await hr.triggers.settle()
    if (res.settled) return
    open = res.open
  }
  throw new Error(`${open} trigger run(s) still open`)
}

let n = 0
/** A fresh id for a fake record. */
export const id = () => `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`
