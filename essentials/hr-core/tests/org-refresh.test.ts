import { beforeAll, describe, expect, it } from 'vitest'
import { TEST_PAGE_SIZE } from '@openbase/app-sdk/testing'
import { as, day, hr, people, settle, settleChanges, unique, type Hired } from './helpers'

/**
 * Reporting lines, who reads each employment, HR teams' reach and the directory follow employment changes in one
 * workspace refresh at the end of a slot of a few seconds (`orgRefresh`), not in each change's own follow-up.
 * `settle` fires the waiting refreshes at once, as the platform does when the slot ends; `settleChanges` does not.
 */
describe('the workspace refresh after employment changes', () => {
  const tag = unique('org').replace(/\W/g, '').toLowerCase()
  let entity = ''
  let bossId = ''

  beforeAll(async () => {
    entity = (await hr.action<{ id: string }>('saveLegalEntity', { name: unique('Import GmbH') })).id
    await hr.action('saveHrTeam', { name: unique('HR Import'), people: [people.member.id], legalEntities: [entity] })
    const boss = await hr.action<Hired>('hire', { relationship: 'employee', firstName: 'Mia', lastName: unique('Chefin'), account: people.manager.id, legalEntity: entity, startDate: day(-400) })
    bossId = boss.employee
  })

  it('[S315] a hire’s manager and HR team read the new employment once the refresh has run, not before', async () => {
    const made = await hr.action<Hired>('hire', { relationship: 'employee', firstName: 'Ole', lastName: unique('Neu'), legalEntity: entity, manager: bossId, startDate: day(-30) })
    await settleChanges()
    const refreshes = await hr.triggers.runs({ trigger: 'orgRefresh', limit: 10 })
    expect(refreshes.length).toBeGreaterThan(0)
    // Within the slot the refresh still waits, and the manager does not read the employment yet.
    const seen = await as('manager').collection('employments').get(made.id).catch(() => null)
    expect(seen !== null).toBe(refreshes.some((r) => r.status === 'done'))
    await settle()
    expect(await as('manager').collection('employments').get(made.id)).toMatchObject({ id: made.id })
    expect(((await hr.collection('employments').get(made.id)) as { teamHr?: string[] }).teamHr).toContain(people.member.id)
  })

  it('[S316] more hires at once than a page, as an import makes them, end with managers, reader lists, HR teams’ reach and the directory right', async () => {
    const made = await Promise.all(
      Array.from({ length: TEST_PAGE_SIZE + 1 }, (_, i) => hr.action<Hired>('hire', { relationship: 'employee', firstName: `Pia${i}`, lastName: `Import ${tag}`, legalEntity: entity, manager: bossId, startDate: day(-20) })),
    )
    await settle()
    const ids = made.map((m) => m.employee)
    const hired = (await hr.collection('employees').list({ where: { id: { in: ids } }, limit: 20 })) as { managers?: string[] }[]
    const jobs = (await hr.collection('employments').list({ where: { employee: { in: ids } }, limit: 20 })) as { viewers?: string[]; teamHr?: string[] }[]
    const listed = await hr.collection('directory').list({ where: { employee: { in: ids } }, limit: 20 })
    expect(hired.every((p) => (p.managers ?? []).includes(people.manager.id))).toBe(true)
    expect(jobs.every((e) => (e.viewers ?? []).includes(people.manager.id) && (e.teamHr ?? []).includes(people.member.id))).toBe(true)
    expect(listed).toHaveLength(TEST_PAGE_SIZE + 1)
  })
})
