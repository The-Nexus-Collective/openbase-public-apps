import { createTestClient, fakeHolder, TEST_PEOPLE, type TestPersona } from '@openbase/app-sdk/testing'
import app from '../openbase.app'

/** Every test file shares one environment; the fake HR Core below is set again by each file, always the same. */
export const hr = createTestClient(app)
export const as = (persona: TestPersona) => createTestClient(app, { as: persona })
export const people = TEST_PEOPLE

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

/** The Openbase accounts of Ada to Gil, in that order, which shared birthdays name. */
export const ACCOUNTS = [101, 102, 103, 104, 105, 106, 107].map(id)

/**
 * A small group as HR Core would share it, with fixed days so the figures
 * stay the same whenever the tests run:
 *
 * - Ada, engineer in Berlin since 2020, works 80 % from March 2025 and moves
 *   to Platform (inside Engineering) as Senior Engineer under Bo in June 2025.
 * - Bo leads Engineering since 2019.
 * - Cy joined Sales in March 2024 and resigned, last day 30 April 2025.
 * - Dee moved from the GmbH in Berlin to the Ltd in London on 1 March 2025:
 *   neither a hire nor an exit.
 * - Eli starts as a working student in Sales on 1 September 2025, half time.
 * - Fay works in Sales from February to June 2026 and is let go.
 * - Gil works in Engineering, but HR Core does not let the tests read him.
 *
 * The GmbH is the default legal entity: the company's days count in Berlin.
 *
 * Cost centres: Ada on 4100, split 60 % 4100 and 40 % 4200 since June 2025;
 * Bo on 4100; Eli and Fay on 4200; Dee on none.
 *
 * Base pay (`compensation@1`), read as HR with the pay right:
 *
 * - Ada earns 5,000 EUR a month, 12 times a year, and 5,250 from 2026 (a raise).
 * - Bo earns 120,000 EUR a year; an entry of April 2026 repeats the same pay.
 * - Dee earned 6,000 EUR a month 14 times a year at the GmbH, and 70,000 GBP a
 *   year at the Ltd.
 * - Eli earns 15 EUR an hour, and 1,300 EUR a month from March 2026.
 * - Fay earns 4,000 EUR a month. Gil's pay is as unreadable as Gil.
 */
