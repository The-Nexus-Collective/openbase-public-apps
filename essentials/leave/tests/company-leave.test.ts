import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeHolder } from '@openbase/app-sdk/testing'
import { partsOutside, type CountedDay } from '../shared/counting'
import { as, company, hr, people, settle, type Company, type Made } from './helpers'

let c: Company
// Company leave is German law (§ 87 (1) no. 5 BetrVG): the legal entity is in Germany.
beforeAll(async () => {
  c = await company('DE')
})

type Row = { id: string; state: string; startDate: string; endDate: string; amount: number; half: string | null; companyLeave: string | null; splitFrom: string | null; approval: string | null; decidedBy: string | null }
const get = async (id: string) => (await hr.collection('absences').get(id)) as unknown as Row
const taken = async (absence: string) => ((await hr.collection('ledger').list({ where: { absence }, limit: 50 })) as { amount: number }[]).reduce((s, e) => s + e.amount, 0)
const days = (from: number, to: number): CountedDay[] => Array.from({ length: to - from + 1 }, (_, i) => ({ date: `2034-07-${String(from + i).padStart(2, '0')}`, share: 1, hours: 8, amount: 1 }))

// A fake Approvals app stays for the whole run unless removed: later files test leave without one.
afterAll(async () => {
  await hr.fakeHolders.remove('approval@1')
})

describe('own leave under company leave (pure)', () => {
  it('keeps the days before and after the shutdown, each with its half day; a part of days off only goes', () => {
    const a = { startDate: '2034-07-08', endDate: '2034-07-24', half: 'both' as const, days: days(8, 24) }
    const { before, after } = partsOutside(a, '2034-07-13', '2034-07-20')
    expect(before).toMatchObject({ startDate: '2034-07-08', endDate: '2034-07-12', half: 'start', amount: 5 })
    expect(after).toMatchObject({ startDate: '2034-07-21', endDate: '2034-07-24', half: 'end', amount: 4 })
    expect(partsOutside({ ...a, startDate: '2034-07-14', days: days(14, 18), endDate: '2034-07-18' }, '2034-07-13', '2034-07-20')).toEqual({ before: null, after: null })
    const weekend = [...days(11, 12).map((d) => ({ ...d, amount: 0, hours: 0 })), ...days(13, 14)]
    expect(partsOutside({ startDate: '2034-07-11', endDate: '2034-07-14', half: 'none', days: weekend }, '2034-07-13', '2034-07-20').before).toBeNull()
  })
})

