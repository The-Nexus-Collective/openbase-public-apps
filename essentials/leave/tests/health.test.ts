import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { as, company, hr, memberAsHr, people, plannedEveryDay, settle, type Company, type Made } from './helpers'

let c: Company
let sick: Made
let child: Made
beforeAll(async () => {
  c = await company('DE')
  await plannedEveryDay(c, '2032-03-01', '2033-02-28')
  await hr.action('saveFact', { employment: c.eEmployee, kind: 'figure', key: 'children', value: 1 })
  await memberAsHr(false)
  child = await as('employee').action<Made>('requestAbsence', { type: 'de.child-sick', startDate: '2032-03-01', endDate: '2032-03-02', child: 1 })
  sick = await as('employee').action<Made>('requestAbsence', { type: 'sick', startDate: '2032-03-03', endDate: '2032-03-09' })
  await settle()
  await hr.action('recalculate', { employment: c.eEmployee })
  await settle()
})

// The files after this one read `member` as HR without the health role.
afterAll(async () => {
  await memberAsHr(false)
})

describe('health data (Till, 2026-12-03)', () => {
  it('[S45] HR (leave) alone gets no sick notes, births or kind of sickness, and cannot mark or record them', async () => {
    const member = as('member')
    expect((await hr.collection('certificates').list({ where: { absence: sick.id }, limit: 5 })).length).toBe(1)
    expect(await member.collection('certificates').list({ limit: 5 })).toEqual([])
    expect(await member.collection('births').list({ limit: 5 })).toEqual([])
    const seen = await member.collection('absences').get(child.id)
    expect(seen?.type).toBe('sick')
    expect(seen?.masked).toEqual(expect.arrayContaining(['healthType']))
    await expect(member.action('markCertificate', { absence: sick.id, state: 'received' })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('saveBirth', { person: people.employee.id, expectedBirth: '2033-01-10' })).rejects.toMatchObject({ status: 403 })
    await expect(member.action('requestAbsence', { type: 'de.child-sick', startDate: '2032-03-08', endDate: '2032-03-08', person: people.employee.id, child: 1 })).rejects.toMatchObject({ status: 403 })
  })

  it('[S46] with HR (leave, health) they read and mark them', async () => {
    await memberAsHr(true)
    const member = as('member')
    expect((await member.collection('absences').get(child.id))?.healthType).toBe('de.child-sick')
    await member.action('markCertificate', { absence: sick.id, state: 'received', reference: 'eAU 7' })
    expect((await member.collection('certificates').list({ where: { absence: sick.id }, limit: 1 }))[0]).toMatchObject({ state: 'received' })
  })
})
