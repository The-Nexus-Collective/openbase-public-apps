import { beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { TEST_PAGE_SIZE } from '@openbase/app-sdk/server'
import { peopleNames, type Ctx } from '../server/model'
import { hr, people, settle, type Made } from './helpers'

const WHO = [people.employee]

beforeAll(async () => {
  const [entity] = (await fakeHolder('legal-entity@1', { records: [{ name: 'Acme SAS', country: 'FR' }] })).refs as [string]
  const persons = (await fakeHolder('employee@1', { records: WHO.map((p) => ({ firstName: 'Test', lastName: p.name, account: p.id })) })).refs
  const jobs = (await fakeHolder('employment@1', { records: persons.map((employee) => ({ employee, legalEntity: entity, startDate: '2026-01-01', relationship: 'employee' })) })).refs
  await fakeHolder('working-time@1', {
    records: jobs.map((employment) => ({ employment, validFrom: '2026-01-01', weeklyHours: 40, fullTimeHours: 40, fte: 1, daysPerWeek: 5, leaveEntitlement: 30 })),
    answers: { plannedHours: { result: { date: '2027-03-01', hours: 8, scheduled: 8, reason: 'working' } }, personDays: { error: { status: 404, message: 'Not in this fake' } } },
  })
})

describe('who an absence is about, by name', () => {
  it('[S139] the absences the API lists name each person beside their account, so a reader needs no second lookup', async () => {
    await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2027-03-01', endDate: '2027-03-01', person: people.employee.id })
    await settle()
    const { absences } = await hr.action<{ absences: { id: string; person: string; personName: string | null }[] }>('listAbsences', { from: '2027-03-01', to: '2027-03-01' })
    expect(absences.map((a) => [a.person, a.personName])).toEqual([[people.employee.id, 'Test Employee']])
    const one = await hr.action<{ absence: { personName: string | null } }>('getAbsence', { id: absences[0]!.id })
    expect(one.absence.personName).toBe(absences[0]!.personName)
  })

  it('reads the names of more people than one call takes a page at a time, each person once', async () => {
    const asked: string[][] = []
    const all = Object.values(people)
    const ctx = { env: 'test-names', people: { list: async (q: { ids: string[] }) => (asked.push(q.ids), all.filter((p) => q.ids.includes(p.id))) } } as unknown as Ctx
    const ids = all.slice(0, TEST_PAGE_SIZE + 1).map((p) => p.id)
    const names = await peopleNames(ctx, [...ids, ids[0], null, ''])
    expect(asked.map((a) => a.length)).toEqual([TEST_PAGE_SIZE, 1])
    expect(names).toEqual(new Map(all.slice(0, TEST_PAGE_SIZE + 1).map((p) => [p.id, p.name])))
    expect(await peopleNames(ctx, [])).toEqual(new Map())
    expect(asked).toHaveLength(2)
  })
})
