import { beforeAll, describe, expect, it } from 'vitest'
import { berlin, hr, hrCore, people, settle } from './helpers'

beforeAll(async () => {
  await hrCore()
})

const monthOf = async (person: string, month: string) => (await hr.collection('months').list({ where: { person, month }, limit: 5 }))[0] ?? null

describe('months past the retention of working time (OPEN-236)', () => {
  it('[S134] a German month closed more than two years after its year is deleted at night with its record for payroll; a held person’s stays', async () => {
    // Two years after the end of 2023 (§ 16 (2) ArbZG, T17): due since 1 January 2026.
    await hr.action('saveEntry', { person: people.employee.id, start: berlin('2023-05-10', '08:00'), end: berlin('2023-05-10', '12:00'), reason: 'Archive' })
    await hr.action('saveEntry', { person: people.manager.id, start: berlin('2023-05-10', '08:00'), end: berlin('2023-05-10', '12:00'), reason: 'Archive' })
    await settle()
    const gone = await monthOf(people.manager.id, '2023-05')
    const kept = await monthOf(people.employee.id, '2023-05')
    for (const m of [gone, kept]) await hr.action('closeMonth', { month: m!.id, reason: 'Payroll run' })
    await settle()
    expect(await hr.collection('payrollMonths').list({ where: { key: gone!.key }, limit: 2 })).toHaveLength(1)
    await hr.action('holdRecords', { person: people.employee.id, note: 'Dispute about 2023 overtime' })
    await hr.triggers.fire('retention')
    await settle()
    expect(await hr.collection('months').get(gone!.id)).toBeNull()
    expect(await hr.collection('payrollMonths').list({ where: { key: gone!.key }, limit: 2 })).toEqual([])
    expect(await hr.collection('months').get(kept!.id)).toMatchObject({ state: 'closed' })
  })
})
