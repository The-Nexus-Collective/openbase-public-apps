import { TEST_APPS } from '@openbase/app-sdk/testing'
import { beforeAll, describe, expect, it } from 'vitest'
import { as, caller, company, hr, people, settle, type Company } from './helpers'

type Exit = { year: number; unit: string; inLieu: number; figures: Record<string, number>; sickDetails: boolean }

let c: Company
beforeAll(async () => {
  c = await company('PL', { exitDate: '2038-06-30' })
  await hr.assignRole('leaveAdmin', people.member.id)
  for (const [type, startDate, endDate, child] of [
    ['pl.parental', '2038-01-05', '2038-01-18', 1],
    ['pl.parental', '2038-02-02', '2038-02-08', 1],
    ['pl.parental', '2038-03-02', '2038-03-08', 2],
    ['pl.remote-work', '2038-05-11', '2038-05-12', null],
    ['sick', '2038-05-18', '2038-05-20', null],
  ] as const) {
    await hr.action('requestAbsence', { type, startDate, endDate, person: people.employee.id, ...(child ? { child } : {}) })
  }
  await settle()
})

describe('figures at the end for the work certificate (OP24, OD22)', () => {
  it('[S77] HR (leave, health) gets the work certificate’s figures through the contract action; HR (leave) alone and an app without the sick details get no sickness figures', async () => {
    const full = await hr.action<Exit>('payrollExit', { employment: c.eEmployee })
    expect(full).toMatchObject({ year: 2038, unit: 'hours', sickDetails: true })
    expect(full.figures).toMatchObject({ 'pl.parentalParts': 3, 'pl.parentalParts.child1': 2, 'pl.parentalDays.child1': 21, 'pl.parentalParts.child2': 1, 'pl.remoteWorkDays': 2, 'pl.sickDays': 3, 'pl.sickPayDays': 3 })
    expect(full.figures['pl.leaveDueDays']).toBeGreaterThan(0)
    expect(await hr.action('exitFigures', { employment: c.eEmployee })).toEqual(full)
    const plain = await as('member').action<Exit>('exitFigures', { employment: c.eEmployee })
    expect(plain.sickDetails).toBe(false)
    expect(plain.figures).not.toHaveProperty('pl.sickPayDays')
    expect(plain.figures).not.toHaveProperty('pl.sickDays')
    expect(plain.figures['pl.parentalParts']).toBe(3)
    await hr.action('allowPayrollApp', { app: TEST_APPS.caller.id, legalEntity: c.entity, allowed: true })
    expect((await caller.action<Exit>('payrollExit', { employment: c.eEmployee })).figures).not.toHaveProperty('pl.sickPayDays')
    await hr.action('allowPayrollApp', { app: TEST_APPS.caller.id, legalEntity: c.entity, allowed: false })
    await expect(as('employee').action('payrollExit', { employment: c.eEmployee })).rejects.toMatchObject({ status: 403 })
  })
})
