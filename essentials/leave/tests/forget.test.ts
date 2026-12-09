import { beforeAll, describe, expect, it } from 'vitest'
import { company, hr, people, settle, type Company, type Made } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company()
})

const of = async (name: 'absences' | 'notices' | 'accountSyncs' | 'ledger', employment: string) => hr.collection(name).list({ where: { employment }, limit: 100 })

describe('when HR Core erases a person (OPEN-263)', () => {
  it('[S114] Leave removes what it keeps about the person, the leave account included; what HR marked as kept stays', async () => {
    const first = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2053-03-03', endDate: '2053-03-04', person: people.employee.id })
    const kept = await hr.action<Made>('requestAbsence', { type: 'vacation', startDate: '2053-04-07', endDate: '2053-04-08', person: people.employee.id })
    await hr.action('keepRecord', { collection: 'absences', id: kept.id, kept: true })
    await hr.action('recalculate', { employment: c.eEmployee })
    await hr.action('recalculate', { employment: c.eColleague })
    await settle()
    expect((await of('accountSyncs', c.eEmployee))[0]).toMatchObject({ employee: c.employee })
    expect((await of('absences', c.eEmployee)).length).toBeGreaterThanOrEqual(2)
    const colleague = (await of('accountSyncs', c.eColleague)).length
    const colleagueLedger = (await of('ledger', c.eColleague)).length
    expect(colleagueLedger).toBeGreaterThan(0)

    await c.persons.raise('reduced', c.employee)
    await settle()
    // Reduced is not erased: HR Core still keeps the employment, so the account stays.
    expect((await of('ledger', c.eEmployee)).length).toBeGreaterThan(0)

    await c.persons.raise('erased', c.employee)
    await settle()
    expect((await of('absences', c.eEmployee)).map((a) => a.id)).toEqual([kept.id])
    expect(await hr.collection('absences').get(first.id)).toBeNull()
    expect(await of('notices', c.eEmployee)).toEqual([])
    expect(await of('accountSyncs', c.eColleague)).toHaveLength(colleague)
    // HR Core erased the employment with the person: the leave account goes as a whole (ADR 0093), the colleague's stays.
    expect(await of('ledger', c.eEmployee)).toEqual([])
    expect(await of('ledger', c.eColleague)).toHaveLength(colleagueLedger)
  })
})
