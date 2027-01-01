import { beforeAll, describe, expect, it } from 'vitest'
import { createSettings, type Facts } from '../rules/core'
import type { LeavePack } from '../rules/leave'
import { neutralPack } from '../rules/neutral'
import { planAccount, policyIn, type AccountState } from '../server/account'
import { as, company, hr, LAST_YEAR, people, settle, YEAR, type Company, type Made } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company()
})

type Line = { year: number; part: string; left: number }
const companyDays = async (person: string, year: number) =>
  ((await hr.action<{ lines: Line[] }>('account', { person })).lines.find((l) => l.year === year && l.part === 'company')?.left ?? 0)

describe('policies (L1, L7, L20)', () => {
  it('[S55] HR names policies per legal entity and per person, copies, archives and deletes them; a company type gets its yearly days by policy', async () => {
    const own = await hr.action<{ id: string }>('savePolicy', { legalEntity: c.entity, fromYear: YEAR, name: 'Acme standard', description: 'Agreed with the works council', extraDays: 3, negativeDays: 1 })
    const ada = await hr.action<{ id: string }>('savePolicy', { employment: c.eEmployee, fromYear: YEAR, name: 'Senior', extraDays: 5 })
    await expect(as('employee').action('savePolicy', { legalEntity: c.entity, fromYear: YEAR + 1 })).rejects.toMatchObject({ status: 403 })
    for (const e of [c.eEmployee, c.eColleague]) await hr.action('recalculate', { employment: e })
    await settle()
    expect(await companyDays(people.employee.id, YEAR)).toBe(5)
    expect(await companyDays(people.colleague.id, YEAR)).toBe(3)
    const seen = await as('employee').collection('policies').get(own.id)
    expect(seen?.name).toBe('Acme standard')
    expect(seen?.description ?? null).toBeNull()
    expect((await hr.collection('policies').get(own.id))?.description).toBe('Agreed with the works council')

    await hr.action('archivePolicy', { policy: ada.id, archived: true })
    await settle()
    expect(await companyDays(people.employee.id, YEAR)).toBe(3)
    await hr.action('archivePolicy', { policy: ada.id, archived: false })

    const copy = await hr.action<{ id: string }>('copyPolicy', { policy: own.id, fromYear: YEAR + 1, name: 'Acme next year' })
    expect(await hr.collection('policies').get(copy.id)).toMatchObject({ name: 'Acme next year', fromYear: YEAR + 1, extraDays: 3, legalEntity: c.entity })
    await expect(hr.action('copyPolicy', { policy: own.id, fromYear: YEAR + 1 })).rejects.toMatchObject({ status: 409 })
    await hr.action('deletePolicy', { policy: copy.id })
    expect(await hr.collection('policies').get(copy.id)).toBeNull()
    const applied = await hr.action<{ id: string }>('savePolicy', { employment: c.eColleague, fromYear: LAST_YEAR, name: 'Since start' })
    await expect(hr.action('deletePolicy', { policy: applied.id })).rejects.toMatchObject({ status: 409 })
    await expect(hr.action('savePolicy', { employment: c.eColleague, fromYear: LAST_YEAR, name: 'Again', extraDays: 1 })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('savePolicy', { employment: c.eColleague, fromYear: LAST_YEAR, name: 'Again', extraDays: 1, changeNote: 'One more day agreed' })).resolves.toBeTruthy()
    await expect(hr.action('savePolicy', { employment: c.eColleague, fromYear: 2025, name: 'Earlier' })).rejects.toMatchObject({ status: 409 })
    await hr.action('archivePolicy', { policy: applied.id, archived: true })

    await hr.action('saveType', { key: 'c-study', name: 'Study days', category: 'special', counts: 'own', limitDays: 2, approval: 'none' })
    await expect(hr.action('savePolicy', { type: 'c-study', legalEntity: c.entity, fromYear: 2037 })).rejects.toMatchObject({ status: 400 })
    await expect(hr.action('savePolicy', { type: 'special', legalEntity: c.entity, fromYear: 2037, limitDays: 4 })).rejects.toMatchObject({ status: 400 })
    await hr.action('savePolicy', { type: 'c-study', legalEntity: c.entity, fromYear: 2037, name: 'Study', limitDays: 4 })
    await as('employee').action<Made>('requestAbsence', { type: 'c-study', startDate: '2037-03-02', endDate: '2037-03-04' })
    await expect(as('employee').action('requestAbsence', { type: 'c-study', startDate: '2037-03-09', endDate: '2037-03-10' })).rejects.toMatchObject({ status: 409 })
  })
})

