import { describe, expect, it } from 'vitest'
import { as, company, hr, YEAR, type Made } from './helpers'

type Entities = { entities: { ref: string; plan: boolean }[] }
const planOf = async (ref: string) => (await hr.action<Entities>('legalEntities', {})).entities.find((e) => e.ref === ref)?.plan
const employee = () => as('employee')

describe('the leave plan per legal entity (Till, 2026-12-10)', () => {
  it('[S118] a German legal entity keeps no leave plan until HR switches it on; then requests are marked as planned and the page shows', async () => {
    const c = await company('DE')
    expect(await planOf(c.entity)).toBe(false)
    expect((await employee().action<{ plan: boolean }>('account', {})).plan).toBe(false)
    const before = await employee().action<Made>('requestAbsence', { type: 'vacation', startDate: `${YEAR + 1}-02-17`, endDate: `${YEAR + 1}-02-17`, planned: true })
    expect((await hr.collection('absences').get(before.id))?.planned ?? null).toBeNull()

    await expect(employee().action('setLeavePlan', { legalEntity: c.entity, on: true })).rejects.toMatchObject({ status: 403 })
    expect(await hr.action('setLeavePlan', { legalEntity: c.entity, on: true })).toEqual({ plan: true })
    expect(await planOf(c.entity)).toBe(true)
    expect((await employee().action<{ plan: boolean }>('account', {})).plan).toBe(true)
    const after = await employee().action<Made>('requestAbsence', { type: 'vacation', startDate: `${YEAR + 1}-02-24`, endDate: `${YEAR + 1}-02-24`, planned: true })
    expect((await hr.collection('absences').get(after.id))?.planned).toBe(true)
    const listed = (await hr.collection('absences').list({ where: { planned: true, employment: c.eEmployee }, limit: 10 })) as { id: string }[]
    expect(listed.map((a) => a.id)).toEqual([after.id])

    await hr.action('setLeavePlan', { legalEntity: c.entity, on: false })
    expect(await planOf(c.entity)).toBe(false)
    expect((await employee().action<{ plan: boolean }>('account', {})).plan).toBe(false)
  })

  it('[S119] a Polish legal entity keeps the leave plan the law asks for until HR switches it off', async () => {
    const c = await company('PL')
    expect(await planOf(c.entity)).toBe(true)
    expect((await employee().action<{ plan: boolean }>('account', {})).plan).toBe(true)
    await hr.action('setLeavePlan', { legalEntity: c.entity, on: false })
    expect(await planOf(c.entity)).toBe(false)
    expect((await employee().action<{ plan: boolean }>('account', {})).plan).toBe(false)
    const made = await employee().action<Made>('requestAbsence', { type: 'vacation', startDate: `${YEAR + 1}-11-17`, endDate: `${YEAR + 1}-11-17`, planned: true })
    expect((await hr.collection('absences').get(made.id))?.planned ?? null).toBeNull()
  })
})
