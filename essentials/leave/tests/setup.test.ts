import { beforeAll, describe, expect, it } from 'vitest'
import { as, company, hr, settle, YEAR, type Company } from './helpers'

let c: Company
beforeAll(async () => {
  c = await company()
})

describe('setup by HR', () => {
  it('[S13] only HR for leave sets up types, policies, settings and facts', async () => {
    const employee = as('employee')
    await expect(employee.action('saveType', { key: 'c-wedding', name: 'Wedding' })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('savePolicy', { legalEntity: '*', fromYear: 2030 })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('saveSetting', { legalEntity: c.entity, key: 'x', value: 1, validFrom: `${YEAR}-01-01` })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('adjustAccount', { employment: c.eEmployee, year: YEAR, part: 'statutory', amount: 5, note: 'x' })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('recalculate', { employment: c.eEmployee })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('allowApp', { app: 'x', allowed: true })).rejects.toMatchObject({ status: 403 })
    await expect(employee.action('absenceApps', {})).rejects.toMatchObject({ status: 403 })
  })

  it('[S14] a company type with its own yearly limit; a person cannot take more than it allows', async () => {
    await hr.action('saveType', { key: 'c-wedding', name: 'Wedding', counts: 'own', limitDays: 1, approval: 'grant' })
    await expect(hr.action('saveType', { key: 'wedding', name: 'Wedding' })).rejects.toMatchObject({ status: 400 })
    const types = await hr.action<{ types: { key: string; source: string }[] }>('listTypes', {})
    expect(types.types.find((t) => t.key === 'c-wedding')?.source).toBe('company')
    const made = await as('employee').action<{ id: string }>('requestAbsence', { type: 'c-wedding', startDate: `${YEAR}-05-03`, endDate: `${YEAR}-05-03` })
    await settle()
    expect((await hr.collection('absences').get(made.id))?.state).toBe('approved')
    await expect(as('employee').action('requestAbsence', { type: 'c-wedding', startDate: `${YEAR}-05-04`, endDate: `${YEAR}-05-04` })).rejects.toMatchObject({ status: 409 })
    await hr.action('saveType', { key: 'home-office', active: true, shown: true })
    expect((await hr.action<{ types: { key: string; active: boolean }[] }>('listTypes', {})).types.find((t) => t.key === 'home-office')?.active).toBe(true)
  })

  it('[S15] a policy adds days from a leave year on; HR adjusts an account with a reason, and recalculates it', async () => {
    const everyone = await hr.action<{ id: string }>('savePolicy', { legalEntity: '*', fromYear: YEAR, extraDays: 2, contractualExpires: '03-31' })
    await expect(hr.action('savePolicy', { legalEntity: '*', fromYear: YEAR, contractualExpires: '31-03' })).rejects.toMatchObject({ status: 400 })
    await hr.action('adjustAccount', { employment: c.eEmployee, year: YEAR, part: 'statutory', amount: 5, label: 'disability', note: 'Severe disability, § 208 SGB IX' })
    await hr.action('recalculate', { employment: c.eEmployee })
    await settle()
    const rows = (await hr.collection('ledger').list({ where: { employment: c.eEmployee, year: YEAR }, limit: 100 })) as { part: string; kind: string; amount: number; label: string }[]
    expect(rows.filter((r) => r.part === 'company' && r.kind === 'grant').reduce((s, r) => s + r.amount, 0)).toBe(2)
    expect(rows.find((r) => r.kind === 'adjustment')).toMatchObject({ amount: 5, label: 'disability' })
    // A policy for every legal entity reaches every other file of the run (S72 counted its 2 days): it goes again.
    await hr.action('archivePolicy', { policy: everyone.id, archived: true })
  })

  it('[S16] a setting of a legal entity without country rules is the company’s own; one resting on an agreement names it', async () => {
    await hr.action('saveSetting', { legalEntity: c.entity, key: 'core.monthClose', value: 10, validFrom: `${YEAR}-01-01` })
    await expect(hr.action('saveSetting', { legalEntity: c.entity, key: 'core.monthClose', value: 10, validFrom: `${YEAR}-01-01`, basis: 'works-agreement' })).rejects.toMatchObject({ status: 400 })
    const saved = await hr.collection('settings').list({ where: { legalEntity: c.entity, key: 'core.monthClose' }, limit: 5 })
    expect(saved).toHaveLength(1)
    await expect(hr.action('saveFact', { employment: c.eEmployee, kind: 'flag', key: 'first-employment' })).rejects.toMatchObject({ status: 400 })
    await hr.action('saveFact', { employment: c.eEmployee, kind: 'previous', key: 'onDemandDays', value: 2 })
  })

  it('[S115] HR marks the setup done for all of HR, and can show the checklist again; an employee cannot', async () => {
    await expect(as('employee').action('finishSetup', { done: true })).rejects.toMatchObject({ status: 403 })
    expect(await hr.action('finishSetup', { done: true })).toEqual({ done: true })
    expect((await hr.collection('setup').list({ limit: 5 })) as unknown[]).toHaveLength(1)
    expect(await hr.action('finishSetup', { done: false })).toEqual({ done: false })
  })

  it('[S17] an employment HR Core changes brings its leave account in line', async () => {
    await c.jobs.raise('changed', c.eEmployee)
    await settle()
    const grants = (await hr.collection('ledger').list({ where: { employment: c.eEmployee, kind: 'grant' }, limit: 100 })) as unknown[]
    expect(grants.length).toBeGreaterThan(0)
  })
})