describe('company leave (L22)', () => {
  it('[S47] HR books company leave for everyone the shutdown covers; it takes annual leave; another absence then (unpaid leave) is listed', async () => {
    await hr.action('requestAbsence', { type: 'unpaid', startDate: '2033-12-27', endDate: '2033-12-27', person: people.colleague.id })
    await expect(as('employee').action('bookCompanyLeave', { legalEntity: c.entity, startDate: '2033-12-27', endDate: '2033-12-30', reference: 'BV 2033' })).rejects.toMatchObject({ status: 403 })
    const res = await hr.action<{ booked: number; skipped: { employment: string; reason: string }[]; split: unknown[] }>('bookCompanyLeave', { legalEntity: c.entity, startDate: '2033-12-27', endDate: '2033-12-30', reference: 'Works agreement of 1 March 2033' })
    expect(res.booked).toBe(2)
    expect(res.skipped.map((s) => s.employment)).toEqual([c.eColleague])
    expect(res.split).toEqual([])
    await settle()
    const [mine] = await hr.collection('absences').list({ where: { person: people.employee.id, startDate: '2033-12-27' }, limit: 1 })
    expect(mine).toMatchObject({ type: 'company-leave', state: 'approved', amount: 4, shownAs: 'company-leave' })
  })

  it('[S65] own leave that starts before the shutdown is shortened; leave across it is split, the part after keeping its decision', async () => {
    const before = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2034-07-08', endDate: '2034-07-14', person: people.employee.id })
    const across = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2034-07-10', endDate: '2034-07-24', person: people.manager.id })
    await settle()
    expect(await taken(before.id)).toBe(-7)
    const res = await hr.action<{ booked: number; skipped: unknown[]; split: { absence: string; outcome: string }[] }>('bookCompanyLeave', { legalEntity: c.entity, startDate: '2034-07-13', endDate: '2034-07-20', reference: 'Works agreement of 1 March 2034' })
    expect(res.booked).toBe(3)
    expect(res.skipped).toEqual([])
    expect(res.split.map((s) => [s.absence, s.outcome]).sort()).toEqual([[across.id, 'split'], [before.id, 'shortened']].sort())
    await settle()

    const shortened = await get(before.id)
    expect(shortened).toMatchObject({ state: 'approved', startDate: '2034-07-08', endDate: '2034-07-12', amount: 5 })
    expect(shortened.companyLeave).toBeTruthy()
    expect(await taken(before.id)).toBe(-5)
    const [shutdown] = (await hr.collection('absences').list({ where: { person: people.employee.id, type: 'company-leave', startDate: '2034-07-13' }, limit: 1 })) as unknown as Row[]
    expect(shutdown).toMatchObject({ state: 'approved', amount: 8 })
    expect(await taken(shutdown!.id)).toBe(-8)

    expect(await get(across.id)).toMatchObject({ state: 'approved', startDate: '2034-07-10', endDate: '2034-07-12', amount: 3 })
    const [rest] = (await hr.collection('absences').list({ where: { splitFrom: across.id }, limit: 1 })) as unknown as Row[]
    expect(rest).toMatchObject({ state: 'approved', startDate: '2034-07-21', endDate: '2034-07-24', amount: 4 })
    expect(await taken(rest!.id)).toBe(-4)
    const told = (await as('employee').notifications.list({ limit: 100 })).items
    expect(told.some((n) => n.record.id === before.id)).toBe(true)
  })

  it('[S66] own leave inside the shutdown gives way to it: the request is withdrawn, the days count once, as company leave', async () => {
    const PENDING = '00000000-0000-4000-8000-00000000b066'
    await fakeHolder('approval@1', {
      records: [{ id: PENDING, subject: people.colleague.id, kind: 'vacation', title: 'x' }],
      answers: { request: { result: { id: PENDING, state: 'pending' } }, withdraw: { result: { id: PENDING, state: 'withdrawn' } } },
    })
    const inside = await as('colleague').action<Made>('requestAbsence', { type: 'vacation', startDate: '2035-07-15', endDate: '2035-07-18' })
    await settle()
    expect((await get(inside.id)).approval).toBeTruthy()
    const res = await hr.action<{ booked: number; split: { absence: string; outcome: string }[] }>('bookCompanyLeave', { legalEntity: c.entity, startDate: '2035-07-13', endDate: '2035-07-20', reference: 'Works agreement of 1 March 2035' })
    expect(res.booked).toBe(3)
    expect(res.split).toEqual([expect.objectContaining({ absence: inside.id, outcome: 'covered' })])
    await settle()
    const gone = await get(inside.id)
    expect(gone.state).toBe('withdrawn')
    expect(gone.companyLeave).toBeTruthy()
    const [shutdown] = (await hr.collection('absences').list({ where: { person: people.colleague.id, type: 'company-leave', startDate: '2035-07-13' }, limit: 1 })) as unknown as Row[]
    expect(await taken(shutdown!.id)).toBe(-8)
    const told = (await as('colleague').notifications.list({ limit: 100 })).items
    expect(told.some((n) => n.record.id === inside.id)).toBe(true)
    // Later files expect no Approvals app.
    await hr.fakeHolders.remove('approval@1')
  })
})

describe('company leave outside Germany', () => {
  it('[S117] company leave is neither booked nor offered for a legal entity in Poland or another country outside Germany', async () => {
    for (const country of ['PL', 'FR']) {
      const other = await company(country)
      await expect(hr.action('bookCompanyLeave', { legalEntity: other.entity, startDate: '2036-12-27', endDate: '2036-12-30', reference: 'Agreement of 1 March 2036' })).rejects.toMatchObject({ status: 400 })
      expect((await hr.collection('absences').list({ where: { type: 'company-leave', startDate: '2036-12-27' }, limit: 5 })) as unknown[]).toHaveLength(0)
      await expect(as('employee').action('requestAbsence', { type: 'company-leave', startDate: '2036-12-29', endDate: '2036-12-29' })).rejects.toMatchObject({ status: 400 })
      const account = await as('employee').action<{ types: { key: string }[] }>('account', {})
      expect(account.types.map((x) => x.key)).not.toContain('company-leave')
      const listed = await hr.action<{ types: { key: string }[] }>('listTypes', { country })
      expect(listed.types.map((x) => x.key)).not.toContain('company-leave')
    }
  })
})