const facts: Facts = {
  employment: 'e',
  legalEntity: 'le',
  country: 'XX',
  start: '2025-01-01',
  exit: null,
  lastWorkingDay: null,
  relationship: 'employee',
  collectiveAgreement: null,
  workingTime: [{ from: '2025-01-01', to: null, kind: 'fixed', weeklyHours: 40, daysPerWeek: 5, fte: 1, contractualLeave: 30 }],
  leaveSeniority: null,
  flags: [],
  previous: {},
  settings: createSettings([]),
}
/** 20 statutory days a year that never expire; the contract gives 30, so 10 are contractual. */
const pack: LeavePack = { ...neutralPack, country: 'XX', entitlement: ({ year }) => [{ year, on: `${year}-01-01`, amount: 20, kind: 'annual', rule: 'xx.grant', keys: [] }] }
const policy = (over: Record<string, unknown>) => ({ id: 'p', type: 'vacation', legalEntity: '*', fromYear: 2025, ...over }) as unknown as AccountState['policies'][number]
const state = (over: Partial<AccountState> = {}): AccountState => ({
  employment: { ref: 'e', employee: 'p', legalEntity: 'le', start: '2025-01-01', exit: null, lastWorkingDay: null, relationship: 'employee', collectiveAgreement: null, location: null, team: null, leaveSeniorityFrom: null, seniorityMasked: false },
  facts,
  pack,
  unit: { unit: 'days', halfDays: true },
  yearStart: '01-01',
  posted: [],
  absences: [],
  policies: [policy({ carryCap: 4 })],
  types: [],
  notices: [],
  sick: [],
  reductions: [],
  today: '2027-02-01',
  ...over,
})

describe('carry-over cap (L7)', () => {
  it('contractual days beyond the cap expire on the first day of the next leave year, once', () => {
    const capped = planAccount(state()).grants.filter((g) => g.rule === 'core.L7.carry-cap')
    expect(capped.map((g) => [g.year, g.amount, g.on])).toEqual([
      [2025, -6, '2026-01-01'],
      [2026, -6, '2027-01-01'],
    ])
    const posted = planAccount(state()).grants.map((g, i) => ({ ...g, id: `g${i}` }))
    expect(planAccount(state({ posted })).grants.filter((g) => g.rule === 'core.L7.carry-cap')).toEqual([])
    expect(planAccount(state({ today: '2026-12-31' })).grants.filter((g) => g.rule === 'core.L7.carry-cap').map((g) => g.year)).toEqual([2025])
    expect(planAccount(state({ policies: [] })).grants.filter((g) => g.rule === 'core.L7.carry-cap')).toEqual([])
  })

  it('a policy for one employment sets what it names over the legal entity’s; an archived one no longer applies', () => {
    const s = state({ policies: [policy({ legalEntity: 'le', extraDays: 3, negativeDays: 2 }), policy({ id: 'q', employment: 'e', extraDays: 5 }), policy({ id: 'r', employment: 'e', fromYear: 2026, extraDays: 9, archived: true })] })
    expect(policyIn(s, 2026)).toMatchObject({ extraDays: 5, negativeDays: 2 })
    expect(policyIn(state({ policies: [policy({ extraDays: 1, fromYear: 2027, archived: true })] }), 2027).extraDays).toBe(0)
  })
})
