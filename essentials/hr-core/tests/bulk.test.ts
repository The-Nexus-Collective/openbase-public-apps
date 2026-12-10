import { describe, expect, it } from 'vitest'
import { mainCostCenter, splitIssues } from '../shared/hr'
import { as, day, hire, hr, people, settle, unique, week, type Hired } from './helpers'

const hireNow = (input: Record<string, unknown>) => hr.action<Hired>('hire', { relationship: 'employee', ...input })

type Entry = { validFrom: string; team: string | null; jobTitle: string | null; costCenter: string | null }

const member = as('member')

const entriesOf = async (employment: string) => (await hr.collection('orgAssignments').list({ where: { employment }, limit: 50 })) as unknown as Entry[]

describe('changing several people at once', () => {
  it('[S91] HR changes the org values of several people from a date; when one of them cannot be changed, nobody is', async () => {
    const team = await hr.action<{ id: string }>('saveTeam', { name: unique('Plattform') })
    const [a, b, late] = await Promise.all([
      hireNow({ firstName: 'Ada', lastName: unique('Bulk'), startDate: day(-100) }),
      hireNow({ firstName: 'Bo', lastName: unique('Bulk'), startDate: day(-50) }),
      hireNow({ firstName: 'Cy', lastName: unique('Bulk'), startDate: day(30) }),
    ])
    await settle()
    await expect(hr.action('bulkAssign', { employments: [a.id, b.id, late.id], validFrom: day(0), team: team.id })).rejects.toMatchObject({ status: 400 })
    expect((await entriesOf(a.id)).some((e) => e.team === team.id)).toBe(false)
    const res = await hr.action<{ changed: number }>('bulkAssign', { employments: [a.id, b.id], validFrom: day(0), team: team.id, jobTitle: 'Engineer' })
    expect(res.changed).toBe(2)
    await settle()
    for (const e of [a, b]) expect(await hr.collection('employments').get(e.id)).toMatchObject({ team: team.id, jobTitle: 'Engineer' })
    await expect(hr.action('bulkAssign', { employments: [a.id], validFrom: day(0) })).rejects.toMatchObject({ status: 400 })
  })

  it('[S92] a bulk change can go back to each start, also for working time, and stays within the HR team’s people', async () => {
    // Cost centres of a legal entity of its own, so other legal entities keep taking any text.
    const lab = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Labor GmbH') })
    const [a, b] = await Promise.all([
      hireNow({ firstName: 'Dee', lastName: unique('Backdated'), startDate: day(-300), template: null, legalEntity: lab.id }),
      hireNow({ firstName: 'Eli', lastName: unique('Backdated'), startDate: day(-20), template: null, legalEntity: lab.id }),
    ])
    await settle()
    const code = unique('K').replace(' ', '-')
    await hr.action('saveCostCenter', { code, name: 'Forschung', legalEntity: lab.id })
    await hr.action('bulkAssign', { employments: [a.id, b.id], fromStart: true, costCenter: code })
    for (const [e, start] of [[a, day(-300)], [b, day(-20)]] as const) {
      expect((await entriesOf(e.id)).find((x) => x.validFrom === start)?.costCenter).toBe(code)
    }
    const template = await hr.action<{ id: string }>('saveTemplate', { name: unique('Teilzeit 30'), kind: 'fixed', ...week(6), leaveEntitlement: 28 })
    const res = await hr.action<{ changed: number }>('bulkWorkingTime', { employments: [a.id, b.id], template: template.id, fromStart: true })
    expect(res.changed).toBe(2)
    const [time] = await hr.collection('workingTimes').list({ where: { employment: a.id, validFrom: day(-300) }, limit: 1 })
    expect(time).toMatchObject({ weeklyHours: 30, template: template.id, leaveEntitlement: 28 })

    const entity = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Bulk GmbH') })
    const team = await hr.action<{ id: string }>('saveHrTeam', { name: unique('HR Bulk'), people: [people.member.id], legalEntities: [entity.id] })
    try {
      const mine = await hire({ firstName: 'Fay', lastName: unique('Mine'), legalEntity: entity.id, startDate: day(-10) })
      // People outside the team are not even visible to it.
      await expect(member.action('bulkAssign', { employments: [mine.id, a.id], validFrom: day(0), jobTitle: 'Nope' })).rejects.toMatchObject({ status: 404 })
      expect((await hr.collection('employments').get(mine.id))?.jobTitle ?? null).toBeNull()
      expect((await member.action<{ changed: number }>('bulkAssign', { employments: [mine.id], validFrom: day(0), jobTitle: 'Buyer' })).changed).toBe(1)
    } finally {
      await hr.action('deleteHrTeam', { team: team.id })
      await settle()
    }
  })

  it('[S93] costs can be split across cost centres in percent; the largest share is the cost centre', async () => {
    expect(splitIssues([{ code: 'A', share: 60 }, { code: 'B', share: 40 }])).toEqual([])
    expect(splitIssues([{ code: 'A', share: 60 }, { code: 'B', share: 30 }])).toEqual(['costCenters: the shares add up to 100'])
    expect(splitIssues([{ code: 'A', share: 100 }]).length).toBe(1)
    expect(mainCostCenter([{ code: 'A', share: 50 }, { code: 'B', share: 50 }])).toBe('A')
    const lab = await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Split GmbH') })
    const [x, y] = [unique('KX').replace(' ', '-'), unique('KY').replace(' ', '-')]
    for (const code of [x, y]) await hr.action('saveCostCenter', { code, name: code, legalEntity: lab.id })
    const made = await hire({ firstName: 'Gil', lastName: unique('Split'), startDate: day(-30), legalEntity: lab.id })
    await expect(hr.action('assign', { employment: made.id, validFrom: day(0), costShares: { [x]: 60, [y]: 30 } })).rejects.toMatchObject({ status: 400 })
    await hr.action('assign', { employment: made.id, validFrom: day(0), costShares: { [x]: 40, [y]: 60 } })
    await settle()
    const split = await hr.action<{ employments: { id: string; costCenter: string; costShares: { code: string; share: number }[] }[] }>('personOverview', { employee: made.employee })
    expect(split.employments.find((e) => e.id === made.id)).toMatchObject({ costCenter: y, costShares: expect.arrayContaining([{ code: x, share: 40 }, { code: y, share: 60 }]) })
    // A change of the team keeps the split of the day.
    await hr.action('assign', { employment: made.id, validFrom: day(1), jobTitle: 'Analyst' })
    const [later] = await hr.collection('orgAssignments').list({ where: { employment: made.id, validFrom: day(1) }, limit: 1 })
    expect((await hr.collection('costShares').list({ where: { assignment: later!.id } })).length).toBe(2)
    await hr.action('assign', { employment: made.id, validFrom: day(0), costCenter: x })
    await settle()
    const after = await hr.action<{ employments: { id: string; costCenter: string; costShares: unknown[] }[] }>('personOverview', { employee: made.employee })
    expect(after.employments.find((e) => e.id === made.id)).toMatchObject({ costCenter: x, costShares: [] })
  })
})