export async function company() {
  const entities = await fakeHolder('legal-entity@1', { records: [{ name: 'Acme GmbH', country: 'DE', timeZone: 'Europe/Berlin', isDefault: true }, { name: 'Acme Ltd', country: 'GB', timeZone: 'Europe/London' }] })
  const [gmbh, ltd] = entities.refs as [string, string]
  const teams = await fakeHolder('team@1', {
    records: [
      { id: id(1), name: 'Engineering', kind: 'department' },
      { id: id(2), name: 'Platform', kind: 'team', parent: id(1) },
      { id: id(3), name: 'Sales', kind: 'department' },
    ],
  })
  const [engineering, platform, sales] = teams.refs as [string, string, string]
  const locations = await fakeHolder('location@1', { records: [{ name: 'Berlin', country: 'DE', timeZone: 'Europe/Berlin' }, { name: 'London', country: 'GB', timeZone: 'Europe/London' }] })
  const [berlin, london] = locations.refs as [string, string]
  const persons = await fakeHolder('employee@1', {
    records: ['Ada Lovelace', 'Bo Berg', 'Cy Chen', 'Dee Dunn', 'Eli Ek', 'Fay Fox', 'Gil Gray'].map((n, i) => {
      const [firstName, lastName] = n.split(' ') as [string, string]
      return { firstName, lastName, account: ACCOUNTS[i] }
    }),
  })
  const [ada, bo, cy, dee, eli, fay, gil] = persons.refs as [string, string, string, string, string, string, string]
  const job = (employee: string, legalEntity: string, startDate: string, extra: Record<string, unknown> = {}) => ({ employee, legalEntity, startDate, relationship: 'employee', ...extra })
  const employments = await fakeHolder('employment@1', {
    records: [
      job(ada, gmbh, '2020-01-01', { team: platform, location: berlin, jobTitle: 'Senior Engineer', manager: bo }),
      job(bo, gmbh, '2019-01-01', { team: engineering, location: berlin, jobTitle: 'Head of Engineering' }),
      job(cy, gmbh, '2024-03-01', { exitDate: '2025-04-30', exitType: 'resignation', team: sales, location: berlin, jobTitle: 'Account Executive' }),
      job(dee, gmbh, '2022-01-01', { exitDate: '2025-02-28', exitType: 'new-employment', team: sales, location: berlin, jobTitle: 'Sales Lead' }),
      job(dee, ltd, '2025-03-01', { team: sales, location: london, jobTitle: 'Sales Lead' }),
      job(eli, gmbh, '2025-09-01', { relationship: 'working-student', team: sales, location: berlin, jobTitle: 'Sales Assistant' }),
      job(fay, gmbh, '2026-02-01', { exitDate: '2026-06-30', exitType: 'dismissal', team: sales, location: berlin, jobTitle: 'Account Executive' }),
      { ...job(gil, gmbh, '2021-01-01', { team: engineering, location: berlin }), readable: false },
    ],
  })
  const [eAda, eBo, eCy, eDee1, eDee2, eEli, eFay] = employments.refs as [string, string, string, string, string, string, string]
  const entry = (employment: string, validFrom: string, validTo: string | null, values: Record<string, unknown>) => ({ employment, validFrom, ...(validTo ? { validTo } : {}), ...values })
  await fakeHolder('org-assignment@1', {
    records: [
      entry(eAda, '2020-01-01', '2025-05-31', { team: engineering, location: berlin, jobTitle: 'Engineer', manager: bo, costCenter: '4100' }),
      entry(eAda, '2025-06-01', null, { team: platform, location: berlin, jobTitle: 'Senior Engineer', manager: bo, costCenter: '4100', costShares: ['4100=60', '4200=40'] }),
      entry(eBo, '2019-01-01', null, { team: engineering, location: berlin, jobTitle: 'Head of Engineering', costCenter: '4100' }),
      entry(eCy, '2024-03-01', null, { team: sales, location: berlin, jobTitle: 'Account Executive', manager: dee }),
      entry(eDee1, '2022-01-01', null, { team: sales, location: berlin, jobTitle: 'Sales Lead' }),
      entry(eDee2, '2025-03-01', null, { team: sales, location: london, jobTitle: 'Sales Lead' }),
      entry(eEli, '2025-09-01', null, { team: sales, location: berlin, jobTitle: 'Sales Assistant', manager: dee, costCenter: '4200' }),
      entry(eFay, '2026-02-01', null, { team: sales, location: berlin, jobTitle: 'Account Executive', manager: dee, costCenter: '4200' }),
    ],
  })
  const time = (employment: string, validFrom: string, validTo: string | null, fte: number) => ({ employment, validFrom, ...(validTo ? { validTo } : {}), fte, weeklyHours: 40 * fte, fullTimeHours: 40 })
  await fakeHolder('working-time@1', {
    records: [
      time(eAda, '2020-01-01', '2025-02-28', 1),
      time(eAda, '2025-03-01', null, 0.8),
      time(eBo, '2019-01-01', null, 1),
      time(eCy, '2024-03-01', null, 1),
      time(eDee1, '2022-01-01', null, 1),
      time(eDee2, '2025-03-01', null, 1),
      time(eEli, '2025-09-01', null, 0.5),
      time(eFay, '2026-02-01', null, 1),
    ],
  })
  const eGil = employments.refs[7]!
  const pay = (employment: string, validFrom: string, validTo: string | null, amount: string, currency: string, interval: string, extra: Record<string, unknown> = {}) => ({
    employment,
    validFrom,
    ...(validTo ? { validTo } : {}),
    amount: { amount, currency },
    interval,
    ...extra,
  })
  await fakeHolder('compensation@1', {
    records: [
      pay(eAda, '2020-01-01', '2025-12-31', '5000.00', 'EUR', 'month', { paymentsPerYear: 12, reason: 'hire' }),
      pay(eAda, '2026-01-01', null, '5250.00', 'EUR', 'month', { paymentsPerYear: 12, reason: 'raise' }),
      pay(eBo, '2019-01-01', '2026-03-31', '120000.00', 'EUR', 'year', { reason: 'hire' }),
      pay(eBo, '2026-04-01', null, '120000.00', 'EUR', 'year', { reason: 'correction' }),
      pay(eDee1, '2022-01-01', null, '6000.00', 'EUR', 'month', { paymentsPerYear: 14, reason: 'hire' }),
      pay(eDee2, '2025-03-01', null, '70000.00', 'GBP', 'year', { reason: 'other' }),
      pay(eEli, '2025-09-01', '2026-02-28', '15.00', 'EUR', 'hour', { reason: 'hire' }),
      pay(eEli, '2026-03-01', null, '1300.00', 'EUR', 'month', { reason: 'other' }),
      pay(eFay, '2026-02-01', null, '4000.00', 'EUR', 'month', { reason: 'hire' }),
      { ...pay(eGil, '2021-01-01', null, '9000.00', 'EUR', 'month'), readable: false },
    ],
  })
  // HR Core's minimum group size, which also guards a group's pay figures: 3, the lowest HR can set.
  await fakeHolder('gender-figures@1', { records: [{ day: '2026-12-01', minimum: 3, measure: 'headcount', dimension: 'company', group: 'all', headcount: 6, female: 3, male: 3 }] })
  return { gmbh, ltd, engineering, platform, sales, berlin, london, ada, bo, cy, dee, eli, fay, gil }
}

export type Company = Awaited<ReturnType<typeof company>>
